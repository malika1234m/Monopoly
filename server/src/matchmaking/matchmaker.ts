import type { TokenId } from '@boulevard/engine';
import { generateId } from '../security.js';

export type QueueMode = 'online' | 'quick';

export type RegionCode =
  | 'ap-south'
  | 'ap-east'
  | 'eu-west'
  | 'us-east'
  | 'us-west'
  | 'sa-east';

export const REGIONS: Array<{ code: RegionCode; label: string; neighbors: RegionCode[] }> = [
  { code: 'ap-south', label: 'South Asia (Sri Lanka / India)', neighbors: ['ap-east', 'eu-west'] },
  { code: 'ap-east', label: 'East Asia & Oceania', neighbors: ['ap-south', 'us-west'] },
  { code: 'eu-west', label: 'Europe & Middle East', neighbors: ['ap-south', 'us-east'] },
  { code: 'us-east', label: 'North America East', neighbors: ['us-west', 'eu-west', 'sa-east'] },
  { code: 'us-west', label: 'North America West', neighbors: ['us-east', 'ap-east'] },
  { code: 'sa-east', label: 'South America', neighbors: ['us-east', 'eu-west'] },
];

export interface QueuedMember {
  userId: string;
  username: string;
  avatar: string;
  token: TokenId;
  eloRating: number;
  gamesPlayed: number;
}

export interface QueueTicket {
  ticketId: string;
  mode: QueueMode;
  region: RegionCode;
  isParty: boolean;
  partyId?: string;
  members: QueuedMember[];
  averageElo: number;
  hasRatedData: boolean;
  enqueuedAt: number;
}

export interface PartyState {
  partyId: string;
  code: string;
  leaderId: string;
  region: RegionCode;
  mode: QueueMode;
  members: QueuedMember[];
  inQueue: boolean;
  createdAt: number;
}

export interface QueueStatusPayload {
  inQueue: boolean;
  ticketId?: string;
  mode?: QueueMode;
  region?: RegionCode;
  playersFound: number;
  targetPlayers: number;
  waitStage: 'regional' | 'expanded' | 'global';
  elapsedSec: number;
  status: 'searching' | 'match_found' | 'starting' | 'idle';
  partyId?: string;
}

export interface MatchedGroup {
  mode: QueueMode;
  region: string;
  hasParty: boolean;
  partyIds: string[];
  members: QueuedMember[];
}

export interface MatchmakerOptions {
  quickMatchMinWaitMs: number;
  onlineMatchMinWaitMs: number;
}

export class GlobalMatchmaker {
  private tickets: QueueTicket[] = [];
  private userToTicket = new Map<string, string>();
  private parties = new Map<string, PartyState>();
  private codeToParty = new Map<string, string>();
  private userToParty = new Map<string, string>();
  private options: MatchmakerOptions;

  constructor(options: MatchmakerOptions) {
    this.options = options;
  }

  getQueueSize(): number {
    return this.tickets.reduce((sum, t) => sum + t.members.length, 0);
  }

  getQueueBreakdown(): { online: number; quick: number; total: number } {
    let online = 0;
    let quick = 0;
    for (const t of this.tickets) {
      if (t.mode === 'online') online += t.members.length;
      else quick += t.members.length;
    }
    return { online, quick, total: online + quick };
  }

  isUserQueued(userId: string): boolean {
    return this.userToTicket.has(userId);
  }

  enqueueSolo(
    member: QueuedMember,
    mode: QueueMode,
    region: RegionCode,
    now = Date.now(),
  ): { ok: boolean; error?: string; ticket?: QueueTicket } {
    if (this.userToTicket.has(member.userId)) {
      return { ok: false, error: 'You are already in the matchmaking queue.' };
    }
    const partyId = this.userToParty.get(member.userId);
    if (partyId) {
      this.leaveParty(member.userId);
    }

    const ticket: QueueTicket = {
      ticketId: generateId('q'),
      mode,
      region,
      isParty: false,
      members: [member],
      averageElo: member.eloRating,
      hasRatedData: member.gamesPlayed > 0,
      enqueuedAt: now,
    };
    this.tickets.push(ticket);
    this.userToTicket.set(member.userId, ticket.ticketId);
    return { ok: true, ticket };
  }

