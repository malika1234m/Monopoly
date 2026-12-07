import { useState } from 'react';
import { X } from 'lucide-react';
import { AVAILABLE_TOKENS, type TokenId } from '@boulevard/engine';
import { useApp } from '../context/AppContext';
import { REGIONS, detectDefaultRegion } from '../lib/api';
import { TokenIcon } from './BrandAndTokens';

export function AuthModal({
  onClose,
  onSuccess,
}: {
  onClose: () => void;
  onSuccess?: () => void;
}) {
  const { loginAsGuest, loginWithPassword, registerAccount } = useApp();
  const [tab, setTab] = useState<'guest' | 'login' | 'register'>('guest');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [region, setRegion] = useState(detectDefaultRegion());
  const [token, setToken] = useState<TokenId>('compass');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (tab === 'guest') {
        await loginAsGuest(username.trim() || undefined, region);
      } else if (tab === 'login') {
        await loginWithPassword(identifier, password);
      } else {
        await registerAccount({
          username,
          email,
          password,
          preferredRegion: region,
          preferredToken: token,
        });
      }
      onSuccess?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Enter Boulevard"
      data-testid="auth-modal"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-brass-500/35 bg-table-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-table-700 px-5 py-4">
          <h2 className="font-display text-xl font-bold text-ivory-50">Enter Boulevard</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ivory-200/70 hover:bg-table-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-3 border-b border-table-700 bg-table-950/60 p-1 text-xs font-semibold">
          {(['guest', 'login', 'register'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setTab(t);
                setError(null);
              }}
              className={`rounded-lg py-2 capitalize transition ${
                tab === t ? 'bg-brass-500 text-table-950' : 'text-ivory-200/70 hover:text-ivory-50'
              }`}
            >
              {t === 'guest' ? 'Quick Guest' : t === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/70 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {tab === 'guest' && (
            <>
              <div>
                <label className="block text-xs font-medium text-ivory-200/80">
                  Display Name (optional)
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. ColomboKnight"
                  maxLength={24}
                  data-testid="guest-username-input"
                  className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2.5 text-sm text-ivory-50 focus:border-brass-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ivory-200/80">
                  Matchmaking Region
                </label>
                <select
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2.5 text-sm text-ivory-50 focus:border-brass-400 focus:outline-none"
                >
                  {REGIONS.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {tab === 'login' && (
            <>
              <div>
                <label className="block text-xs font-medium text-ivory-200/80">
                  Email or Display Name
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2.5 text-sm text-ivory-50 focus:border-brass-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ivory-200/80">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2.5 text-sm text-ivory-50 focus:border-brass-400 focus:outline-none"
                />
              </div>
            </>
          )}

          {tab === 'register' && (
            <>
              <div>
                <label className="block text-xs font-medium text-ivory-200/80">Display Name</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={24}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2.5 text-sm text-ivory-50 focus:border-brass-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ivory-200/80">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2.5 text-sm text-ivory-50 focus:border-brass-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ivory-200/80">
                  Password (min 6 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2.5 text-sm text-ivory-50 focus:border-brass-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ivory-200/80">Signature Token</label>
                <div className="mt-1.5 grid grid-cols-4 gap-2">
                  {AVAILABLE_TOKENS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setToken(t.id)}
                      className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-[10px] transition ${
                        token === t.id
                          ? 'border-brass-400 bg-brass-500/20 text-ivory-50'
                          : 'border-table-700 bg-table-950 text-ivory-200/70'
                      }`}
                    >
                      <TokenIcon token={t.id} color={t.color} size={22} />
                      <span className="truncate w-full text-center">{t.id}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={submitting}
            data-testid="auth-submit-btn"
            className="w-full rounded-xl bg-brass-500 py-3 text-sm font-bold text-table-950 transition hover:bg-brass-400 disabled:opacity-50"
          >
            {submitting
              ? 'Connecting...'
              : tab === 'guest'
                ? 'Play Immediately as Guest'
                : tab === 'login'
                  ? 'Sign In'
                  : 'Create Account & Play'}
          </button>
        </form>
      </div>
    </div>
  );
}
