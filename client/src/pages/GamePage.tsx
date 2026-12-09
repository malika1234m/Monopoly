import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeftRight,
  Ban,
  Bot,
  CheckCircle2,
  Crown,
  Dices,
  Flag,
  Gavel,
  HandCoins,
  KeyRound,
  Lock,
  MessageSquare,
  ScrollText,
  Send,
  ShieldAlert,
  Sparkles,
  Trophy,
  Users,
  Wifi,
  WifiOff,
  Building2,
} from 'lucide-react';
import {
  BOARD_SPACES,
  calculateMaxLiquidatableCash,
  calculateNetWorth,
  getPlayerProperties,
  type GameEvent,
  type GameState,
} from '@monopoly/engine';
import { PROPERTY_THEMES } from '../lib/propertyThemes';
import { useApp } from '../context/AppContext';
import { fetchMatchSnapshot, type ChatMsg } from '../lib/api';
import { sounds } from '../audio/sounds';
import { GameBoard } from '../board/GameBoard';
import { DeedInspector } from '../components/DeedInspector';
import { AuctionModal } from '../components/AuctionModal';
import { TradeModal } from '../components/TradeModal';
import { TokenIcon } from '../components/BrandAndTokens';

const REACTIONS: Array<{ id: string; label: string }> = [
  { id: 'applause', label: 'Bravo' },
  { id: 'deal', label: 'Deal!' },
  { id: 'dice', label: 'Lucky' },
  { id: 'crown', label: 'Boss' },
  { id: 'sweat', label: 'Close!' },
  { id: 'gg', label: 'GG' },
];