  cancelQueue(userId: string): { removedTicket: QueueTicket | null; affectedUserIds: string[] } {
    const ticketId = this.userToTicket.get(userId);
    if (!ticketId) return { removedTicket: null, affectedUserIds: [] };

    const idx = this.tickets.findIndex((t) => t.ticketId === ticketId);
    if (idx === -1) {
      this.userToTicket.delete(userId);
      return { removedTicket: null, affectedUserIds: [] };
    }

    const [removed] = this.tickets.splice(idx, 1);
    const affected = removed.members.map((m) => m.userId);
    for (const uid of affected) {
      this.userToTicket.delete(uid);
    }
    if (removed.partyId) {
      const party = this.parties.get(removed.partyId);
      if (party) party.inQueue = false;
    }
    return { removedTicket: removed, affectedUserIds: affected };
  }

  // --- Play With Friends (Public Matchmaking Party) ---

  createParty(leader: QueuedMember, region: RegionCode, mode: QueueMode = 'online'): PartyState {
    if (this.userToTicket.has(leader.userId)) {
      this.cancelQueue(leader.userId);
    }
    if (this.userToParty.has(leader.userId)) {
      this.leaveParty(leader.userId);
    }

    const partyId = generateId('pty');
    const code = Math.random().toString(36).slice(2, 8).toUpperCase();
    const party: PartyState = {
      partyId,
      code,
      leaderId: leader.userId,
      region,
      mode,
      members: [leader],
      inQueue: false,
      createdAt: Date.now(),
    };
    this.parties.set(partyId, party);
    this.codeToParty.set(code, partyId);
    this.userToParty.set(leader.userId, partyId);
    return party;
  }

  joinPartyByCode(
    code: string,
    member: QueuedMember,
  ): { ok: boolean; error?: string; party?: PartyState } {
    const normalized = code.trim().toUpperCase();
    const partyId = this.codeToParty.get(normalized);
    if (!partyId) return { ok: false, error: 'Party code not found.' };

    const party = this.parties.get(partyId);
    if (!party) return { ok: false, error: 'Party no longer exists.' };
    if (party.inQueue) return { ok: false, error: 'Party is already searching in the global queue.' };
    if (party.members.some((m) => m.userId === member.userId)) {
      return { ok: true, party };
    }
    if (party.members.length >= 4) {
      return { ok: false, error: 'Party is full (maximum 4 friends per public queue group).' };
    }

    if (this.userToTicket.has(member.userId)) {
      this.cancelQueue(member.userId);
    }
    if (this.userToParty.has(member.userId)) {
      this.leaveParty(member.userId);
    }

    party.members.push(member);
    this.userToParty.set(member.userId, partyId);
    return { ok: true, party };
  }

  leaveParty(userId: string): { party: PartyState | null; dissolved: boolean; remainingUserIds: string[] } {
    const partyId = this.userToParty.get(userId);
    if (!partyId) return { party: null, dissolved: false, remainingUserIds: [] };

    const party = this.parties.get(partyId);
    this.userToParty.delete(userId);
    if (!party) return { party: null, dissolved: true, remainingUserIds: [] };

    if (party.inQueue) {
      this.cancelQueue(userId);
    }

    party.members = party.members.filter((m) => m.userId !== userId);
    if (party.members.length === 0) {
      this.parties.delete(partyId);
      this.codeToParty.delete(party.code);
      return { party: null, dissolved: true, remainingUserIds: [] };
    }

    if (party.leaderId === userId) {
      party.leaderId = party.members[0].userId;
    }
    return {
      party,
      dissolved: false,
      remainingUserIds: party.members.map((m) => m.userId),
    };
  }

