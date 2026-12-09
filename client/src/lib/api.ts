import type { GameState, TokenId } from '@monopoly/engine';

export const API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined) || '';

export interface UserProfile {
  id: string;
  username: string;
  email: string | null;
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
  winRate: number;
  totalNetWorth: number;
  unlockedCosmetics: string[];
  achievements: string[];
  createdAt: string;
}

export interface PlatformStats {
  onlinePlayers: number;
  queuedPlayers: number;
  queueBreakdown: { online: number; quick: number; total: number };
  activeMatches: number;
  completedMatches: number;
  totalUsers: number;
}

export interface LeaderboardRow {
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

export interface MatchSummary {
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

export interface ChatMsg {
  id: string;
  channel: string;
  userId: string;
  username: string;
  body: string;
  createdAt: string;
}

export interface PartyState {
  partyId: string;
  code: string;
  leaderId: string;
  region: string;
  mode: 'online' | 'quick';
  members: Array<{
    userId: string;
    username: string;
    avatar: string;
    token: TokenId;
    eloRating: number;
  }>;
  inQueue: boolean;
}

export interface QueueStatus {
  inQueue: boolean;
  ticketId?: string;
  mode?: 'online' | 'quick';
  region?: string;
  playersFound: number;
  targetPlayers: number;
  waitStage: 'regional' | 'expanded' | 'global';
  elapsedSec: number;
  status: 'searching' | 'match_found' | 'starting' | 'idle';
  partyId?: string;
}

export const REGIONS = [
  { code: 'ap-south', label: 'South Asia (Sri Lanka / India)' },
  { code: 'ap-east', label: 'East Asia & Oceania' },
  { code: 'eu-west', label: 'Europe & Middle East' },
  { code: 'us-east', label: 'North America East' },
  { code: 'us-west', label: 'North America West' },
  { code: 'sa-east', label: 'South America' },
] as const;

export function detectDefaultRegion(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (tz.includes('Colombo') || tz.includes('Kolkata') || tz.includes('Karachi') || tz.includes('Dhaka')) {
      return 'ap-south';
    }
    if (tz.startsWith('Asia/') || tz.startsWith('Australia/') || tz.startsWith('Pacific/')) {
      return 'ap-east';
    }
    if (tz.startsWith('Europe/') || tz.startsWith('Africa/')) return 'eu-west';
    if (tz.includes('Los_Angeles') || tz.includes('Vancouver') || tz.includes('Phoenix')) return 'us-west';
    if (tz.includes('Sao_Paulo') || tz.includes('Buenos_Aires') || tz.includes('Lima')) return 'sa-east';
    if (tz.startsWith('America/')) return 'us-east';
  } catch {
    // ignore
  }
  return 'ap-south';
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function apiRequest<T>(
  path: string,
  options?: { method?: string; body?: unknown; token?: string | null },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options?.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options?.token) headers['Authorization'] = `Bearer ${options.token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  }
  return data;
}

export async function fetchPlatformStats(): Promise<PlatformStats> {
  return apiRequest<PlatformStats>('/api/v1/stats/overview');
}

export async function fetchLeaderboard(
  period: 'weekly' | 'monthly' | 'all_time' = 'all_time',
  limit = 25,
): Promise<{ period: string; entries: LeaderboardRow[] }> {
  return apiRequest(`/api/v1/leaderboard?period=${period}&limit=${limit}`);
}

export async function fetchRecentMatches(): Promise<{ matches: MatchSummary[] }> {
  return apiRequest('/api/v1/matches/recent');
}

export async function fetchMatchSnapshot(matchId: string, token: string): Promise<{ state: GameState }> {
  return apiRequest(`/api/v1/matches/${matchId}`, { token });
}