export function GamePage() {
  const { matchId } = useParams<{ matchId: string }>();
  const navigate = useNavigate();
  const {
    user,
    token,
    loadingAuth,
    socket,
    boardTheme,
    blockedUserIds,
    blockUser,
    reportUser,
    pushToast,
    refreshUser,
    setActiveMatchId,
  } = useApp();

  const [state, setState] = useState<GameState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSpace, setSelectedSpace] = useState<number | null>(null);
  const [rollAnimation, setRollAnimation] = useState<{ matchId: string; eventId: string } | null>(null);
  const [pendingRollMatchId, setPendingRollMatchId] = useState<string | null>(null);
  const rollRequestRef = useRef<{ matchId: string } | null>(null);
  const [tradeOpen, setTradeOpen] = useState(false);
  const [tradePartnerId, setTradePartnerId] = useState<string | undefined>(undefined);
  const [rightTab, setRightTab] = useState<'deed' | 'portfolio' | 'log' | 'chat'>('log');
  const [mobileTab, setMobileTab] = useState<'board' | 'players' | 'portfolio' | 'chat'>('board');
  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [floatingReactions, setFloatingReactions] = useState<
    Array<{ id: string; username: string; reaction: string }>
  >([]);
  const [now, setNow] = useState(Date.now());
  const [reportTarget, setReportTarget] = useState<{ userId: string; name: string } | null>(null);
  const [reportReason, setReportReason] = useState<'harassment' | 'cheating' | 'stalling' | 'other'>('harassment');
  const [reportDetails, setReportDetails] = useState('');

  const lastVersionRef = useRef<number>(0);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  // Load initial snapshot via REST + join real-time Socket room
  useEffect(() => {
    if (!matchId || !token) return;
    let active = true;
    lastVersionRef.current = 0;
    setError(null);
    setLoading(true);
    setChatMessages([]);
    fetchMatchSnapshot(matchId, token)
      .then((res) => {
        if (!active || res.state.version < lastVersionRef.current) return;
        setState(res.state);
        lastVersionRef.current = res.state.version;
        setLoading(false);
      })
      .catch((err) => {
        if (!active || lastVersionRef.current > 0) return;
        setError(err instanceof Error ? err.message : 'Match not found.');
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [matchId, token]);

  useEffect(() => {
    if (!socket || !matchId) return;
    let active = true;

    const joinRoom = () => {
      socket.emit('match:join', { matchId }, (res: { ok: boolean; state?: GameState; error?: string }) => {
        if (!active) return;
        if (res?.ok && res.state && res.state.version >= lastVersionRef.current) {
          setState(res.state);
          lastVersionRef.current = res.state.version;
          setError(null);
          setLoading(false);
        } else if (res?.error && lastVersionRef.current === 0) {
          setError(res.error);
          setLoading(false);
        }
      });
    };

    const onState = (payload: { state: GameState; newEvents: GameEvent[] }) => {
      if (payload.state.matchId !== matchId) return;
      if (payload.state.version <= lastVersionRef.current) return;
      lastVersionRef.current = payload.state.version;
      setState(payload.state);
      setError(null);
      setLoading(false);

      for (const ev of payload.newEvents || []) {
        if (ev.type === 'DICE_ROLLED') {
          sounds.diceRoll();
          if (!ev.meta?.special) {
            setRollAnimation({ matchId, eventId: ev.id });
          }
        } else if (ev.type === 'PROPERTY_BOUGHT' || ev.type === 'BUILDING_BUILT') {
          sounds.purchase();
        } else if (ev.type === 'RENT_PAID' || ev.type === 'START_SALARY') {
          sounds.cashChime();
        } else if (ev.type === 'AUCTION_BID') {
          sounds.auctionBid();
        } else if (ev.type === 'AUCTION_WON' || ev.type === 'AUCTION_STARTED') {
          sounds.gavel();
        } else if (ev.type === 'SENT_TO_DETENTION' || ev.type === 'PLAYER_BANKRUPT') {
          sounds.alert();
        } else if (ev.type === 'GAME_OVER') {
          sounds.victory();
          setActiveMatchId(null);
          void refreshUser();
        }
      }
    };

    const onChatHistory = (payload: { channel: string; messages: ChatMsg[] }) => {
      if (payload.channel === `match:${matchId}`) {
        setChatMessages(payload.messages);
      }
    };

    const onChatMessage = (msg: ChatMsg) => {
      if (msg.channel === `match:${matchId}`) {
        setChatMessages((prev) => [...prev.slice(-79), msg]);
      }
    };

    const onReaction = (payload: { userId: string; username: string; reaction: string; at: number }) => {
      const id = `${payload.userId}-${payload.at}`;
      setFloatingReactions((prev) => [...prev.slice(-4), { id, username: payload.username, reaction: payload.reaction }]);
      setTimeout(() => {
        setFloatingReactions((prev) => prev.filter((r) => r.id !== id));
      }, 2800);
    };

    socket.on('match:state', onState);
    socket.on('chat:history', onChatHistory);
    socket.on('chat:message', onChatMessage);
    socket.on('match:reaction', onReaction);
    joinRoom();

    return () => {
      active = false;
      socket.off('match:state', onState);
      socket.off('chat:history', onChatHistory);
      socket.off('chat:message', onChatMessage);
      socket.off('match:reaction', onReaction);
    };
  }, [socket, matchId, refreshUser, setActiveMatchId]);

  const myPlayer = useMemo(
    () => (state && user ? state.players.find((p) => p.userId === user.id && !p.isAI) : undefined),
    [state, user],
  );

  const sendAction = useCallback(
    (action: Record<string, unknown>, onSettled?: () => void) => {
      if (!socket || !matchId) {
        onSettled?.();
        pushToast('Connecting to game server...', 'warning');
        return;
      }
      const actionId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const payload = { matchId, action, actionId };
      const reportFailure = (res: { ok: boolean; error?: string }) => {
        if (!res?.ok && res?.error) pushToast(res.error, 'error');
      };

      if (onSettled) {
        socket.timeout(5000).emit('match:action', payload, (err: Error | null, res: { ok: boolean; error?: string }) => {
          onSettled();
          if (err) pushToast('The server did not confirm your roll.', 'warning');
          else reportFailure(res);
        });
      } else {
        socket.emit('match:action', payload, reportFailure);
      }
    },
    [socket, matchId, pushToast],
  );

  const sendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!socket || !matchId || !chatInput.trim()) return;
    socket.emit(
      'chat:send',
      { channel: `match:${matchId}`, body: chatInput.trim() },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) pushToast(res?.error || 'Could not send message.', 'error');
        else setChatInput('');
      },
    );
  };

  const sendReaction = (reaction: string) => {
    if (!socket || !matchId) return;
    socket.emit('match:reaction', { matchId, reaction });
  };

  if (loadingAuth || (token && loading)) {
    return (
      <div className="flex min-h-[70dvh] items-center justify-center">
        <div className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-brass-400 border-t-transparent" />
          <p className="mt-3 text-sm text-ivory-200/75">Synchronizing authoritative game table...</p>
        </div>
      </div>
    );
  }

  if (!token || error || !state) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-400" />
        <h2 className="mt-3 font-display text-2xl font-bold text-ivory-50">Match Unavailable</h2>
        <p className="mt-2 text-sm text-ivory-200/70">
          {token ? error || 'Match could not be loaded.' : 'Sign in with the account that joined this match.'}
        </p>
        <Link
          to="/lobby"
          className="mt-6 inline-block rounded-xl bg-brass-500 px-6 py-2.5 text-sm font-bold text-table-950"
        >
          Return to Lobby
        </Link>
      </div>
    );
  }

  const currentPlayer = state.players[state.currentPlayerIndex];
  const isMyTurn = Boolean(myPlayer && !myPlayer.bankrupt && currentPlayer?.id === myPlayer.id);
  const canRoll = isMyTurn && state.phase === 'AWAITING_ROLL';
  const rollPending = pendingRollMatchId === matchId;
  const rollDice = () => {
    if (!canRoll || !matchId || rollRequestRef.current?.matchId === matchId) return;
    if (!socket?.connected) {
      pushToast('Connecting to game server...', 'warning');
      return;
    }
    const request = { matchId };
    rollRequestRef.current = request;
    setPendingRollMatchId(matchId);
    sendAction({ type: 'ROLL_DICE' }, () => {
      if (rollRequestRef.current !== request) return;
      rollRequestRef.current = null;
      setPendingRollMatchId(null);
    });
  };
  const isMyDebt = Boolean(
    myPlayer && state.phase === 'DEBT_RESOLUTION' && state.pendingDebt?.debtorId === myPlayer.id,
  );
  const pendingBuySpace =
    state.phase === 'AWAITING_BUY_DECISION' && state.pendingBuySpaceIndex !== null
      ? BOARD_SPACES[state.pendingBuySpaceIndex]
      : null;
  const incomingTradeCount = myPlayer
    ? state.trades.filter((t) => t.status === 'pending' && t.recipientId === myPlayer.id).length
    : 0;
  const turnSecondsLeft = state.turnDeadlineAt
    ? Math.max(0, Math.ceil((state.turnDeadlineAt - now) / 1000))
    : null;
  const myProperties = myPlayer ? getPlayerProperties(state, myPlayer.id) : [];
  const visibleChat = chatMessages.filter((m) => !blockedUserIds.includes(m.userId));

  const renderPlayersList = () => (
    <div className="space-y-2.5" data-testid="players-roster">
      {state.players.map((p, idx) => {
        const isCurrent = idx === state.currentPlayerIndex && state.phase !== 'GAME_OVER';
        const props = getPlayerProperties(state, p.id);
        const netWorth = calculateNetWorth(state, p.id);
        const isSelf = myPlayer?.id === p.id;
        return (
          <div
            key={p.id}
            className={`rounded-xl border p-3 transition ${
              p.bankrupt
                ? 'border-table-800 bg-table-950/50 opacity-50'
                : isCurrent
                  ? 'border-violet-400/75 bg-[#211832] shadow-md'
                  : 'border-[#39304f] bg-[#181527]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <TokenIcon token={p.token} color={p.color} size={28} className="shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-bold text-ivory-50">{p.name}</span>
                    {isSelf && (
                      <span className="rounded bg-brass-500/20 px-1.5 py-0.5 text-[10px] font-bold text-brass-300">
                        YOU
                      </span>
                    )}
                    {p.isAI && (
                      <Bot className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-label="AI Player" />
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-ivory-200/60">
                    <span className="truncate">{BOARD_SPACES[p.position].shortName}</span>
                    {p.inDetention && (
                      <span className="inline-flex items-center gap-0.5 text-amber-400">
                        <Lock className="h-3 w-3" /> Detention
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="text-right font-mono tabular-nums">
                <div className="text-sm font-bold text-emerald-400">
                  {p.bankrupt ? 'BANKRUPT' : `$${p.cash}`}
                </div>
                {!p.bankrupt && (
                  <div className="text-[10px] text-ivory-200/50">NW ${netWorth}</div>
                )}
              </div>
            </div>

            {/* Connection status + Owned property dots + quick trade/report */}
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {props.slice(0, 12).map((pr) => {
                  const sp = BOARD_SPACES[pr.spaceIndex];
                  const col = sp.colorGroup ? PROPERTY_THEMES[sp.colorGroup].accent : '#94A3B8';
                  return (
                    <button
                      key={pr.spaceIndex}
                      type="button"
                      onClick={() => {
                        setSelectedSpace(pr.spaceIndex);
                        setRightTab('deed');
                      }}
                      title={`${sp.name}${pr.mortgaged ? ' (Mortgaged)' : ''}`}
                      className={`h-2.5 w-2.5 rounded-sm transition hover:scale-125 ${
                        pr.mortgaged ? 'opacity-40 ring-1 ring-rose-400' : ''
                      }`}
                      style={{ backgroundColor: col }}
                    />
                  );
                })}
                {props.length === 0 && (
                  <span className="text-[10px] text-ivory-200/40">0 deeds</span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {!p.isAI && !p.bankrupt && (
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] ${
                      p.isConnected
                        ? 'text-emerald-400'
                        : p.aiTakeover
                          ? 'text-sky-300'
                          : 'text-amber-400'
                    }`}
                    title={
                      p.isConnected
                        ? 'Connected'
                        : p.aiTakeover
                          ? 'AI Takeover Active'
                          : 'Reconnecting...'
                    }
                  >
                    {p.isConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                    {!p.isConnected && (p.aiTakeover ? 'AI Sub' : 'Reconn...')}
                  </span>
                )}

                {myPlayer && !isSelf && !p.bankrupt && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setTradePartnerId(p.id);
                        setTradeOpen(true);
                      }}
                      className="rounded bg-table-800 px-1.5 py-0.5 text-[10px] font-semibold text-brass-300 hover:bg-table-700"
                    >
                      Trade
                    </button>
                    {!p.isAI && (
                      <button
                        type="button"
                        onClick={() => setReportTarget({ userId: p.userId, name: p.name })}
                        className="rounded p-1 text-ivory-200/40 hover:bg-table-800 hover:text-rose-300"
                        title="Mute / Report player"
                        aria-label={`Moderate ${p.name}`}
                      >
                        <Flag className="h-3 w-3" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderPortfolio = () => (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs text-ivory-200/70">
        <span>Your Deeds ({myProperties.length})</span>
        {myPlayer && myPlayer.getOutOfDetentionCards.length > 0 && (
          <span className="inline-flex items-center gap-1 rounded bg-emerald-950 px-2 py-0.5 text-emerald-300">
            <KeyRound className="h-3 w-3" /> {myPlayer.getOutOfDetentionCards.length} Release Pass
          </span>
        )}
      </div>
      {myProperties.length === 0 ? (
        <p className="rounded-xl border border-dashed border-table-700 p-4 text-center text-xs text-ivory-200/50">
          Purchase or win properties in auctions to build your portfolio here.
        </p>
      ) : (
        <div className="space-y-1.5">
          {myProperties.map((pr) => {
            const sp = BOARD_SPACES[pr.spaceIndex];
            const grp = sp.colorGroup ? PROPERTY_THEMES[sp.colorGroup] : null;
            return (
              <button
                key={pr.spaceIndex}
                type="button"
                onClick={() => {
                  setSelectedSpace(pr.spaceIndex);
                  setRightTab('deed');
                }}
                className="flex w-full items-center justify-between rounded-xl border border-table-700 bg-table-950/75 px-3 py-2 text-left text-xs transition hover:border-brass-400/50"
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-3.5 w-3.5 rounded-sm"
                    style={{ backgroundColor: grp ? grp.accent : '#94A3B8' }}
                  />
                  <div>
                    <div className="font-semibold text-ivory-50">{sp.name}</div>
                    <div className="text-[10px] text-ivory-200/60">
                      {pr.mortgaged
                        ? 'Mortgaged'
                        : pr.houses === 5
                          ? 'Hotel'
                          : pr.houses > 0
                            ? `${pr.houses} House${pr.houses > 1 ? 's' : ''}`
                            : 'Unimproved'}
                    </div>
                  </div>
                </div>
                <span className="font-mono text-brass-300">${sp.price}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="relative flex min-h-[calc(100dvh-64px)] flex-col bg-[#100e1b]">
      {/* Floating Reaction Bursts */}
      <div className="pointer-events-none fixed left-1/2 top-20 z-40 flex -translate-x-1/2 gap-2">
        <AnimatePresence>
          {floatingReactions.map((r) => (
            <motion.div
              key={r.id}
              initial={{ opacity: 0, y: 12, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -16 }}
              className="rounded-full border border-brass-400/50 bg-table-900/95 px-3.5 py-1.5 text-xs font-bold text-brass-300 shadow-lg"
            >
              {r.username}: {REACTIONS.find((x) => x.id === r.reaction)?.label ?? r.reaction}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Debt Resolution Emergency Banner */}
      {isMyDebt && state.pendingDebt && myPlayer && (
        <div
          data-testid="debt-resolution-banner"
          className="border-b border-rose-500/50 bg-rose-950/90 px-4 py-3 text-xs text-rose-100"
        >
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-5 w-5 text-rose-400" />
              <div>
                <p className="font-bold">
                  Debt Due: ${state.pendingDebt.amount} ({state.pendingDebt.reason})
                </p>
                <p className="text-rose-200/80">
                  Cash: ${myPlayer.cash} • Max raisable via liquidation: $
                  {calculateMaxLiquidatableCash(state, myPlayer.id)}. Mortgage deeds, sell buildings,
                  or propose trades to survive.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={myPlayer.cash < state.pendingDebt.amount}
                onClick={() => sendAction({ type: 'PAY_DEBT' })}
                className="rounded-lg bg-emerald-600 px-4 py-2 font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
              >
                Pay ${state.pendingDebt.amount}
              </button>
              <button
                type="button"
                onClick={() => sendAction({ type: 'DECLARE_BANKRUPTCY' })}
                className="rounded-lg border border-rose-400/60 bg-rose-900 px-3.5 py-2 font-bold text-rose-100 hover:bg-rose-800"
              >
                Declare Bankruptcy
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Compact Header Strip */}
      <div className="flex items-center justify-between border-b border-table-800 bg-table-900 px-3 py-2 text-xs lg:hidden">
        <div className="flex items-center gap-2">
          <TokenIcon token={currentPlayer.token} color={currentPlayer.color} size={20} />
          <span className="font-semibold text-ivory-50">
            {isMyTurn ? 'Your Turn' : `${currentPlayer.name}'s Turn`}
          </span>
        </div>
        {myPlayer && (
          <span className="font-mono font-bold text-emerald-400 tabular-nums">
            ${myPlayer.cash}
          </span>
        )}
      </div>

      {/* MAIN WORKSPACE GRID (DESKTOP 3-COLUMN / MOBILE TABBED) */}
      <div className="mx-auto grid w-full max-w-[1600px] flex-1 items-start gap-3 p-2 sm:gap-4 sm:p-4 lg:grid-cols-[minmax(175px,1fr)_minmax(0,3.1fr)_minmax(215px,1.15fr)]">
        {/* LEFT RAIL: Players (Desktop always visible; Mobile when 'players' tab active) */}
        <aside
          className={`min-w-0 space-y-3 lg:block ${
            mobileTab === 'players' ? 'block' : 'hidden'
          }`}
        >
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-brass-400">
              <Users className="h-4 w-4" />
              Players ({state.players.filter((p) => !p.bankrupt).length}/{state.players.length})
            </h2>
            {turnSecondsLeft !== null && state.phase !== 'GAME_OVER' && (
              <span className="rounded bg-table-900 px-2 py-0.5 font-mono text-xs text-ivory-200/80 tabular-nums">
                {turnSecondsLeft}s
              </span>
            )}
          </div>
          {renderPlayersList()}
        </aside>

        {/* CENTER STAGE: Interactive 40-Space Board */}
        <main
          className={`min-w-0 flex-col items-center justify-center self-center lg:flex lg:self-start ${
            mobileTab === 'board' ? 'flex' : 'hidden'
          }`}
        >
          <GameBoard
            state={state}
            selectedSpaceIndex={selectedSpace}
            onSelectSpace={(idx) => {
              setSelectedSpace(idx);
              setRightTab('deed');
            }}
            rollAnimationId={rollAnimation?.matchId === matchId ? rollAnimation?.eventId : undefined}
            rollPending={rollPending}
            canRoll={canRoll}
            onRoll={rollDice}
            boardTheme={boardTheme}
            myPlayerId={myPlayer?.id}
            onBuyProperty={() => sendAction({ type: 'BUY_PROPERTY' })}
            onDeclineProperty={() => sendAction({ type: 'DECLINE_PROPERTY' })}
          />
        </main>

        {/* RIGHT RAIL: Turn Info + Deed Inspector / Portfolio / History / Chat */}
        <aside
          className={`min-w-0 flex-col gap-3 lg:flex lg:max-h-[max(420px,calc(100dvh-145px))] ${
            mobileTab === 'portfolio' || mobileTab === 'chat' ? 'flex' : 'hidden'
          }`}
        >
          {/* Current Turn Status Card */}
          <div className="rounded-xl border border-violet-400/35 bg-[#211832] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-brass-400">
                Active Turn
              </span>
              <span className="rounded-full bg-table-800 px-2 py-0.5 font-mono text-[10px] uppercase text-ivory-200/80">
                {state.phase.replace(/_/g, ' ')}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-2.5">
              <TokenIcon token={currentPlayer.token} color={currentPlayer.color} size={26} />
              <div>
                <div className="text-sm font-bold text-ivory-50">{currentPlayer.name}</div>
                <div className="text-xs text-ivory-200/65">
                  At {BOARD_SPACES[currentPlayer.position].name}
                </div>
              </div>
            </div>
          </div>

          {/* Right Panel Tabs */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#39304f] bg-[#181527]">
            <div className="grid grid-cols-4 border-b border-table-700 bg-table-950/60 p-1 text-[11px] font-semibold">
              {(
                [
                  ['deed', 'Deed'],
                  ['portfolio', 'Owned'],
                  ['log', 'History'],
                  ['chat', 'Chat'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setRightTab(id)}
                  className={`rounded-lg py-1.5 transition ${
                    rightTab === id
                      ? 'bg-brass-500 text-table-950'
                      : 'text-ivory-200/70 hover:text-ivory-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {rightTab === 'deed' && (
                selectedSpace !== null ? (
                  <DeedInspector
                    state={state}
                    spaceIndex={selectedSpace}
                    myPlayerId={myPlayer?.id}
                    onAction={sendAction}
                  />
                ) : (
                  <p className="py-8 text-center text-xs text-ivory-200/55">
                    Click any space on the board to inspect its Title Deed, rent table, or build
                    houses & hotels.
                  </p>
                )
              )}

              {rightTab === 'portfolio' && renderPortfolio()}

              {rightTab === 'log' && (
                <div className="space-y-1.5 text-xs" data-testid="event-log">
                  {[...state.events].reverse().slice(0, 40).map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-table-800 bg-table-950/60 px-2.5 py-1.5 text-ivory-200/85"
                    >
                      {ev.message}
                    </div>
                  ))}
                </div>
              )}

              {rightTab === 'chat' && (
                <div className="flex h-full min-h-[260px] flex-col">
                  <div className="flex-1 space-y-1.5 overflow-y-auto text-xs">
                    {visibleChat.length === 0 ? (
                      <p className="py-6 text-center text-ivory-200/45">
                        Negotiate deals and chat with the table.
                      </p>
                    ) : (
                      visibleChat.map((m) => (
                        <div key={m.id} className="rounded-lg bg-table-950/65 px-2.5 py-1.5">
                          <span className="font-semibold text-brass-300">{m.username}: </span>
                          <span className="text-ivory-100">{m.body}</span>
                        </div>
                      ))
                    )}
                  </div>
                  <form onSubmit={sendChat} className="mt-2 flex gap-1.5 pt-2 border-t border-table-800">
                    <input
                      type="text"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Message table..."
                      maxLength={240}
                      className="flex-1 rounded-lg border border-table-700 bg-table-950 px-2.5 py-2 text-xs text-ivory-50 focus:border-brass-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-brass-500 px-3 py-2 text-table-950 hover:bg-brass-400"
                      aria-label="Send table chat"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* BOTTOM COMMAND BAR */}
      <div className="sticky bottom-0 z-30 border-t border-violet-400/25 bg-[#161224]/95 px-3 py-2.5 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1520px] flex-wrap items-center justify-between gap-2.5">
          {/* Primary Gameplay Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Roll Dice / Detention Controls */}
            {canRoll && (
              <>
                <button
                  type="button"
                  onClick={rollDice}
                  disabled={rollPending}
                  data-testid="roll-dice-btn"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#d3bcff] px-5 py-2.5 text-sm font-bold text-[#1d1231] shadow-lg transition hover:bg-[#e4d3ff] active:scale-[0.98] disabled:opacity-60"
                >
                  <Dices className="h-4 w-4" />
                  {myPlayer?.inDetention ? 'Roll for Doubles' : 'Roll Dice'}
                </button>
                {myPlayer?.inDetention && (
                  <>
                    <button
                      type="button"
                      disabled={myPlayer.cash < state.ruleset.detentionBail}
                      onClick={() => sendAction({ type: 'PAY_DETENTION_BAIL' })}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-950/60 px-4 py-2 text-xs font-bold text-amber-200 hover:bg-amber-900/60 disabled:opacity-40"
                    >
                      <HandCoins className="h-4 w-4" /> Pay ${state.ruleset.detentionBail} Bail
                    </button>
                    {myPlayer.getOutOfDetentionCards.length > 0 && (
                      <button
                        type="button"
                        onClick={() => sendAction({ type: 'USE_DETENTION_CARD' })}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                      >
                        <KeyRound className="h-4 w-4" /> Use Release Pass
                      </button>
                    )}
                  </>
                )}
              </>
            )}

            {/* Buy / Auction Decision */}
            {isMyTurn && state.phase === 'AWAITING_BUY_DECISION' && pendingBuySpace && (
              <>
                <button
                  type="button"
                  disabled={(myPlayer?.cash ?? 0) < (pendingBuySpace.price ?? 0)}
                  onClick={() => sendAction({ type: 'BUY_PROPERTY' })}
                  data-testid="buy-property-btn"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-500 disabled:opacity-40"
                >
                  <Building2 className="h-4 w-4" />
                  Buy {pendingBuySpace.shortName} (${pendingBuySpace.price})
                </button>
                <button
                  type="button"
                  onClick={() => sendAction({ type: 'DECLINE_PROPERTY' })}
                  data-testid="decline-property-btn"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-brass-400/50 bg-table-800 px-4 py-2.5 text-sm font-semibold text-ivory-100 hover:bg-table-700"
                >
                  <Gavel className="h-4 w-4 text-brass-400" />
                  Auction
                </button>
              </>
            )}

            {/* End Turn */}
            {isMyTurn && state.phase === 'AWAITING_END_TURN' && (
              <button
                type="button"
                onClick={() => sendAction({ type: 'END_TURN' })}
                data-testid="end-turn-btn"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-brass-500 px-5 py-2.5 text-sm font-bold text-table-950 transition hover:bg-brass-400"
              >
                <CheckCircle2 className="h-4 w-4" />
                End Turn
              </button>
            )}

            {/* Trade button (always accessible for non-bankrupt players) */}
            {myPlayer && !myPlayer.bankrupt && state.phase !== 'GAME_OVER' && (
              <button
                type="button"
                onClick={() => {
                  setTradePartnerId(undefined);
                  setTradeOpen(true);
                }}
                data-testid="open-trade-btn"
                className="relative inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-table-600 bg-table-800 px-4 py-2 text-xs font-semibold text-ivory-100 hover:bg-table-700"
              >
                <ArrowLeftRight className="h-4 w-4 text-brass-400" />
                Trade
                {incomingTradeCount > 0 && (
                  <span className="ml-0.5 rounded-full bg-emerald-500 px-1.5 py-0.5 font-mono text-[10px] font-bold text-table-950">
                    {incomingTradeCount}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Quick Table Reactions (desktop) */}
          <div className="hidden items-center gap-1.5 md:flex">
            <Sparkles className="mr-1 h-3.5 w-3.5 text-brass-400/70" />
            {REACTIONS.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => sendReaction(r.id)}
                className="rounded-lg border border-table-700 bg-table-950/80 px-2.5 py-1.5 text-[11px] font-semibold text-ivory-200/80 transition hover:border-brass-500/40 hover:text-brass-300"
              >
                {r.label}
              </button>
            ))}
          </div>

          {/* Mobile View Switcher Tabs */}
          <div className="grid w-full grid-cols-4 gap-1 border-t border-table-800 pt-2 lg:hidden">
            {(
              [
                ['board', 'Board', <Dices className="h-4 w-4" />],
                ['players', 'Players', <Users className="h-4 w-4" />],
                ['portfolio', 'Deeds', <ScrollText className="h-4 w-4" />],
                ['chat', 'Chat', <MessageSquare className="h-4 w-4" />],
              ] as const
            ).map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setMobileTab(id);
                  if (id === 'portfolio') setRightTab('portfolio');
                  if (id === 'chat') setRightTab('chat');
                }}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-semibold ${
                  mobileTab === id
                    ? 'bg-brass-500/20 text-brass-300'
                    : 'text-ivory-200/60'
                }`}
              >
                {icon}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Mobile Deed Inspector Bottom Sheet when tapping a space on mobile */}
      {selectedSpace !== null && mobileTab === 'board' && (
        <div className="fixed inset-x-0 bottom-28 z-40 mx-auto max-w-md px-3 lg:hidden">
          <DeedInspector
            state={state}
            spaceIndex={selectedSpace}
            myPlayerId={myPlayer?.id}
            onClose={() => setSelectedSpace(null)}
            onAction={sendAction}
          />
        </div>
      )}

      {/* LIVE AUCTION MODAL */}
      {state.phase === 'AUCTION' && state.auction && (
        <AuctionModal
          state={state}
          myPlayerId={myPlayer?.id}
          onBid={(amount) => sendAction({ type: 'PLACE_BID', amount })}
          onPass={() => sendAction({ type: 'PASS_AUCTION' })}
        />
      )}

      {/* TRADE STUDIO MODAL */}
      {tradeOpen && myPlayer && (
        <TradeModal
          state={state}
          myPlayerId={myPlayer.id}
          initialRecipientId={tradePartnerId}
          onClose={() => setTradeOpen(false)}
          onAction={sendAction}
        />
      )}

      {/* MODERATION (BLOCK / REPORT) MODAL */}
      {reportTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm space-y-4 rounded-2xl border border-table-700 bg-table-900 p-5 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-ivory-50">
              Player Safety — {reportTarget.name}
            </h3>
            <button
              type="button"
              onClick={async () => {
                await blockUser(reportTarget.userId);
                setReportTarget(null);
              }}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-950/50 py-2.5 text-xs font-bold text-amber-200 hover:bg-amber-900/50"
            >
              <Ban className="h-4 w-4" /> Mute & Block Player
            </button>
            <div className="space-y-2 border-t border-table-800 pt-3">
              <label className="block text-xs text-ivory-200/75">Report Reason</label>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
                className="w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2 text-xs text-ivory-50"
              >
                <option value="harassment">Harassment / Abusive Chat</option>
                <option value="cheating">Suspected Collusion / Cheating</option>
                <option value="stalling">Intentional Stalling</option>
                <option value="other">Other</option>
              </select>
              <textarea
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                rows={2}
                placeholder="Optional details..."
                className="w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2 text-xs text-ivory-50"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReportTarget(null)}
                  className="rounded-lg border border-table-700 px-3 py-1.5 text-xs text-ivory-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await reportUser({
                      reportedUserId: reportTarget.userId,
                      matchId: state.matchId,
                      reason: reportReason,
                      details: reportDetails,
                    });
                    setReportDetails('');
                    setReportTarget(null);
                  }}
                  className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white"
                >
                  Submit Report
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* GAME OVER VICTORY MODAL */}
      {state.phase === 'GAME_OVER' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          data-testid="game-over-modal"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-2xl overflow-hidden rounded-2xl border border-brass-400/60 bg-table-900 shadow-2xl"
          >
            <div className="bg-gradient-to-r from-brass-600/30 via-brass-500/20 to-brass-600/30 p-6 text-center">
              <Crown className="mx-auto h-10 w-10 text-brass-300" />
              <p className="mt-2 text-xs font-bold uppercase tracking-[0.22em] text-brass-300">
                Match Complete
              </p>
              <h2 className="mt-1 font-display text-3xl font-bold text-ivory-50">
                {state.rankings[0]?.name} Wins the Match!
              </h2>
              <p className="mt-1 font-mono text-sm text-emerald-400 tabular-nums">
                Final Net Worth: ${state.rankings[0]?.netWorth} • {state.turnNumber} Turns •{' '}
                {Math.max(1, Math.round(((state.endedAt ?? Date.now()) - state.startedAt) / 1000))}s
              </p>
            </div>

            <div className="p-6">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-table-700 text-[11px] uppercase text-ivory-200/55">
                  <tr>
                    <th className="py-2">Rank</th>
                    <th className="py-2">Player</th>
                    <th className="py-2 text-right">Net Worth</th>
                    <th className="py-2 text-right">Deeds</th>
                    <th className="py-2 text-right">Rent Earned</th>
                    <th className="py-2 text-right">Auctions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-table-800">
                  {state.rankings.map((r) => (
                    <tr key={r.playerId}>
                      <td className="py-2.5 font-mono font-bold text-brass-400">#{r.rank}</td>
                      <td className="py-2.5 font-semibold text-ivory-50">
                        <span className="inline-flex items-center gap-2">
                          <TokenIcon token={r.token} size={20} />
                          {r.name}
                          {r.bankrupt && (
                            <span className="rounded bg-rose-950 px-1.5 py-0.5 text-[10px] text-rose-300">
                              Bankrupt
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-mono font-bold text-emerald-400">
                        ${r.netWorth}
                      </td>
                      <td className="py-2.5 text-right font-mono">{r.propertiesOwned}</td>
                      <td className="py-2.5 text-right font-mono">${r.stats.rentCollected}</td>
                      <td className="py-2.5 text-right font-mono">{r.stats.auctionsWon}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="mt-6 flex flex-wrap justify-end gap-3">
                <Link
                  to="/leaderboard"
                  className="inline-flex items-center gap-2 rounded-xl border border-table-600 px-4 py-2.5 text-sm font-semibold text-ivory-100 hover:bg-table-800"
                >
                  <Trophy className="h-4 w-4 text-brass-400" /> View Leaderboard
                </Link>
                <button
                  type="button"
                  onClick={() => navigate('/lobby')}
                  className="rounded-xl bg-brass-500 px-6 py-2.5 text-sm font-bold text-table-950 hover:bg-brass-400"
                >
                  Back to Global Lobby
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}
