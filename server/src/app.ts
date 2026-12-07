import http from 'node:http';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { z } from 'zod';
import {
  AVAILABLE_TOKENS,
  getPublicBoardMetadata,
  type GameAction,
  type GameEvent,
  type GameState,
  type RNG,
  type TokenId,
} from '@boulevard/engine';
import { loadConfig, type ServerConfig } from './config.js';
import { createRepository, type Repository, type UserRecord } from './db/repository.js';
import { PresenceManager } from './cache/presence.js';
import {
  GlobalMatchmaker,
  REGIONS,
  type QueueMode,
  type QueuedMember,
  type RegionCode,
} from './matchmaking/matchmaker.js';
import { MatchManager } from './game/matchManager.js';
import {
  SocketRateLimiter,
  generateId,
  hashPassword,
  moderateChatMessage,
  sanitizeText,
  signAuthToken,
  verifyAuthToken,
  verifyPassword,
} from './security.js';

const TOKEN_IDS = AVAILABLE_TOKENS.map((t) => t.id) as [TokenId, ...TokenId[]];
const REGION_CODES = REGIONS.map((r) => r.code) as [RegionCode, ...RegionCode[]];

const registerSchema = z.object({
  username: z.string().trim().min(3).max(24).regex(/^[a-zA-Z0-9_ -]+$/),
  email: z.string().trim().email().max(120),
  password: z.string().min(6).max(72),
  preferredRegion: z.enum(REGION_CODES).optional(),
  preferredToken: z.enum(TOKEN_IDS).optional(),
});

const loginSchema = z.object({
  identifier: z.string().trim().min(2).max(120),
  password: z.string().min(1).max(72),
});

const guestSchema = z.object({
  username: z.string().trim().min(2).max(24).optional(),
  preferredRegion: z.enum(REGION_CODES).optional(),
  preferredToken: z.enum(TOKEN_IDS).optional(),
});

const profilePatchSchema = z.object({
  username: z.string().trim().min(3).max(24).regex(/^[a-zA-Z0-9_ -]+$/).optional(),
  avatar: z.string().trim().min(2).max(32).optional(),
  preferredToken: z.enum(TOKEN_IDS).optional(),
  preferredRegion: z.enum(REGION_CODES).optional(),
});

const createAIMatchSchema = z.object({
  aiCount: z.number().int().min(1).max(7).default(3),
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
  preset: z.enum(['classic', 'quick']).default('classic'),
});

const reportSchema = z.object({
  reportedUserId: z.string().min(2).max(80),
  matchId: z.string().max(80).optional(),
  reason: z.enum(['harassment', 'cheating', 'stalling', 'inappropriate_name', 'other']),
  details: z.string().max(500).default(''),
});

const ALLOWED_REACTIONS = new Set(['applause', 'deal', 'dice', 'crown', 'sweat', 'gg']);

function publicUser(u: UserRecord) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    isGuest: u.isGuest,
    avatar: u.avatar,
    preferredToken: u.preferredToken,
    preferredRegion: u.preferredRegion,
    eloRating: u.eloRating,
    xp: u.xp,
    level: u.level,
    gamesPlayed: u.gamesPlayed,
    wins: u.wins,
    losses: u.losses,
    winRate: u.gamesPlayed > 0 ? Math.round((u.wins / u.gamesPlayed) * 1000) / 10 : 0,
    totalNetWorth: u.totalNetWorth,
    unlockedCosmetics: u.unlockedCosmetics,
    achievements: u.achievements,
    createdAt: u.createdAt,
  };
}

function toQueuedMember(u: UserRecord): QueuedMember {
  return {
    userId: u.id,
    username: u.username,
    avatar: u.avatar,
    token: u.preferredToken,
    eloRating: u.eloRating,
    gamesPlayed: u.gamesPlayed,
  };
}

export interface BuiltServer {
  app: FastifyInstance;
  httpServer: http.Server;
  io: SocketIOServer;
  repo: Repository;
  matchmaker: GlobalMatchmaker;
  matchManager: MatchManager;
  presence: PresenceManager;
  config: ServerConfig;
  start(): Promise<string>;
  stop(): Promise<void>;
}

