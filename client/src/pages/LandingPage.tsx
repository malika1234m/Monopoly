import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Bot,
  Gavel,
  Globe2,
  Handshake,
  ShieldCheck,
  Smartphone,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import { BOARD_SPACES } from '@monopoly/engine';
import { PROPERTY_THEMES } from '../lib/propertyThemes';
import { useApp } from '../context/AppContext';
import { fetchLeaderboard, type LeaderboardRow } from '../lib/api';
import { MonopolyLogo, TokenIcon } from '../components/BrandAndTokens';

function AnimatedBoardPreview() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => (t + 1) % 16), 1400);
    return () => clearInterval(id);
  }, []);

  const ringSpaces = [0, 1, 3, 5, 6, 9, 10, 14, 16, 19, 20, 24, 29, 30, 34, 39];
  const p1Idx = tick % ringSpaces.length;
  const p2Idx = (tick + 5) % ringSpaces.length;
  const p3Idx = (tick + 11) % ringSpaces.length;

  const coords = [
    [5, 5], [4, 5], [3, 5], [2, 5], [1, 5],
    [1, 4], [1, 3], [1, 2], [1, 1],
    [2, 1], [3, 1], [4, 1], [5, 1],
    [5, 2], [5, 3], [5, 4],
  ];

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[440px] rounded-2xl border border-brass-500/40 bg-table-950 p-2 shadow-board">
      <div className="grid h-full w-full grid-cols-5 grid-rows-5 gap-1 bg-brass-500/15 p-0.5">
        {ringSpaces.map((spIndex, idx) => {
          const sp = BOARD_SPACES[spIndex];
          const [col, row] = coords[idx];
          const group = sp.colorGroup ? PROPERTY_THEMES[sp.colorGroup] : null;
          const isHot = idx === p1Idx || idx === p2Idx || idx === p3Idx;
          return (
            <div
              key={spIndex}
              style={{ gridColumn: col, gridRow: row }}
              className={`relative flex flex-col justify-between overflow-hidden rounded-md bg-table-900 p-1.5 text-center transition ${
                isHot ? 'ring-1 ring-brass-400/80' : ''
              }`}
            >
              {group && (
                <div className="h-2 w-full rounded-sm" style={{ backgroundColor: group.accent }} />
              )}
              <span className="line-clamp-2 text-[9px] font-semibold leading-tight text-ivory-100">
                {sp.shortName}
              </span>
              <span className="font-mono text-[8px] text-brass-300/80">
                {sp.price ? `$${sp.price}` : sp.type.toUpperCase()}
              </span>
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-0.5">
                {idx === p1Idx && (
                  <motion.div layoutId="hero-t1" transition={{ type: 'spring', stiffness: 260, damping: 22 }}>
                    <TokenIcon token="compass" color="#D4A853" size={24} />
                  </motion.div>
                )}
                {idx === p2Idx && (
                  <motion.div layoutId="hero-t2" transition={{ type: 'spring', stiffness: 260, damping: 22 }}>
                    <TokenIcon token="crown" color="#E11D48" size={24} />
                  </motion.div>
                )}
                {idx === p3Idx && (
                  <motion.div layoutId="hero-t3" transition={{ type: 'spring', stiffness: 260, damping: 22 }}>
                    <TokenIcon token="anchor" color="#0EA5E9" size={24} />
                  </motion.div>
                )}
              </div>
            </div>
          );
        })}

        <div
          style={{ gridColumn: '2 / 5', gridRow: '2 / 5' }}
          className="table-grid-bg flex flex-col items-center justify-center gap-2 rounded-xl border border-brass-500/20 bg-table-900/95 p-4 text-center"
        >
          <span className="font-display text-xl font-bold tracking-[0.16em] text-brass-400">
            MONOPOLY
          </span>
          <p className="text-xs text-ivory-200/75">
            40 Original Districts • Live Auctions • Global Matchmaking
          </p>
          <div className="mt-1 flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-950/60 px-3 py-1 text-[11px] font-medium text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            Server-Authoritative Real-Time Engine
          </div>
        </div>
      </div>
    </div>
  );
}

