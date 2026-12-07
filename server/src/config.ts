import path from 'node:path';

export interface ServerConfig {
  port: number;
  host: string;
  nodeEnv: string;
  databaseUrl: string;
  redisUrl: string | null;
  jwtSecret: string;
  corsOrigins: string[];
  reconnectGraceMs: number;
  matchmakingTickMs: number;
  aiThinkMs: number;
  quickMatchMinWaitMs: number;
  onlineMatchMinWaitMs: number;
}

export function loadConfig(overrides?: Partial<ServerConfig>): ServerConfig {
  const defaultSqlite = `sqlite://${path.resolve(process.cwd(), 'data', 'boulevard.db')}`;
  const corsRaw =
    process.env.CORS_ORIGINS ??
    'http://localhost:5173,http://localhost:5174,http://localhost:3000,http://localhost:3001,http://localhost:4000';

  const config: ServerConfig = {
    port: Number(process.env.PORT ?? 4000),
    host: process.env.HOST ?? '0.0.0.0',
    nodeEnv: process.env.NODE_ENV ?? 'development',
    databaseUrl: process.env.DATABASE_URL ?? defaultSqlite,
    redisUrl: process.env.REDIS_URL || null,
    jwtSecret: process.env.JWT_SECRET ?? 'boulevard-dev-secret-change-in-production-min-32-chars',
    corsOrigins: corsRaw.split(',').map((s) => s.trim()).filter(Boolean),
    reconnectGraceMs: Number(process.env.RECONNECT_GRACE_MS ?? 60_000),
    matchmakingTickMs: Number(process.env.MATCHMAKING_TICK_MS ?? 1_500),
    aiThinkMs: Number(process.env.AI_THINK_MS ?? 850),
    quickMatchMinWaitMs: Number(process.env.QUICK_MATCH_MIN_WAIT_MS ?? 4_000),
    onlineMatchMinWaitMs: Number(process.env.ONLINE_MATCH_MIN_WAIT_MS ?? 8_000),
    ...overrides,
  };

  if (
    config.nodeEnv === 'production' &&
    (config.jwtSecret.includes('change-in-production') ||
      config.jwtSecret.includes('replace-with-a-cryptographically-random'))
  ) {
    console.warn(
      '[boulevard] WARNING: Using a placeholder JWT_SECRET in production. Set a strong random 32+ character JWT_SECRET in your environment.',
    );
  }

  return config;
}
