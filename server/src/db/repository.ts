import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import type { GameState, TokenId } from '@boulevard/engine';

export interface UserRecord {
  id: string;
  username: string;
  email: string | null;
  passwordHash: string | null;
  isGuest: boolean;
  avatar: string;
  preferredToken: TokenId;
  preferredRegion: string;
  eloRating: number;
  xp: number;
  level: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  totalNetWorth: number;
  unlockedCosmetics: string[];
  achievements: string[];
  isBanned: boolean;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  avatar: string;
  eloRating: number;
  level: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  winRate: number;
  totalNetWorth: number;
}

export interface MatchSummaryRecord {
  id: string;
  mode: string;
  region: string;
  status: string;
  playerCount: number;
  turnCount: number;
  durationSec: number;
  winnerUserId: string | null;
  winnerName: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface ChatMessageRecord {
  id: string;
  channel: string;
  userId: string;
  username: string;
  body: string;
  createdAt: string;
}

export interface UserMatchUpdate {
  userId: string;
  playerId: string;
  displayName: string;
  token: string;
  isAI: boolean;
  finalRank: number;
  finalNetWorth: number;
  won: boolean;
  xpEarned: number;
  eloDelta: number;
  stats: Record<string, unknown>;
  newAchievements: string[];
  newCosmetics: string[];
}

export interface Repository {
  init(): Promise<void>;
  close(): Promise<void>;

  createUser(input: {
    id: string;
    username: string;
    email?: string | null;
    passwordHash?: string | null;
    isGuest: boolean;
    avatar?: string;
    preferredToken?: TokenId;
    preferredRegion?: string;
  }): Promise<UserRecord>;
  getUserById(id: string): Promise<UserRecord | null>;
  getUserByEmail(email: string): Promise<UserRecord | null>;
  getUserByUsername(username: string): Promise<UserRecord | null>;
  updateUserProfile(
    id: string,
    patch: Partial<{
      username: string;
      avatar: string;
      preferredToken: TokenId;
      preferredRegion: string;
    }>,
  ): Promise<UserRecord | null>;

  createMatch(state: GameState, region: string): Promise<void>;
  saveMatchState(state: GameState): Promise<void>;
  getActiveMatches(): Promise<GameState[]>;
  getMatchState(matchId: string): Promise<GameState | null>;
  finalizeMatch(
    state: GameState,
    durationSec: number,
    playerUpdates: UserMatchUpdate[],
  ): Promise<void>;

  getLeaderboard(period: 'weekly' | 'monthly' | 'all_time', limit?: number): Promise<LeaderboardEntry[]>;
  getUserMatchHistory(userId: string, limit?: number): Promise<MatchSummaryRecord[]>;
  getRecentMatches(limit?: number): Promise<MatchSummaryRecord[]>;
  getPlatformStats(): Promise<{ totalUsers: number; completedMatches: number; activeMatches: number }>;

  saveChatMessage(msg: ChatMessageRecord): Promise<void>;
  getChatHistory(channel: string, limit?: number): Promise<ChatMessageRecord[]>;