export function LandingPage() {
  const { user, stats, loginAsGuest, pushToast } = useApp();
  const navigate = useNavigate();
  const [leaders, setLeaders] = useState<LeaderboardRow[]>([]);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    fetchLeaderboard('all_time', 5)
      .then((res) => setLeaders(res.entries))
      .catch(() => {});
  }, []);

  const handlePlayNow = async () => {
    if (user) {
      navigate('/lobby');
      return;
    }
    setStarting(true);
    try {
      await loginAsGuest();
      navigate('/lobby');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : 'Could not start a guest session.', 'error');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="min-h-[calc(100dvh-64px)]">
      {/* HERO */}
      <section className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-12 md:py-20 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-brass-500/30 bg-brass-500/10 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-brass-300">
            <Globe2 className="h-3.5 w-3.5" />
            Global Real-Time Property Trading Platform
          </div>

          <h1 className="font-display text-4xl font-bold leading-[1.1] tracking-tight text-ivory-50 sm:text-5xl lg:text-6xl">
            Claim the Skyline.{' '}
            <span className="text-brass-400">Outbid the World.</span>
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-ivory-200/80 sm:text-lg">
            Press Play Online from anywhere in the world and enter a real-time 40-space property
            trading match. Live auctions, atomic multi-asset deals, strict classic economics, and
            zero private-room barriers.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={handlePlayNow}
              disabled={starting}
              data-testid="hero-play-now-btn"
              className="inline-flex items-center gap-2 rounded-xl bg-brass-500 px-7 py-3.5 text-base font-bold text-table-950 shadow-lg transition hover:bg-brass-400 active:scale-[0.98] disabled:opacity-60"
            >
              <span>{starting ? 'Entering Lobby...' : 'Play Now'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <Link
              to="/leaderboard"
              className="inline-flex items-center gap-2 rounded-xl border border-brass-500/35 bg-table-900 px-5 py-3.5 text-sm font-semibold text-ivory-100 transition hover:bg-table-800"
            >
              <Trophy className="h-4 w-4 text-brass-400" />
              Global Rankings
            </Link>
          </div>

          {/* Real live telemetry — never fabricated */}
          <div className="grid max-w-md grid-cols-3 gap-3 pt-4">
            <div className="rounded-xl border border-table-700 bg-table-900/80 p-3">
              <div className="font-mono text-2xl font-bold text-emerald-400 tabular-nums">
                {stats.onlinePlayers}
              </div>
              <div className="text-xs text-ivory-200/65">Online Now</div>
            </div>
            <div className="rounded-xl border border-table-700 bg-table-900/80 p-3">
              <div className="font-mono text-2xl font-bold text-brass-300 tabular-nums">
                {stats.activeMatches}
              </div>
              <div className="text-xs text-ivory-200/65">Live Matches</div>
            </div>
            <div className="rounded-xl border border-table-700 bg-table-900/80 p-3">
              <div className="font-mono text-2xl font-bold text-ivory-50 tabular-nums">
                {stats.completedMatches}
              </div>
              <div className="text-xs text-ivory-200/65">Matches Finished</div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6">
          <AnimatedBoardPreview />
        </div>
      </section>

      {/* GLOBAL MULTIPLAYER MODES */}
      <section className="border-y border-brass-500/15 bg-table-900/50 py-16">
        <div className="mx-auto max-w-7xl px-4">
          <div className="mb-10 max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-brass-400">
              Built For Worldwide Play
            </p>
            <h2 className="mt-2 font-display text-3xl font-bold text-ivory-50">
              Four Ways Into the Exchange
            </h2>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: <Globe2 className="h-5 w-5 text-brass-400" />,
                title: 'Play Online',
                desc: 'Region-aware global matchmaking that smoothly expands worldwide so you always find real opponents.',
              },
              {
                icon: <Users className="h-5 w-5 text-emerald-400" />,
                title: 'Play With Friends',
                desc: 'Form a party with friends and enter the public global queue together against international rivals.',
              },
              {
                icon: <Zap className="h-5 w-5 text-amber-400" />,
                title: 'Quick Match',
                desc: 'Fast-paced 2–4 player public matches with brisk turn timers and instant seat fills.',
              },
              {
                icon: <Bot className="h-5 w-5 text-sky-400" />,
                title: 'Play Against AI',
                desc: 'Sharpen your tactics solo against 1–7 strategic AI opponents across three difficulty tiers.',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-2xl border border-table-700 bg-table-900 p-6 transition hover:border-brass-500/40"
              >
                <div className="mb-4 inline-flex rounded-xl border border-table-700 bg-table-950 p-3">
                  {item.icon}
                </div>
                <h3 className="font-display text-lg font-bold text-ivory-50">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ivory-200/75">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CORE MECHANICS & HOW TO PLAY */}
      <section className="mx-auto max-w-7xl px-4 py-16">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-brass-400">
              Authentic Classic Economics
            </p>
            <h2 className="font-display text-3xl font-bold text-ivory-50">
              Every Classic Rule, Enforced Server-Side
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                {
                  icon: <Gavel className="h-4 w-4 text-brass-400" />,
                  title: 'Live Synchronized Auctions',
                  desc: 'Decline any unowned deed to launch an immediate table-wide auction with countdown extensions.',
                },
                {
                  icon: <Handshake className="h-4 w-4 text-emerald-400" />,
                  title: 'Multi-Asset Trade Studio',
                  desc: 'Bundle cash, deeds, and Release Passes in atomic deals with strict building-free validation.',
                },
                {
                  icon: <ShieldCheck className="h-4 w-4 text-sky-400" />,
                  title: 'Fair Play & Reconnect',
                  desc: 'Cryptographic server dice, replay protection, and 60s reconnect grace with seamless seat recovery.',
                },
                {
                  icon: <Smartphone className="h-4 w-4 text-amber-400" />,
                  title: 'Desktop, Tablet & Mobile',
                  desc: 'Purpose-built responsive layouts with crisp deed inspection and 48px+ mobile touch controls.',
                },
              ].map((f) => (
                <div
                  key={f.title}
                  className="rounded-xl border border-table-700 bg-table-900/70 p-4"
                >
                  <div className="flex items-center gap-2 font-semibold text-ivory-50">
                    {f.icon}
                    <span>{f.title}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-ivory-200/70">{f.desc}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Real Global Leaderboard Preview */}
          <div className="rounded-2xl border border-brass-500/25 bg-table-900 p-6 lg:col-span-5">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-xl font-bold text-ivory-50">Top Global Players</h3>
              <Link to="/leaderboard" className="text-xs font-semibold text-brass-400 hover:underline">
                View Full Board
              </Link>
            </div>
            {leaders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-table-700 bg-table-950/60 p-6 text-center">
                <Trophy className="mx-auto h-7 w-7 text-brass-400/60" />
                <p className="mt-2 text-sm font-medium text-ivory-100">
                  Season rankings are wide open
                </p>
                <p className="mt-1 text-xs text-ivory-200/65">
                  Complete your first match to claim the #1 spot on the real global leaderboard.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {leaders.map((row) => (
                  <Link
                    key={row.userId}
                    to={`/profile/${row.userId}`}
                    className="flex items-center justify-between rounded-xl border border-table-700/70 bg-table-950/60 px-3.5 py-2.5 text-sm transition hover:border-brass-500/40"
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-5 font-mono text-xs font-bold text-brass-400">
                        #{row.rank}
                      </span>
                      <TokenIcon token={row.avatar} size={22} />
                      <div>
                        <div className="font-semibold text-ivory-50">{row.username}</div>
                        <div className="text-[11px] text-ivory-200/60">
                          {row.wins}W – {row.losses}L ({row.winRate}%)
                        </div>
                      </div>
                    </div>
                    <span className="font-mono text-sm font-bold text-brass-300 tabular-nums">
                      {row.eloRating} ELO
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      <footer className="border-t border-table-800 bg-table-950 py-8 text-xs text-ivory-200/55">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4">
          <MonopolyLogo compact />
          <p>
            Monopoly is an original property-trading game platform. Not affiliated with or endorsed
            by Hasbro.
          </p>
          <div className="flex gap-4">
            <Link to="/lobby" className="hover:text-ivory-100">Play</Link>
            <Link to="/leaderboard" className="hover:text-ivory-100">Leaderboard</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