  getUserParty(userId: string): PartyState | null {
    const partyId = this.userToParty.get(userId);
    return partyId ? (this.parties.get(partyId) ?? null) : null;
  }

  enqueueParty(
    leaderId: string,
    mode?: QueueMode,
    now = Date.now(),
  ): { ok: boolean; error?: string; ticket?: QueueTicket; party?: PartyState } {
    const party = this.getUserParty(leaderId);
    if (!party) return { ok: false, error: 'You are not in a party.' };
    if (party.leaderId !== leaderId) {
      return { ok: false, error: 'Only the party leader can start public matchmaking.' };
    }
    if (party.inQueue) return { ok: false, error: 'Party is already in queue.' };

    const queueMode = mode ?? party.mode;
    party.mode = queueMode;
    party.inQueue = true;

    const avgElo = Math.round(
      party.members.reduce((s, m) => s + m.eloRating, 0) / party.members.length,
    );
    const ticket: QueueTicket = {
      ticketId: generateId('qp'),
      mode: queueMode,
      region: party.region,
      isParty: true,
      partyId: party.partyId,
      members: [...party.members],
      averageElo: avgElo,
      hasRatedData: party.members.some((m) => m.gamesPlayed > 0),
      enqueuedAt: now,
    };
    this.tickets.push(ticket);
    for (const m of party.members) {
      this.userToTicket.set(m.userId, ticket.ticketId);
    }
    return { ok: true, ticket, party };
  }

  getStatusForUser(userId: string, now = Date.now()): QueueStatusPayload {
    const ticketId = this.userToTicket.get(userId);
    if (!ticketId) {
      return {
        inQueue: false,
        playersFound: 0,
        targetPlayers: 4,
        waitStage: 'regional',
        elapsedSec: 0,
        status: 'idle',
      };
    }

    const ticket = this.tickets.find((t) => t.ticketId === ticketId);
    if (!ticket) {
      return {
        inQueue: false,
        playersFound: 0,
        targetPlayers: 4,
        waitStage: 'regional',
        elapsedSec: 0,
        status: 'idle',
      };
    }

    const elapsedMs = Math.max(0, now - ticket.enqueuedAt);
    const waitStage = this.getWaitStage(elapsedMs);
    const compatible = this.findCompatibleTickets(ticket, now);
    const playersFound = compatible.reduce((s, t) => s + t.members.length, 0);

    return {
      inQueue: true,
      ticketId: ticket.ticketId,
      mode: ticket.mode,
      region: ticket.region,
      playersFound,
      targetPlayers: ticket.mode === 'quick' ? 4 : 4,
      waitStage,
      elapsedSec: Math.floor(elapsedMs / 1000),
      status: 'searching',
      partyId: ticket.partyId,
    };
  }

  private getWaitStage(elapsedMs: number): 'regional' | 'expanded' | 'global' {
    if (elapsedMs < 15_000) return 'regional';
    if (elapsedMs < 30_000) return 'expanded';
    return 'global';
  }

  private areRegionsCompatible(a: QueueTicket, b: QueueTicket, now: number): boolean {
    if (a.region === b.region) return true;
    const maxWait = Math.max(now - a.enqueuedAt, now - b.enqueuedAt);
    const stage = this.getWaitStage(maxWait);
    if (stage === 'global') return true;
    if (stage === 'expanded') {
      const regA = REGIONS.find((r) => r.code === a.region);
      return regA ? regA.neighbors.includes(b.region) : true;
    }
    return false;
  }

  private areSkillsCompatible(a: QueueTicket, b: QueueTicket, now: number): boolean {
    if (!a.hasRatedData || !b.hasRatedData) return true;
    const maxWait = Math.max(now - a.enqueuedAt, now - b.enqueuedAt);
    const stage = this.getWaitStage(maxWait);
    if (stage === 'global') return true;
    const maxDiff = stage === 'regional' ? 200 : 450;
    return Math.abs(a.averageElo - b.averageElo) <= maxDiff;
  }

