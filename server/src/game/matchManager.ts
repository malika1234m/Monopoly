import {
  AVAILABLE_TOKENS,
  CLASSIC_RULESET,
  QUICK_RULESET,
  applyAction,
  chooseAIAction,
  createGame,
  type AIDifficulty,
  type GameAction,
  type GameEvent,
  type GameState,
  type PlayerSetupInput,
  type RNG,
  type RulesetConfig,
  type TokenId,
} from '@boulevard/engine';
import type { Repository, UserMatchUpdate } from '../db/repository.js';
import { ActionIdempotencyGuard, CryptoRNG, generateId } from '../security.js';
import type { QueuedMember } from '../matchmaking/matchmaker.js';

export interface MatchBroadcaster {
  emitMatchState(matchId: string, state: GameState, newEvents?: GameEvent[]): void;
  emitMatchNotification(matchId: string, notification: { type: string; message: string; targetUserId?: string }): void;
  emitPlayerStatus(matchId: string, payload: { playerId: string; userId: string; isConnected: boolean; aiTakeover: boolean }): void;
}

const AI_NAMES = [
  'Atlas Bot',
  'Vanguard AI',
  'Meridian Bot',
  'Keystone AI',
  'Sterling Bot',
  'Sovereign AI',
  'Citadel Bot',
];

export class MatchManager {
  private matches = new Map<string, GameState>();
  private matchQueues = new Map<string, Promise<unknown>>();
  private userActiveMatch = new Map<string, string>();
  private reconnectTimers = new Map<string, NodeJS.Timeout>();
  private aiTimers = new Map<string, NodeJS.Timeout>();
  private auctionTimers = new Map<string, NodeJS.Timeout>();
  private turnTimers = new Map<string, NodeJS.Timeout>();
  private idempotency = new ActionIdempotencyGuard();
  private rng: RNG;

  constructor(
    private repo: Repository,
    private broadcaster: MatchBroadcaster,
    private options: {
      reconnectGraceMs: number;
      aiThinkMs: number;
      rng?: RNG;
    },
  ) {
    this.rng = options.rng ?? new CryptoRNG();
  }

  async restoreActiveMatches(): Promise<number> {
    const active = await this.repo.getActiveMatches();
    for (const state of active) {
      this.matches.set(state.matchId, state);
      for (const p of state.players) {
        if (!p.isAI && !p.bankrupt) {
          this.userActiveMatch.set(p.userId, state.matchId);
        }
      }
      this.scheduleMatchAutomation(state.matchId);
    }
    return active.length;
  }

  getActiveMatchCount(): number {
    return this.matches.size;
  }

  getMatchState(matchId: string): GameState | null {
    return this.matches.get(matchId) ?? null;
  }

  async getMatchStateOrLoad(matchId: string): Promise<GameState | null> {
    const mem = this.matches.get(matchId);
    if (mem) return mem;
    return this.repo.getMatchState(matchId);
  }

  getActiveMatchIdForUser(userId: string): string | null {
    const matchId = this.userActiveMatch.get(userId);
    if (!matchId) return null;
    const state = this.matches.get(matchId);
    if (!state || state.phase === 'GAME_OVER') {
      this.userActiveMatch.delete(userId);
      return null;
    }
    return matchId;
  }

  async createMatchFromMembers(input: {
    mode: GameState['mode'];
    region: string;
    members: QueuedMember[];
    aiFillCount?: number;
    aiDifficulty?: AIDifficulty;
    rulesetOverride?: Partial<RulesetConfig>;
    randomizeFirstPlayer?: boolean;
  }): Promise<GameState> {
    const matchId = generateId('m');
    const usedTokens = new Set<TokenId>();
    const players: PlayerSetupInput[] = [];

    for (const m of input.members) {
      let token = m.token;
      if (usedTokens.has(token)) {
        token = AVAILABLE_TOKENS.find((t) => !usedTokens.has(t.id))!.id;
      }
      usedTokens.add(token);
      players.push({
        id: generateId('pl'),
        userId: m.userId,
        name: m.username,
        avatar: m.avatar,
        token,
        isAI: false,
      });
    }

    const aiCount = Math.min(input.aiFillCount ?? 0, 8 - players.length);
    for (let i = 0; i < aiCount; i++) {
      const token = AVAILABLE_TOKENS.find((t) => !usedTokens.has(t.id))!.id;
      usedTokens.add(token);
      players.push({
        id: generateId('ai'),
        userId: `ai_${matchId}_${i + 1}`,
        name: AI_NAMES[i % AI_NAMES.length],
        avatar: token,
        token,
        isAI: true,
        aiDifficulty: input.aiDifficulty ?? 'medium',
      });
    }

    const baseRules = input.mode === 'quick' ? QUICK_RULESET : CLASSIC_RULESET;
    const state = createGame({
      matchId,
      mode: input.mode,
      players,
      ruleset: { ...baseRules, ...input.rulesetOverride },
      rng: this.rng,
      now: Date.now(),
      randomizeFirstPlayer: input.randomizeFirstPlayer ?? true,
    });

    this.matches.set(matchId, state);
    for (const p of state.players) {
      if (!p.isAI) {
        this.userActiveMatch.set(p.userId, matchId);
      }
    }

    await this.repo.createMatch(state, input.region);
    this.scheduleMatchAutomation(matchId);
    return state;
  }

