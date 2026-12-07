import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Globe2,
  Trophy,
  User,
  Volume2,
  VolumeX,
  LogOut,
  LogIn,
  Sparkles,
  X,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { MonopolyLogo, TokenIcon } from './BrandAndTokens';
import { AuthModal } from './AuthModal';

export function Navbar() {
  const {
    user,
    stats,
    socketConnected,
    soundEnabled,
    toggleSound,
    reducedMotion,
    toggleReducedMotion,
    logout,
    toasts,
    dismissToast,
  } = useApp();
  const location = useLocation();
  const [authOpen, setAuthOpen] = useState(false);

  const navItem = (to: string, label: string, icon: React.ReactNode) => {
    const active = location.pathname === to;
    return (
      <Link
        to={to}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
          active
            ? 'bg-brass-500/15 text-brass-300'
            : 'text-ivory-200/80 hover:bg-table-800 hover:text-ivory-50'
        }`}
      >
        {icon}
        <span>{label}</span>
      </Link>
    );
  };

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-brass-500/20 bg-table-950/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-2 px-3 sm:gap-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-5">
            <Link to="/" aria-label="Monopoly Home" className="shrink-0">
              <MonopolyLogo compact />
            </Link>
            <nav className="hidden items-center gap-1 md:flex">
              {navItem('/lobby', 'Play Lobby', <Globe2 className="h-4 w-4" />)}
              {navItem('/leaderboard', 'Leaderboard', <Trophy className="h-4 w-4" />)}
              {user && navItem('/profile', 'Profile', <User className="h-4 w-4" />)}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Real online count pill */}
            <div
              className="hidden items-center gap-1.5 rounded-full border border-table-700 bg-table-900 px-3 py-1.5 text-xs text-ivory-200/85 sm:inline-flex"
              title="Real connected players online right now"
            >
              {user ? (
                socketConnected ? (
                  <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5 text-amber-400" />
                )
              ) : (
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
              )}
              <span className="font-mono font-semibold tabular-nums">{stats.onlinePlayers}</span>
              <span className="text-ivory-200/60">online</span>
            </div>

            <button
              type="button"
              onClick={toggleSound}
              className="rounded-lg border border-table-700 bg-table-900 p-2 text-ivory-200/80 transition hover:bg-table-800 hover:text-ivory-50"
              aria-label={soundEnabled ? 'Mute sound effects' : 'Enable sound effects'}
              title={soundEnabled ? 'Sound On' : 'Sound Off'}
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={toggleReducedMotion}
              className={`hidden rounded-lg border px-2.5 py-2 text-xs font-medium transition sm:inline-flex sm:items-center sm:gap-1 ${
                reducedMotion
                  ? 'border-brass-400/50 bg-brass-500/15 text-brass-300'
                  : 'border-table-700 bg-table-900 text-ivory-200/75 hover:bg-table-800'
              }`}
              title="Toggle reduced motion accessibility mode"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">{reducedMotion ? 'Motion: Low' : 'Motion: Full'}</span>
            </button>

            {user ? (
              <div className="flex items-center gap-1.5 sm:gap-2">
                <Link
                  to="/profile"
                  aria-label={`Profile for ${user.username}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-table-700 bg-table-900 px-2 py-1.5 text-xs font-medium text-ivory-50 transition hover:border-brass-500/40 sm:gap-2 sm:px-2.5 sm:text-sm"
                >
                  <TokenIcon token={user.preferredToken} size={18} />
                  <span className="hidden max-w-[74px] truncate min-[384px]:inline sm:max-w-[115px]">{user.username}</span>
                  <span className="hidden rounded bg-brass-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brass-300 sm:inline">
                    {user.eloRating}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={logout}
                  className="rounded-lg border border-table-700 bg-table-900 p-2 text-ivory-200/70 transition hover:bg-table-800 hover:text-rose-300"
                  aria-label="Sign out"
                  title="Sign out"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                data-testid="nav-signin-btn"
                className="inline-flex items-center gap-1.5 rounded-lg bg-brass-500 px-3.5 py-2 text-sm font-bold text-table-950 transition hover:bg-brass-400"
              >
                <LogIn className="h-4 w-4" />
                <span>Sign In</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Toast stack */}
      <div className="pointer-events-none fixed bottom-20 right-4 z-50 flex max-w-sm flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium shadow-xl backdrop-blur ${
              t.type === 'error'
                ? 'border-rose-500/50 bg-rose-950/95 text-rose-100'
                : t.type === 'success'
                  ? 'border-emerald-500/50 bg-emerald-950/95 text-emerald-100'
                  : t.type === 'warning'
                    ? 'border-amber-500/50 bg-amber-950/95 text-amber-100'
                    : 'border-brass-500/40 bg-table-900/95 text-ivory-50'
            }`}
          >
            <span>{t.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="opacity-70 hover:opacity-100"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>

      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} />}
    </>
  );
}