  private findCompatibleTickets(anchor: QueueTicket, now: number): QueueTicket[] {
    const result: QueueTicket[] = [anchor];
    let seats = anchor.members.length;
    const maxSeats = anchor.mode === 'quick' ? 4 : 8;

    for (const candidate of this.tickets) {
      if (candidate.ticketId === anchor.ticketId) continue;
      if (candidate.mode !== anchor.mode) continue;
      if (seats + candidate.members.length > maxSeats) continue;
      if (!this.areRegionsCompatible(anchor, candidate, now)) continue;
      if (!this.areSkillsCompatible(anchor, candidate, now)) continue;
      result.push(candidate);
      seats += candidate.members.length;
    }
    return result;
  }

  /**
   * Runs one matchmaking sweep and returns all ready matches.
   * Starts immediately at 4+ players, or at 2-3 players once the anchor has waited
   * past quickMatchMinWaitMs / onlineMatchMinWaitMs so players never stall waiting for 8.
   */
  runMatchmakingTick(now = Date.now()): MatchedGroup[] {
    const formed: MatchedGroup[] = [];
    const consumed = new Set<string>();

    // Oldest tickets first for fairness
    const ordered = [...this.tickets].sort((a, b) => a.enqueuedAt - b.enqueuedAt);

    for (const anchor of ordered) {
      if (consumed.has(anchor.ticketId)) continue;
      const group: QueueTicket[] = [anchor];
      let seatCount = anchor.members.length;
      const maxSeats = anchor.mode === 'quick' ? 4 : 8;
      const idealSeats = 4;

      for (const cand of ordered) {
        if (cand.ticketId === anchor.ticketId || consumed.has(cand.ticketId)) continue;
        if (cand.mode !== anchor.mode) continue;
        if (seatCount + cand.members.length > maxSeats) continue;
        if (!this.areRegionsCompatible(anchor, cand, now)) continue;
        if (!this.areSkillsCompatible(anchor, cand, now)) continue;
        group.push(cand);
        seatCount += cand.members.length;
        if (seatCount >= idealSeats && anchor.mode === 'quick') break;
      }

      const waitedMs = now - anchor.enqueuedAt;
      const minWait =
        anchor.mode === 'quick'
          ? this.options.quickMatchMinWaitMs
          : this.options.onlineMatchMinWaitMs;

      // Require at least 2 distinct tickets if it's a party of 1, or >=2 total players
      // Note: a party of 2+ friends will wait briefly for global players before launching
      const hasGlobalPartner = group.length > 1 || !anchor.isParty;
      const ready =
        seatCount >= idealSeats ||
        (seatCount >= 2 && waitedMs >= minWait && (hasGlobalPartner || waitedMs >= minWait * 2));

      if (ready && seatCount >= 2) {
        const regions = new Set(group.map((t) => t.region));
        const members: QueuedMember[] = [];
        const partyIds: string[] = [];

        for (const t of group) {
          consumed.add(t.ticketId);
          members.push(...t.members);
          if (t.partyId) {
            partyIds.push(t.partyId);
            const p = this.parties.get(t.partyId);
            if (p) p.inQueue = false;
          }
        }

        formed.push({
          mode: anchor.mode,
          region: regions.size === 1 ? anchor.region : 'global',
          hasParty: partyIds.length > 0,
          partyIds,
          members,
        });
      }
    }

    if (consumed.size > 0) {
      this.tickets = this.tickets.filter((t) => !consumed.has(t.ticketId));
      for (const [uid, tid] of this.userToTicket.entries()) {
        if (consumed.has(tid)) this.userToTicket.delete(uid);
      }
    }

    return formed;
  }

  /**
   * Explicitly pulls a waiting player/party out of queue to launch immediately with AI backfill
   * ONLY when the user opts in after waiting.
   */
  popTicketForManualAIFill(userId: string): QueueTicket | null {
    const { removedTicket } = this.cancelQueue(userId);
    return removedTicket;
  }
}
