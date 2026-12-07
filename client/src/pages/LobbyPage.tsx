import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bot,
  Copy,
  Globe2,
  Loader2,
  MessageSquare,
  Play,
  Send,
  Trophy,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  REGIONS,
  apiRequest,
  detectDefaultRegion,
  fetchLeaderboard,
  fetchRecentMatches,
  type LeaderboardRow,
  type MatchSummary,
} from '../lib/api';
import { TokenIcon } from '../components/BrandAndTokens';
import { AuthModal } from '../components/AuthModal';

export function LobbyPage() {
  const {
    user,
    token,
    socket,
    stats,
    queueStatus,
    party,
    activeMatchId,
    matchedNotification,
    clearMatchedNotification,
    globalChat,
    blockedUserIds,
    pushToast,
    setActiveMatchId,
  } = useApp();
  const navigate = useNavigate();

  const [region, setRegion] = useState(user?.preferredRegion || detectDefaultRegion());
  const [aiCount, setAiCount] = useState(3);
  const [aiDifficulty, setAiDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [aiPreset, setAiPreset] = useState<'classic' | 'quick'>('classic');
  const [partyCodeInput, setPartyCodeInput] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [recentMatches, setRecentMatches] = useState<MatchSummary[]>([]);
  const [topPlayers, setTopPlayers] = useState<LeaderboardRow[]>([]);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [launchingAI, setLaunchingAI] = useState(false);

  useEffect(() => {
    if (user?.preferredRegion) setRegion(user.preferredRegion);
  }, [user?.preferredRegion]);

  useEffect(() => {
    if (matchedNotification?.matchId) {
      const target = matchedNotification.matchId;
      clearMatchedNotification();
      navigate(`/match/${target}`);
    }
  }, [matchedNotification, clearMatchedNotification, navigate]);

  useEffect(() => {
    fetchRecentMatches()
      .then((r) => setRecentMatches(r.matches))
      .catch(() => {});
    fetchLeaderboard('all_time', 6)
      .then((r) => setTopPlayers(r.entries))
      .catch(() => {});
  }, []);

  const ensureAuth = (): boolean => {
    if (!user) {
      setAuthModalOpen(true);
      return false;
    }
    return true;
  };

  const joinPublicQueue = (mode: 'online' | 'quick') => {
    if (!ensureAuth() || !socket) return;
    socket.emit(
      'queue:join',
      { mode, region },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) pushToast(res?.error || 'Could not enter queue.', 'error');
        else pushToast(`Searching global ${mode === 'quick' ? 'Quick Match' : 'Online'} queue...`, 'info');
      },
    );
  };

  const cancelQueue = () => {
    socket?.emit('queue:cancel', () => {
      pushToast('Matchmaking cancelled.', 'info');
    });
  };

  const launchQueueWithAI = () => {
    socket?.emit(
      'queue:launch_with_ai',
      { difficulty: aiDifficulty },
      (res: { ok: boolean; matchId?: string; error?: string }) => {
        if (!res?.ok) pushToast(res?.error || 'Unable to launch match.', 'error');
        else if (res.matchId) navigate(`/match/${res.matchId}`);
      },
    );
  };

  const createFriendsParty = () => {
    if (!ensureAuth() || !socket) return;
    socket.emit(
      'party:create',
      { region, mode: 'online' },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) pushToast(res?.error || 'Failed to create party.', 'error');
        else pushToast('Public queue party created! Share the code with friends.', 'success');
      },
    );
  };

  const joinFriendsParty = () => {
    if (!ensureAuth() || !socket || !partyCodeInput.trim()) return;
    socket.emit(
      'party:join',
      { code: partyCodeInput.trim() },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) pushToast(res?.error || 'Party code not found.', 'error');
        else {
          setPartyCodeInput('');
          pushToast('Joined friends party!', 'success');
        }
      },
    );
  };

  const startPartyPublicQueue = (mode: 'online' | 'quick') => {
    socket?.emit('party:queue', { mode }, (res: { ok: boolean; error?: string }) => {
      if (!res?.ok) pushToast(res?.error || 'Could not queue party.', 'error');
      else pushToast('Party entered the global public queue!', 'success');
    });
  };

  const leaveParty = () => {
    socket?.emit('party:leave', () => {
      pushToast('Left party.', 'info');
    });
  };

  const startAIMatch = async () => {
    if (!ensureAuth()) return;
    setLaunchingAI(true);
    try {
      const res = await apiRequest<{ matchId: string }>('/api/v1/matches/ai', {
        method: 'POST',
        body: { aiCount, difficulty: aiDifficulty, preset: aiPreset },
        token,
      });
      setActiveMatchId(res.matchId);
      navigate(`/match/${res.matchId}`);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to start AI match.', 'error');
    } finally {
      setLaunchingAI(false);
    }
  };

  const sendGlobalChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ensureAuth() || !socket || !chatInput.trim()) return;
    socket.emit(
      'chat:send',
      { channel: 'global', body: chatInput.trim() },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) pushToast(res?.error || 'Message blocked.', 'error');
        else setChatInput('');
      },
    );
  };

  const visibleChat = globalChat.filter((m) => !blockedUserIds.includes(m.userId));

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 px-4 py-6">
      {/* Active match resume banner */}
      {activeMatchId && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/40 bg-emerald-950/50 px-5 py-4">
          <div>
            <p className="text-sm font-bold text-emerald-200">
              You have an active match in progress!
            </p>
            <p className="text-xs text-emerald-200/75">
              Your seat and cash are preserved. Rejoin immediately to continue.
            </p>
          </div>
          <Link
            to={`/match/${activeMatchId}`}
            data-testid="rejoin-match-btn"
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-table-950 transition hover:bg-emerald-400"
          >
            <Play className="h-4 w-4" /> Rejoin Match
          </Link>
        </div>
      )}

      {/* Live Matchmaking Banner */}
      {queueStatus.inQueue && (
        <div
          data-testid="matchmaking-status-banner"
          className="rounded-2xl border border-brass-400/60 bg-gradient-to-r from-table-900 via-table-850 to-table-900 p-5 shadow-xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brass-500/20 text-brass-300">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-ivory-50">
                    Searching Global Queue ({queueStatus.mode === 'quick' ? 'Quick Match' : 'Classic Online'})
                  </h2>
                  <span className="rounded-full border border-brass-400/40 bg-brass-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-brass-300">
                    {queueStatus.waitStage === 'regional'
                      ? 'Regional Pool'
                      : queueStatus.waitStage === 'expanded'
                        ? 'Expanded Regions'
                        : 'Worldwide Pool'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-ivory-200/80">
                  Players found: <strong className="font-mono text-emerald-400">{queueStatus.playersFound}</strong> / {queueStatus.targetPlayers} • Elapsed: <strong className="font-mono tabular-nums">{queueStatus.elapsedSec}s</strong>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {queueStatus.elapsedSec >= 6 && (
                <button
                  type="button"
                  onClick={launchQueueWithAI}
                  className="rounded-xl border border-emerald-500/40 bg-emerald-950/60 px-4 py-2.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-900/60"
                >
                  Start Now with AI Fill
                </button>
              )}
              <button
                type="button"
                onClick={cancelQueue}
                data-testid="cancel-queue-btn"
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-2.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-900/60"
              >
                <X className="h-4 w-4" /> Cancel Search
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header bar with region selector and live global status */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-brass-400">
            Global Public Matchmaking
          </p>
          <h1 className="mt-1 font-display text-3xl font-bold text-ivory-50">
            Boulevard Exchange Lobby
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-xl border border-table-700 bg-table-900 px-3 py-2 text-xs">
            <Globe2 className="h-4 w-4 text-brass-400" />
            <select
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              aria-label="Preferred matchmaking region"
              className="bg-transparent text-ivory-100 focus:outline-none"
            >
              {REGIONS.map((r) => (
                <option key={r.code} value={r.code} className="bg-table-950">
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-table-700 bg-table-900 px-4 py-2 text-xs">
            <span>
              <strong className="font-mono text-emerald-400 tabular-nums">{stats.onlinePlayers}</strong> online
            </span>
            <span className="text-table-600">|</span>
            <span>
              <strong className="font-mono text-brass-300 tabular-nums">{stats.queuedPlayers}</strong> in queue
            </span>
            <span className="text-table-600">|</span>
            <span>
              <strong className="font-mono text-ivory-50 tabular-nums">{stats.activeMatches}</strong> live matches
            </span>
          </div>
        </div>
      </div>

      {/* Main 12-column lobby layout */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left 8 columns: 4 Game Modes */}
        <div className="space-y-6 lg:col-span-8">
          <div className="grid gap-4 sm:grid-cols-2">
            {/* 1. PLAY ONLINE (PRIMARY) */}
            <div className="flex flex-col justify-between rounded-2xl border border-brass-400/45 bg-gradient-to-b from-table-850 to-table-900 p-6 shadow-panel">
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex rounded-xl bg-brass-500/20 p-2.5 text-brass-300">
                    <Globe2 className="h-6 w-6" />
                  </span>
                  <span className="rounded-full bg-brass-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-brass-300">
                    {stats.queueBreakdown.online} queuing
                  </span>
                </div>
                <h2 className="mt-4 font-display text-2xl font-bold text-ivory-50">Play Online</h2>
                <p className="mt-1.5 text-sm text-ivory-200/75">
                  Official classic 2–8 player global matchmaking. Region-aware with automatic
                  worldwide expansion and skill pairing.
                </p>
              </div>
              <button
                type="button"
                disabled={queueStatus.inQueue}
                onClick={() => joinPublicQueue('online')}
                data-testid="play-online-btn"
                className="mt-5 w-full rounded-xl bg-brass-500 py-3 text-sm font-bold text-table-950 transition hover:bg-brass-400 disabled:opacity-40"
              >
                Enter Global Matchmaking
              </button>
            </div>

            {/* 2. QUICK MATCH */}
            <div className="flex flex-col justify-between rounded-2xl border border-table-700 bg-table-900 p-6 shadow-panel">
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex rounded-xl bg-amber-500/15 p-2.5 text-amber-300">
                    <Zap className="h-6 w-6" />
                  </span>
                  <span className="rounded-full bg-table-800 px-2.5 py-1 font-mono text-[11px] font-semibold text-ivory-200/80">
                    {stats.queueBreakdown.quick} queuing
                  </span>
                </div>
                <h2 className="mt-4 font-display text-2xl font-bold text-ivory-50">Quick Match</h2>
                <p className="mt-1.5 text-sm text-ivory-200/75">
                  Fast-start 2–4 player public queue with brisk 35s turn timers and rapid 12s live
                  auctions.
                </p>
              </div>
              <button
                type="button"
                disabled={queueStatus.inQueue}
                onClick={() => joinPublicQueue('quick')}
                data-testid="quick-match-btn"
                className="mt-5 w-full rounded-xl border border-brass-500/45 bg-table-800 py-3 text-sm font-bold text-ivory-50 transition hover:bg-table-700 disabled:opacity-40"
              >
                Find Quick Match
              </button>
            </div>

            {/* 3. PLAY WITH FRIENDS (PUBLIC PARTY QUEUE) */}
            <div className="flex flex-col justify-between rounded-2xl border border-table-700 bg-table-900 p-6 shadow-panel">
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex rounded-xl bg-emerald-500/15 p-2.5 text-emerald-300">
                    <Users className="h-6 w-6" />
                  </span>
                  <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                    Public Party Queue
                  </span>
                </div>
                <h2 className="mt-4 font-display text-2xl font-bold text-ivory-50">
                  Play With Friends
                </h2>
                <p className="mt-1.5 text-sm text-ivory-200/75">
                  Squad up with 1–3 friends and enter the <strong>global public queue</strong>{' '}
                  together to face players worldwide.
                </p>

                {party ? (
                  <div className="mt-4 space-y-2.5 rounded-xl border border-emerald-500/35 bg-table-950/80 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-ivory-200/70">Party Code</span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(party.code);
                          pushToast(`Party code ${party.code} copied!`, 'success');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-table-800 px-2.5 py-1 font-mono text-sm font-bold tracking-widest text-brass-300"
                      >
                        {party.code}
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="space-y-1">
                      {party.members.map((m) => (
                        <div key={m.userId} className="flex items-center justify-between text-xs">
                          <span className="inline-flex items-center gap-2 text-ivory-100">
                            <TokenIcon token={m.token} size={18} />
                            {m.username}
                          </span>
                          {m.userId === party.leaderId && (
                            <span className="text-[10px] font-semibold uppercase text-brass-400">
                              Leader
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-2 pt-1">
                      {party.leaderId === user?.id && (
                        <button
                          type="button"
                          disabled={party.inQueue}
                          onClick={() => startPartyPublicQueue('online')}
                          data-testid="party-queue-btn"
                          className="flex-1 rounded-lg bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
                        >
                          {party.inQueue ? 'In Global Queue...' : 'Queue Party Globally'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={leaveParty}
                        className="rounded-lg border border-table-600 px-3 py-2 text-xs text-ivory-200 hover:bg-table-800"
                      >
                        Leave
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 space-y-2">
                    <button
                      type="button"
                      onClick={createFriendsParty}
                      data-testid="create-party-btn"
                      className="w-full rounded-xl bg-emerald-600/90 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-500"
                    >
                      Create Public Queue Party
                    </button>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={partyCodeInput}
                        onChange={(e) => setPartyCodeInput(e.target.value.toUpperCase())}
                        placeholder="Enter friend's party code"
                        maxLength={8}
                        className="flex-1 rounded-xl border border-table-700 bg-table-950 px-3 py-2 font-mono text-xs uppercase text-ivory-50 focus:border-brass-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={joinFriendsParty}
                        className="rounded-xl border border-table-600 bg-table-800 px-3.5 py-2 text-xs font-semibold text-ivory-100 hover:bg-table-700"
                      >
                        Join
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 4. PLAY AGAINST AI */}
            <div className="flex flex-col justify-between rounded-2xl border border-table-700 bg-table-900 p-6 shadow-panel">
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex rounded-xl bg-sky-500/15 p-2.5 text-sky-300">
                    <Bot className="h-6 w-6" />
                  </span>
                  <span className="rounded-full bg-table-800 px-2.5 py-1 text-[11px] font-semibold text-ivory-200/75">
                    Instant Start
                  </span>
                </div>
                <h2 className="mt-4 font-display text-2xl font-bold text-ivory-50">
                  Play Against AI
                </h2>
                <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <label className="text-ivory-200/65">Opponents</label>
                    <select
                      value={aiCount}
                      onChange={(e) => setAiCount(Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-2 py-2 text-ivory-100"
                    >
                      {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                        <option key={n} value={n}>
                          {n} AI
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-ivory-200/65">Difficulty</label>
                    <select
                      value={aiDifficulty}
                      onChange={(e) => setAiDifficulty(e.target.value as 'easy' | 'medium' | 'hard')}
                      className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-2 py-2 text-ivory-100"
                    >
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-ivory-200/65">Ruleset</label>
                    <select
                      value={aiPreset}
                      onChange={(e) => setAiPreset(e.target.value as 'classic' | 'quick')}
                      className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-2 py-2 text-ivory-100"
                    >
                      <option value="classic">Classic</option>
                      <option value="quick">Quick</option>
                    </select>
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={launchingAI}
                onClick={startAIMatch}
                data-testid="play-ai-btn"
                className="mt-5 w-full rounded-xl border border-sky-500/40 bg-sky-600/20 py-3 text-sm font-bold text-sky-200 transition hover:bg-sky-600/30 disabled:opacity-40"
              >
                {launchingAI ? 'Launching Table...' : 'Start Solo Match vs AI'}
              </button>
            </div>
          </div>

          {/* Recent Completed Global Matches */}
          <div className="rounded-2xl border border-table-700 bg-table-900 p-5">
            <h3 className="font-display text-lg font-bold text-ivory-50">Recent Completed Matches</h3>
            {recentMatches.length === 0 ? (
              <p className="mt-3 text-xs text-ivory-200/60">
                No completed matches recorded yet. Finish a match to appear here!
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-table-700 text-[11px] uppercase text-ivory-200/55">
                    <tr>
                      <th className="py-2 pr-3">Mode</th>
                      <th className="py-2 pr-3">Players</th>
                      <th className="py-2 pr-3">Winner</th>
                      <th className="py-2 pr-3 text-right">Turns</th>
                      <th className="py-2 text-right">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-table-800">
                    {recentMatches.map((m) => (
                      <tr key={m.id}>
                        <td className="py-2.5 pr-3 capitalize text-ivory-100">{m.mode.replace('_', ' ')}</td>
                        <td className="py-2.5 pr-3 font-mono">{m.playerCount}</td>
                        <td className="py-2.5 pr-3 font-semibold text-brass-300">
                          {m.winnerName ?? 'AI Opponent'}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono">{m.turnCount}</td>
                        <td className="py-2.5 text-right font-mono text-ivory-200/70">
                          {Math.floor(m.durationSec / 60)}m {m.durationSec % 60}s
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right 4 columns: Global Chat + Top Leaderboard */}
        <div className="space-y-6 lg:col-span-4">
          {/* Global Lobby Chat */}
          <div className="flex h-[360px] flex-col rounded-2xl border border-table-700 bg-table-900">
            <div className="flex items-center justify-between border-b border-table-700 px-4 py-3">
              <div className="flex items-center gap-2 text-sm font-bold text-ivory-50">
                <MessageSquare className="h-4 w-4 text-brass-400" />
                Global Lobby Chat
              </div>
              <span className="text-[11px] text-ivory-200/55">Moderated</span>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3 text-xs">
              {visibleChat.length === 0 ? (
                <p className="py-8 text-center text-ivory-200/50">
                  Say hello to players around the world!
                </p>
              ) : (
                visibleChat.map((m) => (
                  <div key={m.id} className="rounded-lg bg-table-950/60 px-2.5 py-1.5">
                    <span className="font-semibold text-brass-300">{m.username}: </span>
                    <span className="text-ivory-100">{m.body}</span>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={sendGlobalChat} className="flex gap-2 border-t border-table-700 p-2.5">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={user ? 'Write a message...' : 'Sign in to chat'}
                maxLength={240}
                className="flex-1 rounded-lg border border-table-700 bg-table-950 px-3 py-2 text-xs text-ivory-50 focus:border-brass-400 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-lg bg-brass-500 px-3 py-2 text-table-950 hover:bg-brass-400"
                aria-label="Send message"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>

          {/* Mini Leaderboard */}
          <div className="rounded-2xl border border-table-700 bg-table-900 p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-ivory-50">
                <Trophy className="h-4 w-4 text-brass-400" />
                Leaderboard Preview
              </div>
              <Link to="/leaderboard" className="text-xs text-brass-400 hover:underline">
                All Ranks
              </Link>
            </div>
            {topPlayers.length === 0 ? (
              <p className="text-xs text-ivory-200/55">No ranked games yet.</p>
            ) : (
              <div className="space-y-1.5">
                {topPlayers.map((p) => (
                  <div
                    key={p.userId}
                    className="flex items-center justify-between rounded-lg bg-table-950/60 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-brass-400">#{p.rank}</span>
                      <span className="font-medium text-ivory-100">{p.username}</span>
                    </div>
                    <span className="font-mono font-bold text-emerald-400">{p.eloRating}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {authModalOpen && <AuthModal onClose={() => setAuthModalOpen(false)} />}
    </div>
  );
}
