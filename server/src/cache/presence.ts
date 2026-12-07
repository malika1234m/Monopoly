import { Redis } from 'ioredis';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Server as SocketIOServer } from 'socket.io';

export class PresenceManager {
  private userSockets = new Map<string, Set<string>>();
  private redisPub: Redis | null = null;
  private redisSub: Redis | null = null;

  async attachRedisIfConfigured(io: SocketIOServer, redisUrl: string | null): Promise<boolean> {
    if (!redisUrl) return false;
    try {
      this.redisPub = new Redis(redisUrl, { maxRetriesPerRequest: 2, lazyConnect: true });
      this.redisSub = this.redisPub.duplicate();
      await Promise.all([this.redisPub.connect(), this.redisSub.connect()]);
      io.adapter(createAdapter(this.redisPub, this.redisSub));
      return true;
    } catch {
      this.redisPub?.disconnect();
      this.redisSub?.disconnect();
      this.redisPub = null;
      this.redisSub = null;
      return false;
    }
  }

  registerSocket(userId: string, socketId: string): void {
    let set = this.userSockets.get(userId);
    if (!set) {
      set = new Set();
      this.userSockets.set(userId, set);
    }
    set.add(socketId);
  }

  unregisterSocket(userId: string, socketId: string): boolean {
    const set = this.userSockets.get(userId);
    if (!set) return true;
    set.delete(socketId);
    if (set.size === 0) {
      this.userSockets.delete(userId);
      return true; // user now completely offline
    }
    return false;
  }

  isUserOnline(userId: string): boolean {
    return (this.userSockets.get(userId)?.size ?? 0) > 0;
  }

  getOnlineUserCount(): number {
    return this.userSockets.size;
  }

  async close(): Promise<void> {
    if (this.redisPub) await this.redisPub.quit().catch(() => {});
    if (this.redisSub) await this.redisSub.quit().catch(() => {});
  }
}