  /**
   * Serializes all mutations for a single match so simultaneous bids/trades/turns
   * are strictly atomic and consistent.
   */
  private enqueueForMatch<T>(matchId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.matchQueues.get(matchId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.matchQueues.set(matchId, next.catch(() => {}));
    return next;
  }

  async submitPlayerAction(
    matchId: string,
    userId: string,
    rawAction: Omit<GameAction, 'playerId'> | GameAction,
    actionId?: string,
  ): Promise<{ ok: boolean; error?: string; state?: GameState }> {
    return this.enqueueForMatch(matchId, async () => {
      const state = this.matches.get(matchId);
      if (!state) return { ok: false, error: 'Match not found or already completed.' };

      const player = state.players.find((p) => p.userId === userId && !p.isAI);
      if (!player) return { ok: false, error: 'You are not a participant in this match.' };

      if (!this.idempotency.checkAndMark(matchId, actionId)) {
        return { ok: true, state }; // Idempotent replay ignored cleanly
      }

      // Never trust client-supplied playerId — always enforce authenticated player.id!
      const action = { ...rawAction, playerId: player.id } as GameAction;
      return this.executeActionInternal(matchId, action);
    });
  }

  private async executeActionInternal(
    matchId: string,
    action: GameAction,
  ): Promise<{ ok: boolean; error?: string; state?: GameState }> {
    const state = this.matches.get(matchId);
    if (!state) return { ok: false, error: 'Match not found.' };

    const result = applyAction(state, action, this.rng, Date.now());
    if (!result.ok) {
      return { ok: false, error: result.error, state };
    }

    this.matches.set(matchId, result.state);
    await this.repo.saveMatchState(result.state);
    this.broadcaster.emitMatchState(matchId, result.state, result.newEvents);

    // Emit targeted notifications for key game events
    this.emitEventNotifications(result.state, result.newEvents);

    if (result.state.phase === 'GAME_OVER') {
      await this.handleGameOver(result.state);
    } else {
      this.scheduleMatchAutomation(matchId);
    }

    return { ok: true, state: result.state };
  }

  private emitEventNotifications(state: GameState, events: GameEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'TURN_ENDED') {
        const nextPlayer = state.players[state.currentPlayerIndex];
        if (nextPlayer && !nextPlayer.isAI) {
          this.broadcaster.emitMatchNotification(state.matchId, {
            type: 'your_turn',
            message: `It's your turn to roll!`,
            targetUserId: nextPlayer.userId,
          });
        }
      } else if (ev.type === 'TRADE_PROPOSED' && ev.targetId) {
        const target = state.players.find((p) => p.id === ev.targetId);
        if (target && !target.isAI) {
          this.broadcaster.emitMatchNotification(state.matchId, {
            type: 'trade_proposal',
            message: ev.message,
            targetUserId: target.userId,
          });
        }
      } else if (ev.type === 'AUCTION_STARTED') {
        this.broadcaster.emitMatchNotification(state.matchId, {
          type: 'auction',
          message: ev.message,
        });
      }
    }
  }

  handlePlayerDisconnect(userId: string): void {
    const matchId = this.userActiveMatch.get(userId);
    if (!matchId) return;
    const state = this.matches.get(matchId);
    if (!state || state.phase === 'GAME_OVER') return;

    const player = state.players.find((p) => p.userId === userId && !p.isAI);
    if (!player || player.bankrupt) return;

    player.isConnected = false;
    player.disconnectedAt = Date.now();
    this.broadcaster.emitPlayerStatus(matchId, {
      playerId: player.id,
      userId: player.userId,
      isConnected: false,
      aiTakeover: player.aiTakeover,
    });
    this.broadcaster.emitMatchNotification(matchId, {
      type: 'player_disconnected',
      message: `${player.name} disconnected. Waiting ${Math.round(this.options.reconnectGraceMs / 1000)}s for reconnection before AI takeover.`,
    });

    const timerKey = `${matchId}:${player.id}`;
    const existing = this.reconnectTimers.get(timerKey);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.reconnectTimers.delete(timerKey);
      const current = this.matches.get(matchId);
      if (!current || current.phase === 'GAME_OVER') return;
      const p = current.players.find((x) => x.id === player.id);
      if (!p || p.isConnected || p.bankrupt) return;

      p.aiTakeover = true;
      void this.repo.saveMatchState(current);
      this.broadcaster.emitPlayerStatus(matchId, {
        playerId: p.id,
        userId: p.userId,
        isConnected: false,
        aiTakeover: true,
      });
      this.broadcaster.emitMatchState(matchId, current);
      this.broadcaster.emitMatchNotification(matchId, {
        type: 'ai_takeover',
        message: `AI has temporarily taken over ${p.name}'s seat until they reconnect.`,
      });
      this.scheduleMatchAutomation(matchId);
    }, this.options.reconnectGraceMs);

    this.reconnectTimers.set(timerKey, timer);
  }

  handlePlayerReconnect(userId: string): GameState | null {
    const matchId = this.userActiveMatch.get(userId);
    if (!matchId) return null;
    const state = this.matches.get(matchId);
    if (!state) return null;

    const player = state.players.find((p) => p.userId === userId && !p.isAI);
    if (!player) return state;

    const timerKey = `${matchId}:${player.id}`;
    const existing = this.reconnectTimers.get(timerKey);
    if (existing) {
      clearTimeout(existing);
      this.reconnectTimers.delete(timerKey);
    }

    const wasDisconnected = !player.isConnected || player.aiTakeover;
    player.isConnected = true;
    player.disconnectedAt = null;
    player.aiTakeover = false;

    if (wasDisconnected) {
      void this.repo.saveMatchState(state);
      this.broadcaster.emitPlayerStatus(matchId, {
        playerId: player.id,
        userId: player.userId,
        isConnected: true,
        aiTakeover: false,
      });
      this.broadcaster.emitMatchState(matchId, state);
      this.broadcaster.emitMatchNotification(matchId, {
        type: 'player_reconnected',
        message: `${player.name} reconnected and reclaimed their seat!`,
      });
    }

    return state;
  }

  private scheduleMatchAutomation(matchId: string): void {
    const state = this.matches.get(matchId);
    if (!state || state.phase === 'GAME_OVER') return;

    this.clearTimersForMatch(matchId);

    // 1. Auction expiry timer
    if (state.phase === 'AUCTION' && state.auction) {
      const remainingMs = Math.max(50, state.auction.endsAt - Date.now() + 100);
      const t = setTimeout(() => {
        void this.enqueueForMatch(matchId, async () => {
          const cur = this.matches.get(matchId);
          if (cur && cur.phase === 'AUCTION' && cur.auction && Date.now() >= cur.auction.endsAt) {
            await this.executeActionInternal(matchId, { type: 'FINALIZE_AUCTION', force: false });
          }
        });
      }, remainingMs);
      this.auctionTimers.set(matchId, t);
    }

    // 2. AI action scheduling (for AI players OR disconnected humans under aiTakeover)
    const aiActor = this.findNextAIAction(state);
    if (aiActor) {
      const t = setTimeout(() => {
        void this.enqueueForMatch(matchId, async () => {
          const cur = this.matches.get(matchId);
          if (!cur || cur.phase === 'GAME_OVER') return;
          const freshAction = this.findNextAIAction(cur);
          if (freshAction) {
            await this.executeActionInternal(matchId, freshAction);
          }
        });
      }, this.options.aiThinkMs);
      this.aiTimers.set(matchId, t);
      return;
    }

    // 3. Human turn timeout safeguard (prevents AFK stalling)
    if (state.turnDeadlineAt && state.phase !== 'AUCTION') {
      const ms = Math.max(1000, state.turnDeadlineAt - Date.now());
      const t = setTimeout(() => {
        void this.enqueueForMatch(matchId, async () => {
          const cur = this.matches.get(matchId);
          if (!cur || cur.phase === 'GAME_OVER' || cur.phase === 'AUCTION') return;
          const actorId =
            cur.phase === 'DEBT_RESOLUTION' && cur.pendingDebt
              ? cur.pendingDebt.debtorId
              : cur.players[cur.currentPlayerIndex].id;
          const fallback = chooseAIAction(cur, actorId);
          if (fallback) {
            await this.executeActionInternal(matchId, fallback);
          }
        });
      }, ms);
      this.turnTimers.set(matchId, t);
    }
  }

  private findNextAIAction(state: GameState): GameAction | null {
    for (const p of state.players) {
      if (p.bankrupt) continue;
      if (!p.isAI && !p.aiTakeover) continue;
      const action = chooseAIAction(state, p.id);
      if (action) return action;
    }
    return null;
  }

  private async handleGameOver(state: GameState): Promise<void> {
    this.clearTimersForMatch(state.matchId);
    for (const [key, timer] of this.reconnectTimers.entries()) {
      if (key.startsWith(`${state.matchId}:`)) {
        clearTimeout(timer);
        this.reconnectTimers.delete(key);
      }
    }

    const durationSec = Math.max(
      1,
      Math.round(((state.endedAt ?? Date.now()) - state.startedAt) / 1000),
    );

    const humanPlayers = state.players.filter((p) => !p.isAI);
    const hasMultipleHumans = humanPlayers.length >= 2;
    const eloMap = new Map<string, number>();
    for (const p of humanPlayers) {
      const u = await this.repo.getUserById(p.userId);
      eloMap.set(p.userId, u?.eloRating ?? 1200);
    }

    const updates: UserMatchUpdate[] = state.rankings.map((rankRow) => {
      const player = state.players.find((p) => p.id === rankRow.playerId)!;
      const won = rankRow.rank === 1;
      const xpEarned =
        (won ? 120 : 50) +
        player.stats.propertiesBought * 8 +
        player.stats.auctionsWon * 15 +
        player.stats.tradesCompleted * 20;

      // Pairwise multiplayer Elo delta (only between human competitors, mild delta in AI mode)
      let eloDelta = 0;
      if (!player.isAI) {
        if (hasMultipleHumans) {
          const myElo = eloMap.get(player.userId) ?? 1200;
          let delta = 0;
          for (const opp of humanPlayers) {
            if (opp.userId === player.userId) continue;
            const oppRank = state.rankings.find((r) => r.playerId === opp.id)?.rank ?? 99;
            const oppElo = eloMap.get(opp.userId) ?? 1200;
            const expected = 1 / (1 + Math.pow(10, (oppElo - myElo) / 400));
            const actual = rankRow.rank < oppRank ? 1 : 0;
            delta += Math.round(24 * (actual - expected));
          }
          eloDelta = Math.round(delta / Math.max(1, humanPlayers.length - 1));
        } else {
          eloDelta = won ? 8 : -4;
        }
      }

      const newAchievements: string[] = [];
      const newCosmetics: string[] = [];
      if (won) {
        newAchievements.push('first_victory');
        newCosmetics.push('midnight-brass');
      }
      if (player.stats.auctionsWon >= 2) newAchievements.push('auction_shark');
      if (player.stats.tradesCompleted >= 2) newAchievements.push('master_negotiator');
      if (player.stats.housesBuilt >= 5) {
        newAchievements.push('skyline_architect');
        newCosmetics.push('royal-ivory');
      }
      if (rankRow.netWorth >= 3500) newAchievements.push('tycoon_elite');

      return {
        userId: player.userId,
        playerId: player.id,
        displayName: player.name,
        token: player.token,
        isAI: player.isAI,
        finalRank: rankRow.rank,
        finalNetWorth: rankRow.netWorth,
        won,
        xpEarned,
        eloDelta,
        stats: { ...player.stats },
        newAchievements,
        newCosmetics,
      };
    });

    await this.repo.finalizeMatch(state, durationSec, updates);

    for (const p of state.players) {
      if (!p.isAI && this.userActiveMatch.get(p.userId) === state.matchId) {
        this.userActiveMatch.delete(p.userId);
      }
    }
    this.matches.delete(state.matchId);
    this.idempotency.clearMatch(state.matchId);
  }

  private clearTimersForMatch(matchId: string): void {
    const ai = this.aiTimers.get(matchId);
    if (ai) clearTimeout(ai);
    this.aiTimers.delete(matchId);

    const auc = this.auctionTimers.get(matchId);
    if (auc) clearTimeout(auc);
    this.auctionTimers.delete(matchId);

    const turn = this.turnTimers.get(matchId);
    if (turn) clearTimeout(turn);
    this.turnTimers.delete(matchId);
  }

  shutdown(): void {
    for (const t of this.reconnectTimers.values()) clearTimeout(t);
    for (const t of this.aiTimers.values()) clearTimeout(t);
    for (const t of this.auctionTimers.values()) clearTimeout(t);
    for (const t of this.turnTimers.values()) clearTimeout(t);
    this.reconnectTimers.clear();
    this.aiTimers.clear();
    this.auctionTimers.clear();
    this.turnTimers.clear();
  }
}