  blockUser(blockerId: string, blockedId: string): Promise<void>;
  unblockUser(blockerId: string, blockedId: string): Promise<void>;
  getBlockedUsers(blockerId: string): Promise<string[]>;
  createReport(input: {
    id: string;
    reporterId: string;
    reportedUserId: string;
    matchId?: string;
    reason: string;
    details: string;
  }): Promise<void>;
}

function parseJsonArray(raw: unknown, fallback: string[]): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function levelFromXp(xp: number): number {
  return Math.max(1, Math.floor(Math.sqrt(xp / 100)) + 1);
}

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  password_hash TEXT,
  is_guest INTEGER NOT NULL DEFAULT 0,
  avatar TEXT NOT NULL DEFAULT 'compass',
  preferred_token TEXT NOT NULL DEFAULT 'compass',
  preferred_region TEXT NOT NULL DEFAULT 'ap-south',
  elo_rating INTEGER NOT NULL DEFAULT 1200,
  xp INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  games_played INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  total_net_worth INTEGER NOT NULL DEFAULT 0,
  unlocked_cosmetics TEXT NOT NULL DEFAULT '["classic-emerald"]',
  achievements TEXT NOT NULL DEFAULT '[]',
  is_banned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT 'global',
  status TEXT NOT NULL DEFAULT 'active',
  ruleset_json TEXT NOT NULL,
  state_json TEXT NOT NULL,
  winner_user_id TEXT,
  player_count INTEGER NOT NULL,
  turn_count INTEGER NOT NULL DEFAULT 1,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE TABLE IF NOT EXISTS match_players (
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  token TEXT NOT NULL,
  is_ai INTEGER NOT NULL DEFAULT 0,
  final_rank INTEGER,
  final_net_worth INTEGER NOT NULL DEFAULT 0,
  won INTEGER NOT NULL DEFAULT 0,
  xp_earned INTEGER NOT NULL DEFAULT 0,
  elo_delta INTEGER NOT NULL DEFAULT 0,
  stats_json TEXT NOT NULL DEFAULT '{}',
  ended_at TEXT,
  PRIMARY KEY (match_id, player_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS moderation_reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  reported_user_id TEXT NOT NULL,
  match_id TEXT,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL
);
`;

class SqliteRepository implements Repository {
  private db!: SqlJsDatabase;
  private filePath: string | null;

  constructor(databaseUrl: string) {
    const stripped = databaseUrl.replace(/^sqlite:\/\//, '');
    this.filePath = stripped === ':memory:' ? null : stripped;
  }

  async init(): Promise<void> {
    const SQL = await initSqlJs();
    if (this.filePath && fs.existsSync(this.filePath)) {
      const buf = fs.readFileSync(this.filePath);
      this.db = new SQL.Database(buf);
    } else {
      this.db = new SQL.Database();
    }
    this.db.run(SQLITE_SCHEMA);
    this.persist();
  }

  private persist(): void {
    if (!this.filePath) return;
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const data = this.db.export();
    fs.writeFileSync(this.filePath, Buffer.from(data));
  }

  private queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql);
    stmt.bind(params as (string | number | null | Uint8Array)[]);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    stmt.free();
    return rows;
  }

  private queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | null {
    const rows = this.queryAll<T>(sql, params);
    return rows[0] ?? null;
  }

  private exec(sql: string, params: unknown[] = []): void {
    this.db.run(sql, params as (string | number | null | Uint8Array)[]);
    this.persist();
  }

  private mapUser(row: Record<string, unknown>): UserRecord {
    return {
      id: String(row.id),
      username: String(row.username),
      email: row.email ? String(row.email) : null,
      passwordHash: row.password_hash ? String(row.password_hash) : null,
      isGuest: Boolean(row.is_guest),
      avatar: String(row.avatar ?? 'compass'),
      preferredToken: String(row.preferred_token ?? 'compass') as TokenId,
      preferredRegion: String(row.preferred_region ?? 'ap-south'),
      eloRating: Number(row.elo_rating ?? 1200),
      xp: Number(row.xp ?? 0),
      level: Number(row.level ?? 1),
      gamesPlayed: Number(row.games_played ?? 0),
      wins: Number(row.wins ?? 0),
      losses: Number(row.losses ?? 0),
      totalNetWorth: Number(row.total_net_worth ?? 0),
      unlockedCosmetics: parseJsonArray(row.unlocked_cosmetics, ['classic-emerald']),
      achievements: parseJsonArray(row.achievements, []),
      isBanned: Boolean(row.is_banned),
      createdAt: String(row.created_at),
    };
  }

  async close(): Promise<void> {
    this.persist();
    this.db.close();
  }

  async createUser(input: {
    id: string;
    username: string;
    email?: string | null;
    passwordHash?: string | null;
    isGuest: boolean;
    avatar?: string;
    preferredToken?: TokenId;
    preferredRegion?: string;
  }): Promise<UserRecord> {
    const now = new Date().toISOString();
    this.exec(
      `INSERT INTO users (id, username, email, password_hash, is_guest, avatar, preferred_token, preferred_region, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.id,
        input.username,
        input.email ?? null,
        input.passwordHash ?? null,
        input.isGuest ? 1 : 0,
        input.avatar ?? 'compass',
        input.preferredToken ?? 'compass',
        input.preferredRegion ?? 'ap-south',
        now,
        now,
      ],
    );
    return (await this.getUserById(input.id))!;
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const row = this.queryOne(`SELECT * FROM users WHERE id = ?`, [id]);
    return row ? this.mapUser(row) : null;
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const row = this.queryOne(`SELECT * FROM users WHERE LOWER(email) = LOWER(?)`, [email]);
    return row ? this.mapUser(row) : null;
  }

  async getUserByUsername(username: string): Promise<UserRecord | null> {
    const row = this.queryOne(`SELECT * FROM users WHERE LOWER(username) = LOWER(?)`, [username]);
    return row ? this.mapUser(row) : null;
  }

  async updateUserProfile(
    id: string,
    patch: Partial<{ username: string; avatar: string; preferredToken: TokenId; preferredRegion: string }>,
  ): Promise<UserRecord | null> {
    const current = await this.getUserById(id);
    if (!current) return null;
    const now = new Date().toISOString();
    this.exec(
      `UPDATE users SET username = ?, avatar = ?, preferred_token = ?, preferred_region = ?, updated_at = ? WHERE id = ?`,
      [
        patch.username ?? current.username,
        patch.avatar ?? current.avatar,
        patch.preferredToken ?? current.preferredToken,
        patch.preferredRegion ?? current.preferredRegion,
        now,
        id,
      ],
    );
    return this.getUserById(id);
  }

  async createMatch(state: GameState, region: string): Promise<void> {
    const now = new Date(state.startedAt).toISOString();
    this.exec(
      `INSERT INTO matches (id, mode, region, status, ruleset_json, state_json, player_count, turn_count, created_at, started_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      [
        state.matchId,
        state.mode,
        region,
        JSON.stringify(state.ruleset),
        JSON.stringify(state),
        state.players.length,
        state.turnNumber,
        now,
        now,
      ],
    );
    for (const p of state.players) {
      this.exec(
        `INSERT INTO match_players (match_id, user_id, player_id, display_name, token, is_ai)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [state.matchId, p.userId, p.id, p.name, p.token, p.isAI ? 1 : 0],
      );
    }
  }

  async saveMatchState(state: GameState): Promise<void> {
    this.exec(
      `UPDATE matches SET state_json = ?, turn_count = ? WHERE id = ?`,
      [JSON.stringify(state), state.turnNumber, state.matchId],
    );
  }

  async getActiveMatches(): Promise<GameState[]> {
    const rows = this.queryAll<{ state_json: string }>(
      `SELECT state_json FROM matches WHERE status = 'active'`,
    );
    return rows.map((r) => JSON.parse(r.state_json) as GameState);
  }

  async getMatchState(matchId: string): Promise<GameState | null> {
    const row = this.queryOne<{ state_json: string }>(
      `SELECT state_json FROM matches WHERE id = ?`,
      [matchId],
    );
    return row ? (JSON.parse(row.state_json) as GameState) : null;
  }

  async finalizeMatch(
    state: GameState,
    durationSec: number,
    playerUpdates: UserMatchUpdate[],
  ): Promise<void> {
    const endedIso = new Date(state.endedAt ?? Date.now()).toISOString();
    const winner = state.players.find((p) => p.id === state.winnerId);

    this.exec(
      `UPDATE matches SET status = 'completed', state_json = ?, winner_user_id = ?, turn_count = ?, duration_sec = ?, ended_at = ? WHERE id = ?`,
      [
        JSON.stringify(state),
        winner && !winner.isAI ? winner.userId : null,
        state.turnNumber,
        durationSec,
        endedIso,
        state.matchId,
      ],
    );

    for (const upd of playerUpdates) {
      this.exec(
        `UPDATE match_players
         SET final_rank = ?, final_net_worth = ?, won = ?, xp_earned = ?, elo_delta = ?, stats_json = ?, ended_at = ?
         WHERE match_id = ? AND player_id = ?`,
        [
          upd.finalRank,
          upd.finalNetWorth,
          upd.won ? 1 : 0,
          upd.xpEarned,
          upd.eloDelta,
          JSON.stringify(upd.stats),
          endedIso,
          state.matchId,
          upd.playerId,
        ],
      );

      if (!upd.isAI) {
        const user = await this.getUserById(upd.userId);
        if (user) {
          const nextXp = user.xp + upd.xpEarned;
          const nextLevel = levelFromXp(nextXp);
          const nextElo = Math.max(400, user.eloRating + upd.eloDelta);
          const mergedAch = Array.from(new Set([...user.achievements, ...upd.newAchievements]));
          const mergedCos = Array.from(new Set([...user.unlockedCosmetics, ...upd.newCosmetics]));
          this.exec(
            `UPDATE users
             SET elo_rating = ?, xp = ?, level = ?, games_played = games_played + 1,
                 wins = wins + ?, losses = losses + ?, total_net_worth = total_net_worth + ?,
                 achievements = ?, unlocked_cosmetics = ?, updated_at = ?
             WHERE id = ?`,
            [
              nextElo,
              nextXp,
              nextLevel,
              upd.won ? 1 : 0,
              upd.won ? 0 : 1,
              upd.finalNetWorth,
              JSON.stringify(mergedAch),
              JSON.stringify(mergedCos),
              endedIso,
              user.id,
            ],
          );
        }
      }
    }
  }

  async getLeaderboard(
    period: 'weekly' | 'monthly' | 'all_time',
    limit = 25,
  ): Promise<LeaderboardEntry[]> {
    if (period === 'all_time') {
      const rows = this.queryAll<Record<string, unknown>>(
        `SELECT id, username, avatar, elo_rating, level, games_played, wins, losses, total_net_worth
         FROM users
         WHERE games_played > 0 AND is_banned = 0
         ORDER BY elo_rating DESC, wins DESC, total_net_worth DESC
         LIMIT ?`,
        [limit],
      );
      return rows.map((r, idx) => {
        const gp = Number(r.games_played);
        const w = Number(r.wins);
        return {
          rank: idx + 1,
          userId: String(r.id),
          username: String(r.username),
          avatar: String(r.avatar),
          eloRating: Number(r.elo_rating),
          level: Number(r.level),
          gamesPlayed: gp,
          wins: w,
          losses: Number(r.losses),
          winRate: gp > 0 ? Math.round((w / gp) * 1000) / 10 : 0,
          totalNetWorth: Number(r.total_net_worth),
        };
      });
    }

    const days = period === 'weekly' ? 7 : 30;
    const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT u.id, u.username, u.avatar, u.elo_rating, u.level,
              COUNT(mp.match_id) AS gp,
              SUM(mp.won) AS w,
              SUM(CASE WHEN mp.won = 0 THEN 1 ELSE 0 END) AS l,
              SUM(mp.final_net_worth) AS nw
       FROM match_players mp
       JOIN users u ON u.id = mp.user_id
       WHERE mp.is_ai = 0 AND mp.ended_at IS NOT NULL AND mp.ended_at >= ? AND u.is_banned = 0
       GROUP BY u.id
       ORDER BY w DESC, u.elo_rating DESC, nw DESC
       LIMIT ?`,
      [cutoff, limit],
    );
    return rows.map((r, idx) => {
      const gp = Number(r.gp ?? 0);
      const w = Number(r.w ?? 0);
      return {
        rank: idx + 1,
        userId: String(r.id),
        username: String(r.username),
        avatar: String(r.avatar),
        eloRating: Number(r.elo_rating),
        level: Number(r.level),
        gamesPlayed: gp,
        wins: w,
        losses: Number(r.l ?? 0),
        winRate: gp > 0 ? Math.round((w / gp) * 1000) / 10 : 0,
        totalNetWorth: Number(r.nw ?? 0),
      };
    });
  }

  async getUserMatchHistory(userId: string, limit = 15): Promise<MatchSummaryRecord[]> {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT m.id, m.mode, m.region, m.status, m.player_count, m.turn_count, m.duration_sec,
              m.winner_user_id, u.username AS winner_name, m.started_at, m.ended_at
       FROM matches m
       JOIN match_players mp ON mp.match_id = m.id
       LEFT JOIN users u ON u.id = m.winner_user_id
       WHERE mp.user_id = ?
       ORDER BY m.started_at DESC
       LIMIT ?`,
      [userId, limit],
    );
    return rows.map((r) => ({
      id: String(r.id),
      mode: String(r.mode),
      region: String(r.region),
      status: String(r.status),
      playerCount: Number(r.player_count),
      turnCount: Number(r.turn_count),
      durationSec: Number(r.duration_sec),
      winnerUserId: r.winner_user_id ? String(r.winner_user_id) : null,
      winnerName: r.winner_name ? String(r.winner_name) : null,
      startedAt: String(r.started_at),
      endedAt: r.ended_at ? String(r.ended_at) : null,
    }));
  }

  async getRecentMatches(limit = 12): Promise<MatchSummaryRecord[]> {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT m.id, m.mode, m.region, m.status, m.player_count, m.turn_count, m.duration_sec,
              m.winner_user_id, u.username AS winner_name, m.started_at, m.ended_at
       FROM matches m
       LEFT JOIN users u ON u.id = m.winner_user_id
       WHERE m.status = 'completed'
       ORDER BY m.ended_at DESC
       LIMIT ?`,
      [limit],
    );
    return rows.map((r) => ({
      id: String(r.id),
      mode: String(r.mode),
      region: String(r.region),
      status: String(r.status),
      playerCount: Number(r.player_count),
      turnCount: Number(r.turn_count),
      durationSec: Number(r.duration_sec),
      winnerUserId: r.winner_user_id ? String(r.winner_user_id) : null,
      winnerName: r.winner_name ? String(r.winner_name) : null,
      startedAt: String(r.started_at),
      endedAt: r.ended_at ? String(r.ended_at) : null,
    }));
  }

  async getPlatformStats(): Promise<{ totalUsers: number; completedMatches: number; activeMatches: number }> {
    const users = this.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM users`);
    const comp = this.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM matches WHERE status = 'completed'`);
    const act = this.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM matches WHERE status = 'active'`);
    return {
      totalUsers: Number(users?.c ?? 0),
      completedMatches: Number(comp?.c ?? 0),
      activeMatches: Number(act?.c ?? 0),
    };
  }

  async saveChatMessage(msg: ChatMessageRecord): Promise<void> {
    this.exec(
      `INSERT INTO chat_messages (id, channel, user_id, username, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [msg.id, msg.channel, msg.userId, msg.username, msg.body, msg.createdAt],
    );
  }

  async getChatHistory(channel: string, limit = 50): Promise<ChatMessageRecord[]> {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT id, channel, user_id, username, body, created_at
       FROM chat_messages WHERE channel = ?
       ORDER BY created_at DESC LIMIT ?`,
      [channel, limit],
    );
    return rows.reverse().map((r) => ({
      id: String(r.id),
      channel: String(r.channel),
      userId: String(r.user_id),
      username: String(r.username),
      body: String(r.body),
      createdAt: String(r.created_at),
    }));
  }

  async blockUser(blockerId: string, blockedId: string): Promise<void> {
    this.exec(
      `INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)`,
      [blockerId, blockedId, new Date().toISOString()],
    );
  }

  async unblockUser(blockerId: string, blockedId: string): Promise<void> {
    this.exec(`DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?`, [blockerId, blockedId]);
  }

  async getBlockedUsers(blockerId: string): Promise<string[]> {
    const rows = this.queryAll<{ blocked_id: string }>(
      `SELECT blocked_id FROM user_blocks WHERE blocker_id = ?`,
      [blockerId],
    );
    return rows.map((r) => r.blocked_id);
  }

  async createReport(input: {
    id: string;
    reporterId: string;
    reportedUserId: string;
    matchId?: string;
    reason: string;
    details: string;
  }): Promise<void> {
    this.exec(
      `INSERT INTO moderation_reports (id, reporter_id, reported_user_id, match_id, reason, details, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
      [
        input.id,
        input.reporterId,
        input.reportedUserId,
        input.matchId ?? null,
        input.reason,
        input.details,
        new Date().toISOString(),
      ],
    );
  }
}

class PostgresRepository implements Repository {
  private pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl, max: 20 });
  }

  async init(): Promise<void> {
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      path.resolve(moduleDir, '..', '..', 'migrations', '001_initial_schema.sql'),
      path.resolve(process.cwd(), 'migrations', '001_initial_schema.sql'),
      path.resolve(process.cwd(), 'server', 'migrations', '001_initial_schema.sql'),
    ];
    const migrationPath = candidates.find((candidate) => fs.existsSync(candidate));
    if (migrationPath) {
      const sql = fs.readFileSync(migrationPath, 'utf8');
      await this.pool.query(sql);
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private mapUser(row: Record<string, unknown>): UserRecord {
    return {
      id: String(row.id),
      username: String(row.username),
      email: row.email ? String(row.email) : null,
      passwordHash: row.password_hash ? String(row.password_hash) : null,
      isGuest: Boolean(row.is_guest),
      avatar: String(row.avatar ?? 'compass'),
      preferredToken: String(row.preferred_token ?? 'compass') as TokenId,
      preferredRegion: String(row.preferred_region ?? 'ap-south'),
      eloRating: Number(row.elo_rating ?? 1200),
      xp: Number(row.xp ?? 0),
      level: Number(row.level ?? 1),
      gamesPlayed: Number(row.games_played ?? 0),
      wins: Number(row.wins ?? 0),
      losses: Number(row.losses ?? 0),
      totalNetWorth: Number(row.total_net_worth ?? 0),
      unlockedCosmetics: parseJsonArray(row.unlocked_cosmetics, ['classic-emerald']),
      achievements: parseJsonArray(row.achievements, []),
      isBanned: Boolean(row.is_banned),
      createdAt: new Date(row.created_at as string).toISOString(),
    };
  }

  async createUser(input: {
    id: string;
    username: string;
    email?: string | null;
    passwordHash?: string | null;
    isGuest: boolean;
    avatar?: string;
    preferredToken?: TokenId;
    preferredRegion?: string;
  }): Promise<UserRecord> {
    const res = await this.pool.query(
      `INSERT INTO users (id, username, email, password_hash, is_guest, avatar, preferred_token, preferred_region)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [
        input.id,
        input.username,
        input.email ?? null,
        input.passwordHash ?? null,
        input.isGuest,
        input.avatar ?? 'compass',
        input.preferredToken ?? 'compass',
        input.preferredRegion ?? 'ap-south',
      ],
    );
    return this.mapUser(res.rows[0]);
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const res = await this.pool.query(`SELECT * FROM users WHERE id = $1`, [id]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.pool.query(`SELECT * FROM users WHERE LOWER(email) = LOWER($1)`, [email]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async getUserByUsername(username: string): Promise<UserRecord | null> {
    const res = await this.pool.query(`SELECT * FROM users WHERE LOWER(username) = LOWER($1)`, [username]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async updateUserProfile(
    id: string,
    patch: Partial<{ username: string; avatar: string; preferredToken: TokenId; preferredRegion: string }>,
  ): Promise<UserRecord | null> {
    const current = await this.getUserById(id);
    if (!current) return null;
    const res = await this.pool.query(
      `UPDATE users SET username = $1, avatar = $2, preferred_token = $3, preferred_region = $4, updated_at = NOW()
       WHERE id = $5 RETURNING *`,
      [
        patch.username ?? current.username,
        patch.avatar ?? current.avatar,
        patch.preferredToken ?? current.preferredToken,
        patch.preferredRegion ?? current.preferredRegion,
        id,
      ],
    );
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async createMatch(state: GameState, region: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO matches (id, mode, region, status, ruleset_json, state_json, player_count, turn_count)
         VALUES ($1, $2, $3, 'active', $4, $5, $6, $7)`,
        [
          state.matchId,
          state.mode,
          region,
          JSON.stringify(state.ruleset),
          JSON.stringify(state),
          state.players.length,
          state.turnNumber,
        ],
      );
      for (const p of state.players) {
        await client.query(
          `INSERT INTO match_players (match_id, user_id, player_id, display_name, token, is_ai)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [state.matchId, p.userId, p.id, p.name, p.token, p.isAI],
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  async saveMatchState(state: GameState): Promise<void> {
    await this.pool.query(
      `UPDATE matches SET state_json = $1, turn_count = $2 WHERE id = $3`,
      [JSON.stringify(state), state.turnNumber, state.matchId],
    );
  }

  async getActiveMatches(): Promise<GameState[]> {
    const res = await this.pool.query(`SELECT state_json FROM matches WHERE status = 'active'`);
    return res.rows.map((r) => JSON.parse(r.state_json) as GameState);
  }

  async getMatchState(matchId: string): Promise<GameState | null> {
    const res = await this.pool.query(`SELECT state_json FROM matches WHERE id = $1`, [matchId]);
    return res.rows[0] ? (JSON.parse(res.rows[0].state_json) as GameState) : null;
  }

  async finalizeMatch(
    state: GameState,
    durationSec: number,
    playerUpdates: UserMatchUpdate[],
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const winner = state.players.find((p) => p.id === state.winnerId);
      await client.query(
        `UPDATE matches SET status = 'completed', state_json = $1, winner_user_id = $2, turn_count = $3, duration_sec = $4, ended_at = NOW()
         WHERE id = $5`,
        [
          JSON.stringify(state),
          winner && !winner.isAI ? winner.userId : null,
          state.turnNumber,
          durationSec,
          state.matchId,
        ],
      );

      for (const upd of playerUpdates) {
        await client.query(
          `UPDATE match_players
           SET final_rank = $1, final_net_worth = $2, won = $3, xp_earned = $4, elo_delta = $5, stats_json = $6, ended_at = NOW()
           WHERE match_id = $7 AND player_id = $8`,
          [
            upd.finalRank,
            upd.finalNetWorth,
            upd.won,
            upd.xpEarned,
            upd.eloDelta,
            JSON.stringify(upd.stats),
            state.matchId,
            upd.playerId,
          ],
        );

        if (!upd.isAI) {
          const userRes = await client.query(`SELECT * FROM users WHERE id = $1 FOR UPDATE`, [upd.userId]);
          if (userRes.rows[0]) {
            const u = this.mapUser(userRes.rows[0]);
            const nextXp = u.xp + upd.xpEarned;
            const nextLevel = levelFromXp(nextXp);
            const nextElo = Math.max(400, u.eloRating + upd.eloDelta);
            const mergedAch = Array.from(new Set([...u.achievements, ...upd.newAchievements]));
            const mergedCos = Array.from(new Set([...u.unlockedCosmetics, ...upd.newCosmetics]));
            await client.query(
              `UPDATE users
               SET elo_rating = $1, xp = $2, level = $3, games_played = games_played + 1,
                   wins = wins + $4, losses = losses + $5, total_net_worth = total_net_worth + $6,
                   achievements = $7, unlocked_cosmetics = $8, updated_at = NOW()
               WHERE id = $9`,
              [
                nextElo,
                nextXp,
                nextLevel,
                upd.won ? 1 : 0,
                upd.won ? 0 : 1,
                upd.finalNetWorth,
                JSON.stringify(mergedAch),
                JSON.stringify(mergedCos),
                u.id,
              ],
            );
          }
        }
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  async getLeaderboard(
    period: 'weekly' | 'monthly' | 'all_time',
    limit = 25,
  ): Promise<LeaderboardEntry[]> {
    if (period === 'all_time') {
      const res = await this.pool.query(
        `SELECT id, username, avatar, elo_rating, level, games_played, wins, losses, total_net_worth
         FROM users WHERE games_played > 0 AND is_banned = FALSE
         ORDER BY elo_rating DESC, wins DESC, total_net_worth DESC LIMIT $1`,
        [limit],
      );
      return res.rows.map((r, idx) => {
        const gp = Number(r.games_played);
        const w = Number(r.wins);
        return {
          rank: idx + 1,
          userId: String(r.id),
          username: String(r.username),
          avatar: String(r.avatar),
          eloRating: Number(r.elo_rating),
          level: Number(r.level),
          gamesPlayed: gp,
          wins: w,
          losses: Number(r.losses),
          winRate: gp > 0 ? Math.round((w / gp) * 1000) / 10 : 0,
          totalNetWorth: Number(r.total_net_worth),
        };
      });
    }

    const interval = period === 'weekly' ? '7 days' : '30 days';
    const res = await this.pool.query(
      `SELECT u.id, u.username, u.avatar, u.elo_rating, u.level,
              COUNT(mp.match_id) AS gp,
              SUM(CASE WHEN mp.won THEN 1 ELSE 0 END) AS w,
              SUM(CASE WHEN NOT mp.won THEN 1 ELSE 0 END) AS l,
              SUM(mp.final_net_worth) AS nw
       FROM match_players mp
       JOIN users u ON u.id = mp.user_id
       WHERE mp.is_ai = FALSE AND mp.ended_at >= NOW() - INTERVAL '${interval}' AND u.is_banned = FALSE
       GROUP BY u.id
       ORDER BY w DESC, u.elo_rating DESC, nw DESC LIMIT $1`,
      [limit],
    );
    return res.rows.map((r, idx) => {
      const gp = Number(r.gp ?? 0);
      const w = Number(r.w ?? 0);
      return {
        rank: idx + 1,
        userId: String(r.id),
        username: String(r.username),
        avatar: String(r.avatar),
        eloRating: Number(r.elo_rating),
        level: Number(r.level),
        gamesPlayed: gp,
        wins: w,
        losses: Number(r.l ?? 0),
        winRate: gp > 0 ? Math.round((w / gp) * 1000) / 10 : 0,
        totalNetWorth: Number(r.nw ?? 0),
      };
    });
  }

  async getUserMatchHistory(userId: string, limit = 15): Promise<MatchSummaryRecord[]> {
    const res = await this.pool.query(
      `SELECT m.id, m.mode, m.region, m.status, m.player_count, m.turn_count, m.duration_sec,
              m.winner_user_id, u.username AS winner_name, m.started_at, m.ended_at
       FROM matches m
       JOIN match_players mp ON mp.match_id = m.id
       LEFT JOIN users u ON u.id = m.winner_user_id
       WHERE mp.user_id = $1
       ORDER BY m.started_at DESC LIMIT $2`,
      [userId, limit],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      mode: String(r.mode),
      region: String(r.region),
      status: String(r.status),
      playerCount: Number(r.player_count),
      turnCount: Number(r.turn_count),
      durationSec: Number(r.duration_sec),
      winnerUserId: r.winner_user_id ? String(r.winner_user_id) : null,
      winnerName: r.winner_name ? String(r.winner_name) : null,
      startedAt: new Date(r.started_at).toISOString(),
      endedAt: r.ended_at ? new Date(r.ended_at).toISOString() : null,
    }));
  }

  async getRecentMatches(limit = 12): Promise<MatchSummaryRecord[]> {
    const res = await this.pool.query(
      `SELECT m.id, m.mode, m.region, m.status, m.player_count, m.turn_count, m.duration_sec,
              m.winner_user_id, u.username AS winner_name, m.started_at, m.ended_at
       FROM matches m LEFT JOIN users u ON u.id = m.winner_user_id
       WHERE m.status = 'completed' ORDER BY m.ended_at DESC LIMIT $1`,
      [limit],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      mode: String(r.mode),
      region: String(r.region),
      status: String(r.status),
      playerCount: Number(r.player_count),
      turnCount: Number(r.turn_count),
      durationSec: Number(r.duration_sec),
      winnerUserId: r.winner_user_id ? String(r.winner_user_id) : null,
      winnerName: r.winner_name ? String(r.winner_name) : null,
      startedAt: new Date(r.started_at).toISOString(),
      endedAt: r.ended_at ? new Date(r.ended_at).toISOString() : null,
    }));
  }

  async getPlatformStats(): Promise<{ totalUsers: number; completedMatches: number; activeMatches: number }> {
    const [u, c, a] = await Promise.all([
      this.pool.query(`SELECT COUNT(*)::int AS c FROM users`),
      this.pool.query(`SELECT COUNT(*)::int AS c FROM matches WHERE status = 'completed'`),
      this.pool.query(`SELECT COUNT(*)::int AS c FROM matches WHERE status = 'active'`),
    ]);
    return {
      totalUsers: u.rows[0]?.c ?? 0,
      completedMatches: c.rows[0]?.c ?? 0,
      activeMatches: a.rows[0]?.c ?? 0,
    };
  }

  async saveChatMessage(msg: ChatMessageRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO chat_messages (id, channel, user_id, username, body, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [msg.id, msg.channel, msg.userId, msg.username, msg.body, msg.createdAt],
    );
  }

  async getChatHistory(channel: string, limit = 50): Promise<ChatMessageRecord[]> {
    const res = await this.pool.query(
      `SELECT id, channel, user_id, username, body, created_at FROM chat_messages
       WHERE channel = $1 ORDER BY created_at DESC LIMIT $2`,
      [channel, limit],
    );
    return res.rows.reverse().map((r) => ({
      id: String(r.id),
      channel: String(r.channel),
      userId: String(r.user_id),
      username: String(r.username),
      body: String(r.body),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async blockUser(blockerId: string, blockedId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [blockerId, blockedId],
    );
  }

  async unblockUser(blockerId: string, blockedId: string): Promise<void> {
    await this.pool.query(`DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2`, [
      blockerId,
      blockedId,
    ]);
  }

  async getBlockedUsers(blockerId: string): Promise<string[]> {
    const res = await this.pool.query(`SELECT blocked_id FROM user_blocks WHERE blocker_id = $1`, [
      blockerId,
    ]);
    return res.rows.map((r) => String(r.blocked_id));
  }

  async createReport(input: {
    id: string;
    reporterId: string;
    reportedUserId: string;
    matchId?: string;
    reason: string;
    details: string;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO moderation_reports (id, reporter_id, reported_user_id, match_id, reason, details)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [input.id, input.reporterId, input.reportedUserId, input.matchId ?? null, input.reason, input.details],
    );
  }
}

export function createRepository(databaseUrl: string): Repository {
  if (databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://')) {
    return new PostgresRepository(databaseUrl);
  }
  return new SqliteRepository(databaseUrl);
}
