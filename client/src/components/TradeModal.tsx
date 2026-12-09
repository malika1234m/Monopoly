import { useState } from 'react';
import { ArrowLeftRight, Check, X } from 'lucide-react';
import {
  BOARD_SPACES,
  colorGroupHasBuildings,
  getMortgageTransferFee,
  getPlayerProperties,
  type GameState,
} from '@monopoly/engine';
import { PROPERTY_THEMES } from '../lib/propertyThemes';
import { TokenIcon } from './BrandAndTokens';

interface TradeModalProps {
  state: GameState;
  myPlayerId: string;
  initialRecipientId?: string;
  onClose: () => void;
  onAction: (action: Record<string, unknown>) => void;
}

export function TradeModal({
  state,
  myPlayerId,
  initialRecipientId,
  onClose,
  onAction,
}: TradeModalProps) {
  const me = state.players.find((p) => p.id === myPlayerId)!;
  const others = state.players.filter((p) => p.id !== myPlayerId && !p.bankrupt);
  const [recipientId, setRecipientId] = useState(
    initialRecipientId && others.some((o) => o.id === initialRecipientId)
      ? initialRecipientId
      : (others[0]?.id ?? ''),
  );
  const [offerCash, setOfferCash] = useState(0);
  const [requestCash, setRequestCash] = useState(0);
  const [offerProps, setOfferProps] = useState<number[]>([]);
  const [requestProps, setRequestProps] = useState<number[]>([]);
  const [offerJail, setOfferJail] = useState(0);
  const [requestJail, setRequestJail] = useState(0);

  const recipient = others.find((o) => o.id === recipientId);
  const myProps = getPlayerProperties(state, me.id);
  const theirProps = recipient ? getPlayerProperties(state, recipient.id) : [];

  const pendingTrades = state.trades.filter(
    (t) => t.status === 'pending' && (t.proposerId === me.id || t.recipientId === me.id),
  );

  const toggleProp = (list: number[], setList: (v: number[]) => void, idx: number) => {
    setList(list.includes(idx) ? list.filter((i) => i !== idx) : [...list, idx]);
  };

  const handlePropose = () => {
    if (!recipient) return;
    onAction({
      type: 'PROPOSE_TRADE',
      recipientId: recipient.id,
      offerCash: Math.max(0, Math.floor(offerCash)),
      offerProperties: offerProps,
      offerJailCards: offerJail,
      requestCash: Math.max(0, Math.floor(requestCash)),
      requestProperties: requestProps,
      requestJailCards: requestJail,
    });
    setOfferCash(0);
    setRequestCash(0);
    setOfferProps([]);
    setRequestProps([]);
    setOfferJail(0);
    setRequestJail(0);
  };

  const hasContent =
    offerCash > 0 ||
    requestCash > 0 ||
    offerProps.length > 0 ||
    requestProps.length > 0 ||
    offerJail > 0 ||
    requestJail > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Property Trade Studio"
      data-testid="trade-modal"
    >
      <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-brass-500/40 bg-table-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-table-700 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <ArrowLeftRight className="h-5 w-5 text-brass-400" />
            <h2 className="font-display text-xl font-bold text-ivory-50">Trade Exchange</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ivory-200/70 hover:bg-table-800 hover:text-ivory-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Active Pending Proposals */}
          {pendingTrades.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-brass-400">
                Active Trade Proposals ({pendingTrades.length})
              </h3>
              <div className="space-y-2">
                {pendingTrades.map((t) => {
                  const propUser = state.players.find((p) => p.id === t.proposerId);
                  const recUser = state.players.find((p) => p.id === t.recipientId);
                  const isIncoming = t.recipientId === me.id;
                  return (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brass-500/30 bg-table-850 p-3 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="font-semibold text-ivory-50">
                          {propUser?.name} offers to {recUser?.name}:
                        </div>
                        <div className="text-ivory-200/80">
                          <span className="text-emerald-400">Offers:</span>{' '}
                          {t.offerCash > 0 ? `$${t.offerCash} ` : ''}
                          {t.offerProperties.map((i) => BOARD_SPACES[i].name).join(', ')}
                          {t.offerJailCards > 0 ? ` + ${t.offerJailCards} Release Pass` : ''}
                        </div>
                        <div className="text-ivory-200/80">
                          <span className="text-amber-300">Requests:</span>{' '}
                          {t.requestCash > 0 ? `$${t.requestCash} ` : ''}
                          {t.requestProperties.map((i) => BOARD_SPACES[i].name).join(', ')}
                          {t.requestJailCards > 0 ? ` + ${t.requestJailCards} Release Pass` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {isIncoming ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onAction({ type: 'ACCEPT_TRADE', tradeId: t.id })}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                            >
                              <Check className="h-3.5 w-3.5" /> Accept
                            </button>
                            <button
                              type="button"
                              onClick={() => onAction({ type: 'REJECT_TRADE', tradeId: t.id })}
                              className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-1.5 font-semibold text-rose-200 hover:bg-rose-900"
                            >
                              Decline
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onAction({ type: 'CANCEL_TRADE', tradeId: t.id })}
                            className="rounded-lg border border-table-600 px-3 py-1.5 font-semibold text-ivory-200 hover:bg-table-800"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Create New Proposal */}
          {others.length > 0 && recipient && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-ivory-200/60">
                  Trade Partner:
                </span>
                {others.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => {
                      setRecipientId(o.id);
                      setRequestProps([]);
                      setRequestCash(0);
                      setRequestJail(0);
                    }}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      recipientId === o.id
                        ? 'border-brass-400 bg-brass-500/20 text-ivory-50'
                        : 'border-table-700 bg-table-950 text-ivory-200/70 hover:bg-table-800'
                    }`}
                  >
                    <TokenIcon token={o.token} color={o.color} size={18} />
                    {o.name}
                    <span className="font-mono text-emerald-400">${o.cash}</span>
                  </button>
                ))}
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {/* Left: You Offer */}
                <div className="space-y-3 rounded-xl border border-table-700 bg-table-950/75 p-4">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold text-emerald-400">You Offer ({me.name})</h4>
                    <span className="font-mono text-xs text-ivory-200/70">Cash: ${me.cash}</span>
                  </div>

                  <div>
                    <label className="text-xs text-ivory-200/70">Cash ($)</label>
                    <input
                      type="number"
                      min={0}
                      max={me.cash}
                      value={offerCash}
                      onChange={(e) => setOfferCash(Math.min(me.cash, Math.max(0, Number(e.target.value) || 0)))}
                      className="mt-1 w-full rounded-lg border border-table-700 bg-table-900 px-3 py-2 font-mono text-sm text-ivory-50"
                    />
                  </div>

                  {me.getOutOfDetentionCards.length > 0 && (
                    <label className="flex items-center justify-between rounded-lg border border-table-700 bg-table-900 px-3 py-2 text-xs">
                      <span>Get Out of Detention Pass ({me.getOutOfDetentionCards.length})</span>
                      <input
                        type="checkbox"
                        checked={offerJail > 0}
                        onChange={(e) => setOfferJail(e.target.checked ? 1 : 0)}
                      />
                    </label>
                  )}

                  <div className="space-y-1.5">
                    <div className="text-xs text-ivory-200/70">Your Properties</div>
                    {myProps.length === 0 && (
                      <p className="text-xs italic text-ivory-200/40">No properties owned yet.</p>
                    )}
                    <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                      {myProps.map((p) => {
                        const sp = BOARD_SPACES[p.spaceIndex];
                        const hasBldg = sp.colorGroup ? colorGroupHasBuildings(state, sp.colorGroup) : false;
                        const checked = offerProps.includes(p.spaceIndex);
                        return (
                          <button
                            key={p.spaceIndex}
                            type="button"
                            disabled={hasBldg}
                            onClick={() => toggleProp(offerProps, setOfferProps, p.spaceIndex)}
                            className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                              checked
                                ? 'border-emerald-400 bg-emerald-950/60 text-ivory-50'
                                : 'border-table-700 bg-table-900 text-ivory-200/85 hover:bg-table-800'
                            } disabled:cursor-not-allowed disabled:opacity-40`}
                          >
                            <span className="flex items-center gap-2">
                              <span
                                className="h-3 w-3 rounded-sm"
                                style={{
                                  backgroundColor: sp.colorGroup
                                    ? PROPERTY_THEMES[sp.colorGroup].accent
                                    : '#94A3B8',
                                }}
                              />
                              <span>{sp.name}</span>
                            </span>
                            <span className="font-mono text-[10px] text-ivory-200/60">
                              {hasBldg
                                ? 'Sell bldgs'
                                : p.mortgaged
                                  ? `MTG (+$${getMortgageTransferFee(state, p.spaceIndex)} fee)`
                                  : `$${sp.price}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Right: You Request */}
                <div className="space-y-3 rounded-xl border border-table-700 bg-table-950/75 p-4">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold text-brass-400">You Request ({recipient.name})</h4>
                    <span className="font-mono text-xs text-ivory-200/70">Cash: ${recipient.cash}</span>
                  </div>

                  <div>
                    <label className="text-xs text-ivory-200/70">Cash ($)</label>
                    <input
                      type="number"
                      min={0}
                      max={recipient.cash}
                      value={requestCash}
                      onChange={(e) =>
                        setRequestCash(Math.min(recipient.cash, Math.max(0, Number(e.target.value) || 0)))
                      }
                      className="mt-1 w-full rounded-lg border border-table-700 bg-table-900 px-3 py-2 font-mono text-sm text-ivory-50"
                    />
                  </div>

                  {recipient.getOutOfDetentionCards.length > 0 && (
                    <label className="flex items-center justify-between rounded-lg border border-table-700 bg-table-900 px-3 py-2 text-xs">
                      <span>Get Out of Detention Pass ({recipient.getOutOfDetentionCards.length})</span>
                      <input
                        type="checkbox"
                        checked={requestJail > 0}
                        onChange={(e) => setRequestJail(e.target.checked ? 1 : 0)}
                      />
                    </label>
                  )}

                  <div className="space-y-1.5">
                    <div className="text-xs text-ivory-200/70">{recipient.name}&apos;s Properties</div>
                    {theirProps.length === 0 && (
                      <p className="text-xs italic text-ivory-200/40">No properties owned yet.</p>
                    )}
                    <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                      {theirProps.map((p) => {
                        const sp = BOARD_SPACES[p.spaceIndex];
                        const hasBldg = sp.colorGroup ? colorGroupHasBuildings(state, sp.colorGroup) : false;
                        const checked = requestProps.includes(p.spaceIndex);
                        return (
                          <button
                            key={p.spaceIndex}
                            type="button"
                            disabled={hasBldg}
                            onClick={() => toggleProp(requestProps, setRequestProps, p.spaceIndex)}
                            className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                              checked
                                ? 'border-brass-400 bg-brass-500/20 text-ivory-50'
                                : 'border-table-700 bg-table-900 text-ivory-200/85 hover:bg-table-800'
                            } disabled:cursor-not-allowed disabled:opacity-40`}
                          >
                            <span className="flex items-center gap-2">
                              <span
                                className="h-3 w-3 rounded-sm"
                                style={{
                                  backgroundColor: sp.colorGroup
                                    ? PROPERTY_THEMES[sp.colorGroup].accent
                                    : '#94A3B8',
                                }}
                              />
                              <span>{sp.name}</span>
                            </span>
                            <span className="font-mono text-[10px] text-ivory-200/60">
                              {hasBldg
                                ? 'Sell bldgs'
                                : p.mortgaged
                                  ? `MTG (+$${getMortgageTransferFee(state, p.spaceIndex)} fee)`
                                  : `$${sp.price}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-table-700 bg-table-950/70 px-5 py-3.5">
          <p className="text-xs text-ivory-200/60">
            Buildings cannot be traded directly; sell buildings in a color group first.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-table-700 px-4 py-2 text-sm font-medium text-ivory-200 hover:bg-table-800"
            >
              Close
            </button>
            <button
              type="button"
              disabled={!hasContent || !recipient}
              onClick={handlePropose}
              data-testid="submit-trade-btn"
              className="rounded-lg bg-brass-500 px-5 py-2 text-sm font-bold text-table-950 transition hover:bg-brass-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Send Proposal
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