export async function buildServer(options?: {
  config?: Partial<ServerConfig>;
  rng?: RNG;
}): Promise<BuiltServer> {
  const config = loadConfig(options?.config);
  const repo = createRepository(config.databaseUrl);
  await repo.init();

  const app = Fastify({
    logger: config.nodeEnv === 'production' ? { level: 'info' } : false,
  });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: config.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.register(rateLimit, {
    max: config.nodeEnv === 'test' ? 2000 : 180,
    timeWindow: '1 minute',
  });

  const presence = new PresenceManager();
  const matchmaker = new GlobalMatchmaker({
    quickMatchMinWaitMs: config.quickMatchMinWaitMs,
    onlineMatchMinWaitMs: config.onlineMatchMinWaitMs,
  });
  const socketRateLimiter = new SocketRateLimiter();

  let io!: SocketIOServer;

  const matchManager = new MatchManager(
    repo,
    {
      emitMatchState(matchId: string, state: GameState, newEvents?: GameEvent[]) {
        io?.to(`match:${matchId}`).emit('match:state', { state, newEvents: newEvents ?? [] });
      },
      emitMatchNotification(matchId, notification) {
        if (notification.targetUserId) {
          io?.to(`user:${notification.targetUserId}`).emit('notification', {
            matchId,
            ...notification,
          });
        } else {
          io?.to(`match:${matchId}`).emit('notification', { matchId, ...notification });
        }
      },
      emitPlayerStatus(matchId, payload) {
        io?.to(`match:${matchId}`).emit('match:player_status', payload);
      },
    },
    {
      reconnectGraceMs: config.reconnectGraceMs,
      aiThinkMs: config.aiThinkMs,
      rng: options?.rng,
    },
  );

  await matchManager.restoreActiveMatches();

  // Auth helper for HTTP routes
  async function requireAuth(req: FastifyRequest): Promise<UserRecord | null> {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7);
    const decoded = verifyAuthToken(token, config.jwtSecret);
    if (!decoded) return null;
    const user = await repo.getUserById(decoded.sub);
    if (!user || user.isBanned) return null;
    return user;
  }

  // --- REST API ROUTES ---

  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'boulevard-server',
      onlinePlayers: presence.getOnlineUserCount(),
      queuedPlayers: matchmaker.getQueueSize(),
      activeMatches: matchManager.getActiveMatchCount(),
      uptimeSec: Math.floor(process.uptime()),
    };
  });

  app.get('/api/v1/meta/board', async () => {
    return {
      ...getPublicBoardMetadata(),
      regions: REGIONS,
    };
  });

  app.get('/api/v1/stats/overview', async () => {
    const dbStats = await repo.getPlatformStats();
    return {
      onlinePlayers: presence.getOnlineUserCount(),
      queuedPlayers: matchmaker.getQueueSize(),
      queueBreakdown: matchmaker.getQueueBreakdown(),
      activeMatches: matchManager.getActiveMatchCount(),
      completedMatches: dbStats.completedMatches,
      totalUsers: dbStats.totalUsers,
    };
  });

  app.post('/api/v1/auth/register', async (req, reply) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid input.' });
    }
    const { username, email, password, preferredRegion, preferredToken } = parsed.data;
    if (await repo.getUserByEmail(email)) {
      return reply.code(409).send({ error: 'An account with this email already exists.' });
    }
    if (await repo.getUserByUsername(username)) {
      return reply.code(409).send({ error: 'That display name is already taken.' });
    }

    const passwordHash = await hashPassword(password);
    const user = await repo.createUser({
      id: generateId('usr'),
      username: sanitizeText(username, 24),
      email: email.toLowerCase(),
      passwordHash,
      isGuest: false,
      avatar: preferredToken ?? 'compass',
      preferredToken: preferredToken ?? 'compass',
      preferredRegion: preferredRegion ?? 'ap-south',
    });

    const token = signAuthToken(
      { sub: user.id, username: user.username, isGuest: false },
      config.jwtSecret,
    );
    return reply.code(201).send({ token, user: publicUser(user) });
  });

  app.post('/api/v1/auth/login', async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Please enter valid credentials.' });
    }
    const { identifier, password } = parsed.data;
    const user =
      (await repo.getUserByEmail(identifier)) ?? (await repo.getUserByUsername(identifier));
    if (!user || !user.passwordHash) {
      return reply.code(401).send({ error: 'Invalid credentials.' });
    }
    if (user.isBanned) {
      return reply.code(403).send({ error: 'This account has been suspended.' });
    }
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) {
      return reply.code(401).send({ error: 'Invalid credentials.' });
    }
    const token = signAuthToken(
      { sub: user.id, username: user.username, isGuest: false },
      config.jwtSecret,
    );
    return { token, user: publicUser(user) };
  });

  app.post('/api/v1/auth/guest', async (req, reply) => {
    const parsed = guestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid guest parameters.' });
    }
    const suffix = Math.floor(1000 + Math.random() * 9000);
    const baseName = parsed.data.username
      ? sanitizeText(parsed.data.username, 18)
      : `Tycoon_${suffix}`;
    let candidate = baseName;
    if (await repo.getUserByUsername(candidate)) {
      candidate = `${baseName.slice(0, 16)}_${Math.floor(100 + Math.random() * 899)}`;
    }
    const chosenToken =
      parsed.data.preferredToken ??
      AVAILABLE_TOKENS[Math.floor(Math.random() * AVAILABLE_TOKENS.length)].id;

    const user = await repo.createUser({
      id: generateId('gst'),
      username: candidate,
      isGuest: true,
      avatar: chosenToken,
      preferredToken: chosenToken,
      preferredRegion: parsed.data.preferredRegion ?? 'ap-south',
    });
    const token = signAuthToken(
      { sub: user.id, username: user.username, isGuest: true },
      config.jwtSecret,
    );
    return reply.code(201).send({ token, user: publicUser(user) });
  });

  app.get('/api/v1/auth/me', async (req, reply) => {
    const user = await requireAuth(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required.' });
    const activeMatchId = matchManager.getActiveMatchIdForUser(user.id);
    const blockedUserIds = await repo.getBlockedUsers(user.id);
    const party = matchmaker.getUserParty(user.id);
    const queueStatus = matchmaker.getStatusForUser(user.id);
    return {
      user: publicUser(user),
      activeMatchId,
      blockedUserIds,
      party,
      queueStatus,
    };
  });

  app.patch('/api/v1/profile', async (req, reply) => {
    const user = await requireAuth(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required.' });
    const parsed = profilePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid profile data.' });
    }
    if (parsed.data.username && parsed.data.username.toLowerCase() !== user.username.toLowerCase()) {
      if (await repo.getUserByUsername(parsed.data.username)) {
        return reply.code(409).send({ error: 'Display name is already taken.' });
      }
    }
    const updated = await repo.updateUserProfile(user.id, parsed.data);
    return { user: publicUser(updated!) };
  });

  app.get('/api/v1/profile/:userId', async (req, reply) => {
    const { userId } = req.params as { userId: string };
    const user = await repo.getUserById(userId);
    if (!user) return reply.code(404).send({ error: 'Player not found.' });
    const history = await repo.getUserMatchHistory(userId, 15);
    return { user: publicUser(user), matchHistory: history };
  });

  app.get('/api/v1/leaderboard', async (req) => {
    const q = req.query as { period?: string; limit?: string };
    const period: 'weekly' | 'monthly' | 'all_time' =
      q.period === 'weekly' || q.period === 'monthly' ? q.period : 'all_time';
    const limit = Math.min(50, Math.max(5, Number(q.limit ?? 25) || 25));
    const entries = await repo.getLeaderboard(period, limit);
    return { period, entries };
  });

  app.get('/api/v1/matches/recent', async () => {
    const matches = await repo.getRecentMatches(12);
    return { matches };
  });

  app.get('/api/v1/matches/:matchId', async (req, reply) => {
    const { matchId } = req.params as { matchId: string };
    const state = await matchManager.getMatchStateOrLoad(matchId);
    if (!state) return reply.code(404).send({ error: 'Match not found.' });
    return { state };
  });

  app.post('/api/v1/matches/ai', async (req, reply) => {
    const user = await requireAuth(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required.' });
    const parsed = createAIMatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid AI match configuration.' });
    }
    matchmaker.cancelQueue(user.id);
    const state = await matchManager.createMatchFromMembers({
      mode: parsed.data.preset === 'quick' ? 'quick' : 'ai',
      region: user.preferredRegion,
      members: [toQueuedMember(user)],
      aiFillCount: parsed.data.aiCount,
      aiDifficulty: parsed.data.difficulty,
    });
    return reply.code(201).send({ matchId: state.matchId, state });
  });

  app.post('/api/v1/moderation/block', async (req, reply) => {
    const user = await requireAuth(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required.' });
    const body = z.object({ blockedUserId: z.string().min(2).max(80) }).safeParse(req.body);
    if (!body.success || body.data.blockedUserId === user.id) {
      return reply.code(400).send({ error: 'Invalid user to block.' });
    }
    await repo.blockUser(user.id, body.data.blockedUserId);
    return { ok: true, blockedUserIds: await repo.getBlockedUsers(user.id) };
  });

  app.delete('/api/v1/moderation/block/:blockedId', async (req, reply) => {
    const user = await requireAuth(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required.' });
    const { blockedId } = req.params as { blockedId: string };
    await repo.unblockUser(user.id, blockedId);
    return { ok: true, blockedUserIds: await repo.getBlockedUsers(user.id) };
  });

  app.post('/api/v1/moderation/report', async (req, reply) => {
    const user = await requireAuth(req);
    if (!user) return reply.code(401).send({ error: 'Authentication required.' });
    const parsed = reportSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid report payload.' });
    }
    await repo.createReport({
      id: generateId('rep'),
      reporterId: user.id,
      reportedUserId: parsed.data.reportedUserId,
      matchId: parsed.data.matchId,
      reason: parsed.data.reason,
      details: sanitizeText(parsed.data.details, 500),
    });
    return reply.code(201).send({ ok: true });
  });

  // --- SOCKET.IO REAL-TIME SERVER ---

  await app.ready();
  const httpServer = app.server;
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: config.corsOrigins,
      credentials: true,
    },
    pingInterval: 10_000,
    pingTimeout: 10_000,
  });

  await presence.attachRedisIfConfigured(io, config.redisUrl);

  function broadcastLobbyPulse() {
    io.to('lobby').emit('lobby:stats', {
      onlinePlayers: presence.getOnlineUserCount(),
      queuedPlayers: matchmaker.getQueueSize(),
      queueBreakdown: matchmaker.getQueueBreakdown(),
      activeMatches: matchManager.getActiveMatchCount(),
    });
  }

  function emitQueueStatusesForAll() {
    for (const socket of io.sockets.sockets.values()) {
      const uid = socket.data.userId as string | undefined;
      if (uid && matchmaker.isUserQueued(uid)) {
        socket.emit('queue:status', matchmaker.getStatusForUser(uid));
      }
    }
  }

  // Periodic Global Matchmaking Loop
  const matchmakingInterval = setInterval(() => {
    void (async () => {
      const formed = matchmaker.runMatchmakingTick(Date.now());
      for (const group of formed) {
        for (const m of group.members) {
          io.to(`user:${m.userId}`).emit('queue:status', {
            inQueue: false,
            mode: group.mode,
            playersFound: group.members.length,
            targetPlayers: group.members.length,
            waitStage: group.region === 'global' ? 'global' : 'regional',
            elapsedSec: 0,
            status: 'match_found',
          });
        }

        const state = await matchManager.createMatchFromMembers({
          mode: group.hasParty ? 'friends_public' : group.mode,
          region: group.region,
          members: group.members,
        });

        for (const m of group.members) {
          io.to(`user:${m.userId}`).emit('match:found', {
            matchId: state.matchId,
            mode: state.mode,
            region: group.region,
            players: state.players.map((p) => ({
              id: p.id,
              name: p.name,
              token: p.token,
              isAI: p.isAI,
            })),
          });
        }
        for (const pid of group.partyIds) {
          const pty = group.members
            .map((m) => matchmaker.getUserParty(m.userId))
            .find((p) => p?.partyId === pid);
          if (pty) {
            for (const member of pty.members) {
              io.to(`user:${member.userId}`).emit('party:update', { party: pty });
            }
          }
        }
      }

      emitQueueStatusesForAll();
      if (formed.length > 0) broadcastLobbyPulse();
    })();
  }, config.matchmakingTickMs);

  // Socket Authentication Middleware
  io.use(async (socket, next) => {
    const token =
      (socket.handshake.auth?.token as string | undefined) ??
      (socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '') as string | undefined);
    if (!token) return next(new Error('Authentication token required.'));

    const payload = verifyAuthToken(token, config.jwtSecret);
    if (!payload) return next(new Error('Invalid or expired session token.'));

    const user = await repo.getUserById(payload.sub);
    if (!user || user.isBanned) return next(new Error('User account unavailable.'));

    socket.data.userId = user.id;
    socket.data.username = user.username;
    next();
  });

  io.on('connection', async (socket: Socket) => {
    const userId = socket.data.userId as string;
    const user = await repo.getUserById(userId);
    if (!user) {
      socket.disconnect();
      return;
    }

    presence.registerSocket(userId, socket.id);
    await socket.join(`user:${userId}`);
    await socket.join('lobby');
    broadcastLobbyPulse();

    // Auto-reconnect if player has an active match!
    const activeMatchId = matchManager.getActiveMatchIdForUser(userId);
    if (activeMatchId) {
      await socket.join(`match:${activeMatchId}`);
      const restored = matchManager.handlePlayerReconnect(userId);
      if (restored) {
        socket.emit('match:state', { state: restored, newEvents: [] });
      }
    }

    // --- Matchmaking Events ---

    socket.on(
      'queue:join',
      async (
        payload: { mode?: QueueMode; region?: RegionCode },
        ack?: (res: { ok: boolean; error?: string; status?: unknown }) => void,
      ) => {
        if (!socketRateLimiter.allow(`q:${userId}`, 10, 10_000)) {
          return ack?.({ ok: false, error: 'Too many matchmaking requests. Please wait.' });
        }
        const freshUser = await repo.getUserById(userId);
        if (!freshUser) return ack?.({ ok: false, error: 'User not found.' });

        const mode: QueueMode = payload?.mode === 'quick' ? 'quick' : 'online';
        const region: RegionCode = REGION_CODES.includes(payload?.region as RegionCode)
          ? (payload.region as RegionCode)
          : (freshUser.preferredRegion as RegionCode);

        const res = matchmaker.enqueueSolo(toQueuedMember(freshUser), mode, region);
        if (!res.ok) return ack?.({ ok: false, error: res.error });

        const status = matchmaker.getStatusForUser(userId);
        socket.emit('queue:status', status);
        broadcastLobbyPulse();
        ack?.({ ok: true, status });
      },
    );

    socket.on('queue:cancel', (ack?: (res: { ok: boolean }) => void) => {
      const { affectedUserIds } = matchmaker.cancelQueue(userId);
      for (const uid of affectedUserIds) {
        io.to(`user:${uid}`).emit('queue:status', matchmaker.getStatusForUser(uid));
        const pty = matchmaker.getUserParty(uid);
        if (pty) io.to(`user:${uid}`).emit('party:update', { party: pty });
      }
      broadcastLobbyPulse();
      ack?.({ ok: true });
    });

    socket.on(
      'queue:launch_with_ai',
      async (
        payload: { difficulty?: 'easy' | 'medium' | 'hard' } | undefined,
        ack?: (res: { ok: boolean; matchId?: string; error?: string }) => void,
      ) => {
        const ticket = matchmaker.popTicketForManualAIFill(userId);
        if (!ticket) {
          return ack?.({ ok: false, error: 'You are not currently in queue.' });
        }
        const aiFill = Math.max(1, 4 - ticket.members.length);
        const state = await matchManager.createMatchFromMembers({
          mode: ticket.isParty ? 'friends_public' : ticket.mode,
          region: ticket.region,
          members: ticket.members,
          aiFillCount: aiFill,
          aiDifficulty: payload?.difficulty ?? 'medium',
        });
        for (const m of ticket.members) {
          io.to(`user:${m.userId}`).emit('match:found', {
            matchId: state.matchId,
            mode: state.mode,
            region: ticket.region,
            players: state.players.map((p) => ({
              id: p.id,
              name: p.name,
              token: p.token,
              isAI: p.isAI,
            })),
          });
        }
        broadcastLobbyPulse();
        ack?.({ ok: true, matchId: state.matchId });
      },
    );

    // --- Play With Friends (Public Party Queue) ---

    socket.on(
      'party:create',
      async (
        payload: { region?: RegionCode; mode?: QueueMode } | undefined,
        ack?: (res: { ok: boolean; party?: unknown; error?: string }) => void,
      ) => {
        const freshUser = await repo.getUserById(userId);
        if (!freshUser) return ack?.({ ok: false, error: 'User not found.' });
        const region = REGION_CODES.includes(payload?.region as RegionCode)
          ? (payload!.region as RegionCode)
          : (freshUser.preferredRegion as RegionCode);
        const mode: QueueMode = payload?.mode === 'quick' ? 'quick' : 'online';
        const party = matchmaker.createParty(toQueuedMember(freshUser), region, mode);
        socket.emit('party:update', { party });
        ack?.({ ok: true, party });
      },
    );

    socket.on(
      'party:join',
      async (
        payload: { code?: string },
        ack?: (res: { ok: boolean; party?: unknown; error?: string }) => void,
      ) => {
        const freshUser = await repo.getUserById(userId);
        if (!freshUser || !payload?.code) return ack?.({ ok: false, error: 'Invalid party code.' });
        const res = matchmaker.joinPartyByCode(payload.code, toQueuedMember(freshUser));
        if (!res.ok || !res.party) return ack?.({ ok: false, error: res.error });
        for (const m of res.party.members) {
          io.to(`user:${m.userId}`).emit('party:update', { party: res.party });
        }
        ack?.({ ok: true, party: res.party });
      },
    );

    socket.on('party:leave', (ack?: (res: { ok: boolean }) => void) => {
      const res = matchmaker.leaveParty(userId);
      socket.emit('party:update', { party: null });
      for (const uid of res.remainingUserIds) {
        io.to(`user:${uid}`).emit('party:update', { party: res.party });
      }
      ack?.({ ok: true });
    });

    socket.on(
      'party:queue',
      (
        payload: { mode?: QueueMode } | undefined,
        ack?: (res: { ok: boolean; error?: string }) => void,
      ) => {
        const res = matchmaker.enqueueParty(userId, payload?.mode);
        if (!res.ok || !res.party) return ack?.({ ok: false, error: res.error });
        for (const m of res.party.members) {
          io.to(`user:${m.userId}`).emit('party:update', { party: res.party });
          io.to(`user:${m.userId}`).emit('queue:status', matchmaker.getStatusForUser(m.userId));
        }
        broadcastLobbyPulse();
        ack?.({ ok: true });
      },
    );

    // --- Match Room & Authoritative Gameplay Actions ---

    socket.on(
      'match:join',
      async (
        payload: { matchId?: string },
        ack?: (res: { ok: boolean; state?: GameState; error?: string }) => void,
      ) => {
        if (!payload?.matchId) return ack?.({ ok: false, error: 'Missing matchId.' });
        const state = await matchManager.getMatchStateOrLoad(payload.matchId);
        if (!state) return ack?.({ ok: false, error: 'Match not found.' });

        await socket.join(`match:${payload.matchId}`);
        const reconnected = matchManager.handlePlayerReconnect(userId);
        const currentState = reconnected?.matchId === payload.matchId ? reconnected : state;
        socket.emit('match:state', { state: currentState, newEvents: [] });
        const history = await repo.getChatHistory(`match:${payload.matchId}`, 50);
        socket.emit('chat:history', { channel: `match:${payload.matchId}`, messages: history });
        ack?.({ ok: true, state: currentState });
      },
    );

    socket.on(
      'match:action',
      async (
        payload: { matchId?: string; action?: Omit<GameAction, 'playerId'>; actionId?: string },
        ack?: (res: { ok: boolean; error?: string }) => void,
      ) => {
        if (!socketRateLimiter.allow(`act:${userId}`, 30, 5_000)) {
          return ack?.({ ok: false, error: 'Action rate limit exceeded. Slow down.' });
        }
        if (!payload?.matchId || !payload?.action || typeof payload.action.type !== 'string') {
          return ack?.({ ok: false, error: 'Invalid action payload.' });
        }

        const result = await matchManager.submitPlayerAction(
          payload.matchId,
          userId,
          payload.action,
          payload.actionId,
        );
        ack?.({ ok: result.ok, error: result.error });
      },
    );

    // --- Social: Chat & Emoji Reactions ---

    socket.on(
      'chat:history',
      async (
        payload: { channel?: string },
        ack?: (res: { ok: boolean; messages?: unknown[] }) => void,
      ) => {
        const channel = payload?.channel?.startsWith('match:') ? payload.channel : 'global';
        const messages = await repo.getChatHistory(channel, 50);
        socket.emit('chat:history', { channel, messages });
        ack?.({ ok: true, messages });
      },
    );

    socket.on(
      'chat:send',
      async (
        payload: { channel?: string; body?: string },
        ack?: (res: { ok: boolean; error?: string }) => void,
      ) => {
        if (!socketRateLimiter.allow(`chat:${userId}`, 8, 10_000)) {
          return ack?.({ ok: false, error: 'Chat cooldown active. Wait a few seconds.' });
        }
        const mod = moderateChatMessage(payload?.body ?? '');
        if (!mod.allowed) return ack?.({ ok: false, error: mod.reason });

        const channel = payload?.channel?.startsWith('match:') ? payload.channel : 'global';
        const freshUser = await repo.getUserById(userId);
        const msg = {
          id: generateId('msg'),
          channel,
          userId,
          username: freshUser?.username ?? (socket.data.username as string),
          body: mod.text,
          createdAt: new Date().toISOString(),
        };
        await repo.saveChatMessage(msg);

        if (channel === 'global') {
          io.to('lobby').emit('chat:message', msg);
        } else {
          io.to(channel).emit('chat:message', msg);
        }
        ack?.({ ok: true });
      },
    );

    socket.on('match:reaction', (payload: { matchId?: string; reaction?: string }) => {
      if (!payload?.matchId || !payload?.reaction || !ALLOWED_REACTIONS.has(payload.reaction)) {
        return;
      }
      if (!socketRateLimiter.allow(`react:${userId}`, 6, 8_000)) return;
      io.to(`match:${payload.matchId}`).emit('match:reaction', {
        userId,
        username: socket.data.username,
        reaction: payload.reaction,
        at: Date.now(),
      });
    });

    // --- Disconnect Cleanup ---

    socket.on('disconnect', () => {
      const fullyOffline = presence.unregisterSocket(userId, socket.id);
      if (fullyOffline) {
        const { affectedUserIds } = matchmaker.cancelQueue(userId);
        for (const uid of affectedUserIds) {
          if (uid !== userId) {
            io.to(`user:${uid}`).emit('queue:status', matchmaker.getStatusForUser(uid));
          }
        }
        matchManager.handlePlayerDisconnect(userId);
      }
      broadcastLobbyPulse();
    });
  });

  return {
    app,
    httpServer,
    io,
    repo,
    matchmaker,
    matchManager,
    presence,
    config,
    async start() {
      const address = await app.listen({ port: config.port, host: config.host });
      return address;
    },
    async stop() {
      clearInterval(matchmakingInterval);
      matchManager.shutdown();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await presence.close();
      await app.close();
      await repo.close();
    },
  };
}
