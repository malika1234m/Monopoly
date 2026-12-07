import { useEffect, useState } from 'react';
import { Gavel, Timer } from 'lucide-react';
import { BOARD_SPACES, type GameState } from '@monopoly/engine';
import { PROPERTY_THEMES } from '../lib/propertyThemes';
import { TokenIcon } from './BrandAndTokens';

interface AuctionModalProps {
  state: GameState;
  myPlayerId?: string;
  onBid: (amount: number) => void;
  onPass: () => void;
}

export function AuctionModal({ state, myPlayerId, onBid, onPass }: AuctionModalProps) {
  const auction = state.auction;
  const [now, setNow] = useState(Date.now());
  const [customBid, setCustomBid] = useState('');

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 120);
    return () => clearInterval(id);
  }, []);

  if (!auction) return null;

  const space = BOARD_SPACES[auction.spaceIndex];
  const group = space.colorGroup ? PROPERTY_THEMES[space.colorGroup] : null;
  const highestBidder = auction.highestBidderId
    ? state.players.find((p) => p.id === auction.highestBidderId)
    : null;
  const me = myPlayerId ? state.players.find((p) => p.id === myPlayerId) : null;

  const remainingMs = Math.max(0, auction.endsAt - now);
  const remainingSec = (remainingMs / 1000).toFixed(1);
  const totalMs = Math.max(1000, state.ruleset.auctionInitialDurationSec * 1000);
  const pct = Math.min(100, (remainingMs / totalMs) * 100);

  const hasPassed = Boolean(myPlayerId && auction.passedPlayerIds.includes(myPlayerId));
  const isHighest = Boolean(myPlayerId && auction.highestBidderId === myPlayerId);
  const canParticipate = Boolean(
    me &&
      !me.bankrupt &&
      auction.eligiblePlayerIds.includes(me.id) &&
      !hasPassed &&
      !isHighest,
  );

  const minNext = auction.currentBid + 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Live Property Auction"
      data-testid="auction-modal"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-brass-400/50 bg-table-900 shadow-2xl">
        {/* Header */}
        <div
          className="flex items-center justify-between gap-2 px-5 py-4 text-ivory-50"
          style={{
            backgroundColor: group?.shade ?? '#152A27',
          }}
        >
          <div className="flex items-center gap-2.5">
            <Gavel className="h-5 w-5" />
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest opacity-85">
                Live Global Auction
              </p>
              <h2 className="font-display text-xl font-bold">{space.name}</h2>
            </div>
          </div>
          <div className="rounded-lg bg-black/25 px-3 py-1 font-mono text-sm font-bold tabular-nums">
            List ${space.price}
          </div>
        </div>

        {/* Countdown bar */}
        <div className="h-1.5 w-full bg-table-950">
          <div
            className="h-full bg-brass-400 transition-all duration-100"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="space-y-4 p-5">
          {/* Current bid status */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-brass-500/25 bg-table-950/75 p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-ivory-200/60">
                Current Highest Bid
              </div>
              <div className="mt-1 font-mono text-3xl font-bold text-brass-300 tabular-nums">
                ${auction.currentBid}
              </div>
            </div>
            <div className="rounded-xl border border-brass-500/25 bg-table-950/75 p-3.5">
              <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-ivory-200/60">
                <span>Time Left</span>
                <Timer className="h-3.5 w-3.5 text-brass-400" />
              </div>
              <div className="mt-1 font-mono text-3xl font-bold text-ivory-50 tabular-nums">
                {remainingSec}s
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-table-700 bg-table-850 px-4 py-2.5 text-sm">
            <span className="text-ivory-200/70">Leading Bidder</span>
            {highestBidder ? (
              <span className="inline-flex items-center gap-2 font-semibold text-ivory-50">
                <TokenIcon token={highestBidder.token} color={highestBidder.color} size={20} />
                {highestBidder.name}
              </span>
            ) : (
              <span className="italic text-ivory-200/50">No bids yet — opens at $1</span>
            )}
          </div>

          {/* Bidding controls */}
          {me && !me.bankrupt && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-ivory-200/70">
                <span>Your Available Cash</span>
                <span className="font-mono font-bold text-emerald-400 tabular-nums">
                  ${me.cash}
                </span>
              </div>

              {isHighest ? (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/50 p-3 text-center text-sm font-semibold text-emerald-300">
                  You hold the highest bid! Waiting for other players...
                </div>
              ) : hasPassed ? (
                <div className="rounded-xl border border-table-700 bg-table-950/70 p-3 text-center text-sm text-ivory-200/60">
                  You have passed on this auction.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-4 gap-2">
                    {[1, 10, 25, 50].map((inc) => {
                      const amt = auction.currentBid + inc;
                      const affordable = me.cash >= amt;
                      return (
                        <button
                          key={inc}
                          type="button"
                          disabled={!canParticipate || !affordable}
                          onClick={() => onBid(amt)}
                          data-testid={`auction-bid-plus-${inc}`}
                          className="rounded-lg bg-brass-500 py-2.5 font-mono text-xs font-bold text-table-950 transition hover:bg-brass-400 disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          +${inc}
                          <span className="block text-[10px] opacity-80">${amt}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={minNext}
                      max={me.cash}
                      value={customBid}
                      onChange={(e) => setCustomBid(e.target.value)}
                      placeholder={`Custom bid (min $${minNext})`}
                      className="flex-1 rounded-lg border border-table-700 bg-table-950 px-3 py-2 font-mono text-sm text-ivory-50 focus:border-brass-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={
                        !canParticipate ||
                        !customBid ||
                        Number(customBid) < minNext ||
                        Number(customBid) > me.cash
                      }
                      onClick={() => {
                        onBid(Math.floor(Number(customBid)));
                        setCustomBid('');
                      }}
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
                    >
                      Bid
                    </button>
                    <button
                      type="button"
                      onClick={onPass}
                      data-testid="auction-pass-btn"
                      className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-4 py-2 text-sm font-semibold text-rose-200 transition hover:bg-rose-900/60"
                    >
                      Pass
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Bid history */}
          {auction.bidHistory.length > 0 && (
            <div className="max-h-24 space-y-1 overflow-y-auto rounded-lg border border-table-700/70 bg-table-950/60 p-2 text-xs">
              {[...auction.bidHistory].reverse().map((b, i) => {
                const bidder = state.players.find((p) => p.id === b.playerId);
                return (
                  <div key={i} className="flex justify-between text-ivory-200/80">
                    <span>{bidder?.name ?? 'Player'}</span>
                    <span className="font-mono font-semibold text-brass-300">${b.amount}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
