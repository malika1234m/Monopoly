import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as ioClient, type Socket } from 'socket.io-client';
import { SeededRNG, type GameState } from '@boulevard/engine';
import { buildServer, type BuiltServer } from '../src/app.js';

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 6000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);
    const handler = (data: T) => {
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    };
    socket.on(event, handler);
  });
}

function emitAck<T = unknown>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res: T) => resolve(res));
  });
}

async function createAuthedUser(
  baseUrl: string,
  username: string,
  region = 'ap-south',
): Promise<{ token: string; user: { id: string; username: string } }> {
  const res = await fetch(`${baseUrl}/api/v1/auth/guest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, preferredRegion: region }),
  });
  expect(res.status).toBe(201);
  return res.json() as Promise<{ token: string; user: { id: string; username: string } }>;
}

function connectSocket(baseUrl: string, token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

describe('Boulevard Authoritative Multiplayer Server Integration', () => {
  let server: BuiltServer;
  let baseUrl: string;

  beforeAll(async () => {
    server = await buildServer({
      config: {
        port: 0,
        host: '127.0.0.1',
        nodeEnv: 'test',
        databaseUrl: 'sqlite://:memory:',
        redisUrl: null,
        reconnectGraceMs: 450,
        matchmakingTickMs: 120,
        aiThinkMs: 60,
        quickMatchMinWaitMs: 150,
        onlineMatchMinWaitMs: 200,
      },
      rng: new SeededRNG(2026),
    });
    const address = await server.start();
    baseUrl = address.replace('http://[::1]', 'http://127.0.0.1');
  });

  afterAll(async () => {
    await server.stop();
  });

  it('registers, logs in, rejects invalid credentials, and rejects unauthenticated WebSockets', async () => {
    const reg = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'ColomboTycoon',
        email: 'colombo@boulevard.gg',
        password: 'password123',
        preferredRegion: 'ap-south',
      }),
    });
    expect(reg.status).toBe(201);
    const regData = (await reg.json()) as { token: string; user: { id: string; username: string } };
    expect(regData.user.username).toBe('ColomboTycoon');

    const loginOk = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'colombo@boulevard.gg', password: 'password123' }),
    });
    expect(loginOk.status).toBe(200);

    const loginBad = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'colombo@boulevard.gg', password: 'wrong' }),
    });
    expect(loginBad.status).toBe(401);

    // Unauthenticated socket must fail
    await expect(connectSocket(baseUrl, 'invalid.jwt.token')).rejects.toThrow();
  });

  it('matches players globally in public queue, runs synchronized gameplay, blocks cheating, and handles disconnect + AI takeover + reconnect', async () => {
    const u1 = await createAuthedUser(baseUrl, 'LankaPlayer', 'ap-south');
    const u2 = await createAuthedUser(baseUrl, 'TokyoPlayer', 'ap-south');

    const s1 = await connectSocket(baseUrl, u1.token);
    const s2 = await connectSocket(baseUrl, u2.token);

    try {
      const m1Promise = waitForEvent<{ matchId: string }>(s1, 'match:found');
      const m2Promise = waitForEvent<{ matchId: string }>(s2, 'match:found');

      const q1 = await emitAck<{ ok: boolean }>(s1, 'queue:join', { mode: 'quick', region: 'ap-south' });
      expect(q1.ok).toBe(true);
      // Duplicate queue attempt must be rejected
      const q1Dup = await emitAck<{ ok: boolean }>(s1, 'queue:join', { mode: 'quick', region: 'ap-south' });
      expect(q1Dup.ok).toBe(false);

      const q2 = await emitAck<{ ok: boolean }>(s2, 'queue:join', { mode: 'quick', region: 'ap-south' });
      expect(q2.ok).toBe(true);

      const [found1, found2] = await Promise.all([m1Promise, m2Promise]);
      expect(found1.matchId).toBe(found2.matchId);
      const matchId = found1.matchId;

      const j1 = await emitAck<{ ok: boolean; state: GameState }>(s1, 'match:join', { matchId });
      const j2 = await emitAck<{ ok: boolean; state: GameState }>(s2, 'match:join', { matchId });
      expect(j1.ok && j2.ok).toBe(true);

      const state = j1.state;
      const currentPlayer = state.players[state.currentPlayerIndex];
      const activeSock = currentPlayer.userId === u1.user.id ? s1 : s2;
      const otherSock = currentPlayer.userId === u1.user.id ? s2 : s1;

      // Anti-cheat: other player cannot roll out of turn even if forging playerId!
      const cheatAttempt = await emitAck<{ ok: boolean; error?: string }>(otherSock, 'match:action', {
        matchId,
        action: { type: 'ROLL_DICE', playerId: currentPlayer.id },
      });
      expect(cheatAttempt.ok).toBe(false);

      // Legitimate roll synchronizes across both sockets + idempotency key prevents replay
      const syncPromise = waitForEvent<{ state: GameState }>(otherSock, 'match:state');
      const rollRes = await emitAck<{ ok: boolean }>(activeSock, 'match:action', {
        matchId,
        action: { type: 'ROLL_DICE' },
        actionId: 'roll-1-unique',
      });
      expect(rollRes.ok).toBe(true);
      const synced = await syncPromise;
      expect(synced.state.lastDice).not.toBeNull();
      const versionAfterRoll = synced.state.version;

      // Replaying same actionId is ignored idempotently (version unchanged)
      const replay = await emitAck<{ ok: boolean }>(activeSock, 'match:action', {
        matchId,
        action: { type: 'ROLL_DICE' },
        actionId: 'roll-1-unique',
      });
      expect(replay.ok).toBe(true);
      expect(server.matchManager.getMatchState(matchId)?.version).toBe(versionAfterRoll);

      // Disconnect active player -> grace period -> AI takeover -> reconnect reclaims seat!
      const takeoverPromise = waitForEvent<{ playerId: string; aiTakeover: boolean }>(
        otherSock,
        'match:player_status',
      );
      activeSock.disconnect();
      const discStatus = await takeoverPromise;
      expect(discStatus.playerId).toBe(currentPlayer.id);

      // Wait for grace period (450ms) to trigger AI takeover
      await new Promise((r) => setTimeout(r, 650));
      const stateDuringTakeover = server.matchManager.getMatchState(matchId)!;
      const pAfterGrace = stateDuringTakeover.players.find((p) => p.id === currentPlayer.id)!;
      expect(pAfterGrace.isConnected).toBe(false);
      expect(pAfterGrace.aiTakeover).toBe(true);

      // Reconnect restores seat and clears aiTakeover!
      const reconnToken = currentPlayer.userId === u1.user.id ? u1.token : u2.token;
      const sReconnected = ioClient(baseUrl, {
        auth: { token: reconnToken },
        transports: ['websocket'],
        forceNew: true,
      });
      const restored = await waitForEvent<{ state: GameState }>(sReconnected, 'match:state');
      const pRestored = restored.state.players.find((p) => p.id === currentPlayer.id)!;
      expect(pRestored.isConnected).toBe(true);
      expect(pRestored.aiTakeover).toBe(false);
      sReconnected.disconnect();
    } finally {
      s1.disconnect();
      s2.disconnect();
    }
  });

  it('supports multiple simultaneous independent matches and cross-region global expansion', async () => {
    // Test cross-region matchmaking directly with deterministic time advancement
    const mm = server.matchmaker;
    const pLanka = await createAuthedUser(baseUrl, 'SriLankaGlobal', 'ap-south');
    const pUS = await createAuthedUser(baseUrl, 'NewYorkGlobal', 'us-east');

    mm.enqueueSolo(
      { userId: pLanka.user.id, username: pLanka.user.username, avatar: 'compass', token: 'compass', eloRating: 1200, gamesPlayed: 0 },
      'online',
      'ap-south',
      100_000,
    );
    mm.enqueueSolo(
      { userId: pUS.user.id, username: pUS.user.username, avatar: 'crown', token: 'crown', eloRating: 1200, gamesPlayed: 0 },
      'online',
      'us-east',
      100_000,
    );
    // At t+5s (regional stage), ap-south & us-east do not prematurely cross-region match
    expect(mm.runMatchmakingTick(105_000)).toHaveLength(0);
    // At t+35s (global expansion stage), they seamlessly match globally!
    const globalMatches = mm.runMatchmakingTick(135_000);
    expect(globalMatches).toHaveLength(1);
    expect(globalMatches[0].region).toBe('global');
    expect(globalMatches[0].members).toHaveLength(2);

    // Run 3 simultaneous AI matches concurrently and verify isolation
    const [m1, m2, m3] = await Promise.all([
      fetch(`${baseUrl}/api/v1/matches/ai`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pLanka.token}` },
        body: JSON.stringify({ aiCount: 2, difficulty: 'easy', preset: 'quick' }),
      }).then((r) => r.json() as Promise<{ matchId: string }>),
      fetch(`${baseUrl}/api/v1/matches/ai`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pUS.token}` },
        body: JSON.stringify({ aiCount: 3, difficulty: 'medium', preset: 'classic' }),
      }).then((r) => r.json() as Promise<{ matchId: string }>),
      fetch(`${baseUrl}/api/v1/matches/ai`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pLanka.token}` },
        body: JSON.stringify({ aiCount: 1, difficulty: 'hard', preset: 'quick' }),
      }).then((r) => r.json() as Promise<{ matchId: string }>),
    ]);

    expect(new Set([m1.matchId, m2.matchId, m3.matchId]).size).toBe(3);
    expect(server.matchManager.getMatchState(m1.matchId)?.players).toHaveLength(3);
    expect(server.matchManager.getMatchState(m2.matchId)?.players).toHaveLength(4);
    expect(server.matchManager.getMatchState(m3.matchId)?.players).toHaveLength(2);
  });

  it('supports Play With Friends in the public global queue (party + global solo player)', async () => {
    const f1 = await createAuthedUser(baseUrl, 'FriendA', 'eu-west');
    const f2 = await createAuthedUser(baseUrl, 'FriendB', 'eu-west');
    const solo = await createAuthedUser(baseUrl, 'GlobalSolo', 'eu-west');

    const sf1 = await connectSocket(baseUrl, f1.token);
    const sf2 = await connectSocket(baseUrl, f2.token);
    const sSolo = await connectSocket(baseUrl, solo.token);

    try {
      const created = await emitAck<{ ok: boolean; party: { code: string; members: unknown[] } }>(
        sf1,
        'party:create',
        { region: 'eu-west', mode: 'online' },
      );
      expect(created.ok).toBe(true);

      const joined = await emitAck<{ ok: boolean; party: { members: unknown[] } }>(
        sf2,
        'party:join',
        { code: created.party.code },
      );
      expect(joined.ok).toBe(true);
      expect(joined.party.members).toHaveLength(2);

      const p1Found = waitForEvent<{ matchId: string; mode: string; players: unknown[] }>(sf1, 'match:found');
      const p2Found = waitForEvent<{ matchId: string; mode: string; players: unknown[] }>(sf2, 'match:found');
      const soloFound = waitForEvent<{ matchId: string; mode: string; players: unknown[] }>(sSolo, 'match:found');

      const pq = await emitAck<{ ok: boolean }>(sf1, 'party:queue', { mode: 'online' });
      expect(pq.ok).toBe(true);
      const sq = await emitAck<{ ok: boolean }>(sSolo, 'queue:join', { mode: 'online', region: 'eu-west' });
      expect(sq.ok).toBe(true);

      const [m1, m2, m3] = await Promise.all([p1Found, p2Found, soloFound]);
      expect(m1.matchId).toBe(m2.matchId);
      expect(m2.matchId).toBe(m3.matchId);
      expect(m1.mode).toBe('friends_public');
      expect(m1.players).toHaveLength(3);
    } finally {
      sf1.disconnect();
      sf2.disconnect();
      sSolo.disconnect();
    }
  });

  it('runs AI match, completes game via bankruptcy, updates leaderboard & enforces chat moderation', async () => {
    const u = await createAuthedUser(baseUrl, 'SoloChallenger', 'ap-south');
    const aiRes = await fetch(`${baseUrl}/api/v1/matches/ai`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${u.token}`,
      },
      body: JSON.stringify({ aiCount: 1, difficulty: 'easy', preset: 'quick' }),
    });
    expect(aiRes.status).toBe(201);
    const { matchId } = (await aiRes.json()) as { matchId: string };

    const sock = await connectSocket(baseUrl, u.token);
    try {
      await emitAck(sock, 'match:join', { matchId });

      // Chat moderation blocks abusive term and allows clean message
      const badChat = await emitAck<{ ok: boolean; error?: string }>(sock, 'chat:send', {
        channel: `match:${matchId}`,
        body: 'you are a shithead',
      });
      expect(badChat.ok).toBe(false);

      const goodChat = await emitAck<{ ok: boolean }>(sock, 'chat:send', {
        channel: `match:${matchId}`,
        body: 'Good luck everyone!',
      });
      expect(goodChat.ok).toBe(true);

      // Force AI opponent into bankruptcy so human wins and leaderboard updates
      const st = server.matchManager.getMatchState(matchId)!;
      const human = st.players.find((p) => !p.isAI)!;
      // Wait briefly until human's turn, or force clean forfeit/win test:
      const aiPlayer = st.players.find((p) => p.isAI)!;
      st.currentPlayerIndex = st.players.findIndex((p) => p.id === human.id);
      st.phase = 'AWAITING_END_TURN';
      // Make human declare bankruptcy to complete match cleanly and verify real leaderboard + stats update
      const donePromise = waitForEvent<{ state: GameState }>(sock, 'match:state');
      const res = await emitAck<{ ok: boolean }>(sock, 'match:action', {
        matchId,
        action: { type: 'DECLARE_BANKRUPTCY' },
      });
      expect(res.ok).toBe(true);
      const finished = await donePromise;
      expect(finished.state.phase).toBe('GAME_OVER');
      expect(finished.state.winnerId).toBe(aiPlayer.id);

      // Verify leaderboard reflects real completed match stats!
      const lbRes = await fetch(`${baseUrl}/api/v1/leaderboard?period=all_time`);
      const lbData = (await lbRes.json()) as { entries: Array<{ username: string; gamesPlayed: number }> };
      expect(lbData.entries.some((e) => e.username === 'SoloChallenger' && e.gamesPlayed >= 1)).toBe(true);

      const weeklyRes = await fetch(`${baseUrl}/api/v1/leaderboard?period=weekly`);
      const weeklyData = (await weeklyRes.json()) as { entries: Array<{ username: string }> };
      expect(weeklyData.entries.some((e) => e.username === 'SoloChallenger')).toBe(true);
    } finally {
      sock.disconnect();
    }
  });
});
