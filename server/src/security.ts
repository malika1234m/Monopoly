import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { RNG } from '@boulevard/engine';

export class CryptoRNG implements RNG {
  nextInt(min: number, max: number): number {
    return crypto.randomInt(min, max + 1);
  }
}

export interface AuthTokenPayload {
  sub: string;
  username: string;
  isGuest: boolean;
}

export function signAuthToken(payload: AuthTokenPayload, secret: string): string {
  return jwt.sign(payload, secret, { expiresIn: '14d', issuer: 'boulevard' });
}

export function verifyAuthToken(token: string, secret: string): AuthTokenPayload | null {
  try {
    const decoded = jwt.verify(token, secret, { issuer: 'boulevard' }) as AuthTokenPayload;
    if (!decoded || typeof decoded.sub !== 'string') return null;
    return decoded;
  } catch {
    return null;
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

const BLOCKED_TERMS = [
  'slur',
  'nigger',
  'faggot',
  'retard',
  'kys',
  'fuckyou',
  'shithead',
];

export function sanitizeText(input: string, maxLen = 280): string {
  const cleaned = input
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
  return cleaned;
}

export function moderateChatMessage(input: string): { allowed: boolean; text: string; reason?: string } {
  const text = sanitizeText(input, 280);
  if (!text) return { allowed: false, text: '', reason: 'Message cannot be empty.' };

  const normalized = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const term of BLOCKED_TERMS) {
    if (normalized.includes(term)) {
      return {
        allowed: false,
        text: '',
        reason: 'Message blocked by community moderation filter.',
      };
    }
  }
  return { allowed: true, text };
}

/**
 * Simple in-memory sliding-window rate limiter for WebSocket events.
 */
export class SocketRateLimiter {
  private buckets = new Map<string, number[]>();

  allow(key: string, maxRequests: number, windowMs: number, now = Date.now()): boolean {
    const list = this.buckets.get(key) ?? [];
    const cutoff = now - windowMs;
    const recent = list.filter((t) => t > cutoff);
    if (recent.length >= maxRequests) {
      this.buckets.set(key, recent);
      return false;
    }
    recent.push(now);
    this.buckets.set(key, recent);
    return true;
  }

  clear(key: string): void {
    this.buckets.delete(key);
  }
}

/**
 * Per-match replay & duplicate-transaction guard using client-provided actionId.
 */
export class ActionIdempotencyGuard {
  private seen = new Map<string, Set<string>>();

  checkAndMark(matchId: string, actionId: string | undefined): boolean {
    if (!actionId) return true;
    let set = this.seen.get(matchId);
    if (!set) {
      set = new Set();
      this.seen.set(matchId, set);
    }
    if (set.has(actionId)) return false;
    set.add(actionId);
    if (set.size > 2000) {
      const first = set.values().next().value;
      if (first) set.delete(first);
    }
    return true;
  }

  clearMatch(matchId: string): void {
    this.seen.delete(matchId);
  }
}
