import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Award, Palette, Save, Shield, Trophy } from 'lucide-react';
import { AVAILABLE_TOKENS, type TokenId } from '@monopoly/engine';
import { useApp } from '../context/AppContext';
import { REGIONS, apiRequest, type MatchSummary, type UserProfile } from '../lib/api';
import { TokenIcon } from '../components/BrandAndTokens';

const ACHIEVEMENT_META: Record<string, { title: string; desc: string }> = {
  first_victory: { title: 'First Sovereign Win', desc: 'Won a complete Monopoly match.' },
  auction_shark: { title: 'Auction Shark', desc: 'Won 2+ live property auctions in one match.' },
  master_negotiator: { title: 'Deal Architect', desc: 'Completed 2+ player trades in one match.' },
  skyline_architect: { title: 'Skyline Builder', desc: 'Constructed 5+ houses/hotels in one match.' },
  tycoon_elite: { title: 'Elite Portfolio', desc: 'Finished a match with $3,500+ net worth.' },
};

const BOARD_THEMES = [
  { id: 'classic-emerald', name: 'Classic Emerald Felt', unlockHint: 'Default' },
  { id: 'midnight-brass', name: 'Midnight Brass Salon', unlockHint: 'Win 1 Match' },
  { id: 'royal-ivory', name: 'Royal Ivory Exchange', unlockHint: 'Build 5 Houses in 1 Match' },
];

export function ProfilePage() {
  const { userId } = useParams<{ userId?: string }>();
  const { user: currentUser, updateProfile, boardTheme, setBoardTheme, pushToast } = useApp();
  const targetId = userId || currentUser?.id;
  const isOwn = Boolean(currentUser && (!userId || userId === currentUser.id));

  const [profile, setProfile] = useState<UserProfile | null>(isOwn ? currentUser : null);
  const [history, setHistory] = useState<MatchSummary[]>([]);
  const [username, setUsername] = useState(currentUser?.username ?? '');
  const [token, setToken] = useState<TokenId>(currentUser?.preferredToken ?? 'compass');
  const [region, setRegion] = useState(currentUser?.preferredRegion ?? 'ap-south');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!targetId) return;
    apiRequest<{ user: UserProfile; matchHistory: MatchSummary[] }>(`/api/v1/profile/${targetId}`)
      .then((res) => {
        setProfile(res.user);
        setHistory(res.matchHistory);
        if (isOwn) {
          setUsername(res.user.username);
          setToken(res.user.preferredToken);
          setRegion(res.user.preferredRegion);
        }
      })
      .catch(() => {});
  }, [targetId, isOwn]);

  if (!profile) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <p className="text-sm text-ivory-200/70">Sign in or join as a guest to view your profile.</p>
        <Link to="/lobby" className="mt-4 inline-block rounded-xl bg-brass-500 px-5 py-2.5 text-sm font-bold text-table-950">
          Go to Lobby
        </Link>
      </div>
    );
  }

  const nextLevelXp = profile.level * profile.level * 100;
  const xpPct = Math.min(100, Math.round((profile.xp / Math.max(100, nextLevelXp)) * 100));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await updateProfile({
        username,
        avatar: token,
        preferredToken: token,
        preferredRegion: region,
      });
      setProfile(updated);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : 'Could not update your profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      {/* Header Card */}
      <div className="flex flex-wrap items-center justify-between gap-6 rounded-2xl border border-brass-500/30 bg-table-900 p-6 shadow-panel">
        <div className="flex items-center gap-4">
          <TokenIcon token={profile.preferredToken} size={56} />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display text-2xl font-bold text-ivory-50">{profile.username}</h1>
              <span className="rounded-full bg-brass-500/20 px-2.5 py-0.5 font-mono text-xs font-bold text-brass-300">
                Lv.{profile.level}
              </span>
            </div>
            <p className="mt-0.5 font-mono text-xs text-ivory-200/55">ID: {profile.id}</p>
            <div className="mt-2 h-1.5 w-48 overflow-hidden rounded-full bg-table-950">
              <div className="h-full bg-emerald-400" style={{ width: `${xpPct}%` }} />
            </div>
            <p className="mt-1 font-mono text-[11px] text-ivory-200/60">
              {profile.xp} XP / {nextLevelXp} XP
            </p>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-3 text-center">
          {[
            ['ELO', profile.eloRating, 'text-brass-300'],
            ['Matches', profile.gamesPlayed, 'text-ivory-50'],
            ['Wins', profile.wins, 'text-emerald-400'],
            ['Win %', `${profile.winRate}%`, 'text-ivory-50'],
          ].map(([label, val, cls]) => (
            <div key={String(label)} className="rounded-xl border border-table-700 bg-table-950/70 px-3 py-2.5">
              <div className={`font-mono text-lg font-bold tabular-nums ${cls}`}>{val}</div>
              <div className="text-[10px] uppercase text-ivory-200/55">{label}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Profile customization & Cosmetics (own profile) */}
        <div className="space-y-6 lg:col-span-5">
          {isOwn && (
            <form onSubmit={handleSave} className="space-y-4 rounded-2xl border border-table-700 bg-table-900 p-5">
              <h2 className="flex items-center gap-2 font-display text-lg font-bold text-ivory-50">
                <Shield className="h-4 w-4 text-brass-400" />
                Player Identity
              </h2>
              <div>
                <label className="text-xs text-ivory-200/75">Display Name</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  minLength={3}
                  maxLength={24}
                  className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2 text-sm text-ivory-50"
                />
              </div>
              <div>
                <label className="text-xs text-ivory-200/75">Default Matchmaking Region</label>
                <select
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-table-700 bg-table-950 px-3 py-2 text-sm text-ivory-50"
                >
                  {REGIONS.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-ivory-200/75">Preferred Token</label>
                <div className="mt-1.5 grid grid-cols-4 gap-2">
                  {AVAILABLE_TOKENS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setToken(t.id)}
                      className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-[10px] ${
                        token === t.id
                          ? 'border-brass-400 bg-brass-500/20 text-ivory-50'
                          : 'border-table-700 bg-table-950 text-ivory-200/70'
                      }`}
                    >
                      <TokenIcon token={t.id} color={t.color} size={22} />
                      <span>{t.id}</span>
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brass-500 py-2.5 text-sm font-bold text-table-950 hover:bg-brass-400"
              >
                <Save className="h-4 w-4" /> {saving ? 'Saving...' : 'Save Preferences'}
              </button>
            </form>
          )}

          {/* Unlockable Board Themes (Zero Pay-to-Win) */}
          <div className="space-y-3 rounded-2xl border border-table-700 bg-table-900 p-5">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-ivory-50">
              <Palette className="h-4 w-4 text-brass-400" />
              Cosmetic Board Themes
            </h2>
            <div className="space-y-2">
              {BOARD_THEMES.map((theme) => {
                const unlocked = profile.unlockedCosmetics.includes(theme.id);
                const selected = boardTheme === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    disabled={!unlocked || !isOwn}
                    onClick={() => setBoardTheme(theme.id)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                      selected
                        ? 'border-brass-400 bg-brass-500/20 text-ivory-50'
                        : 'border-table-700 bg-table-950/60 text-ivory-200/80'
                    } disabled:opacity-45`}
                  >
                    <span className="font-semibold">{theme.name}</span>
                    <span className="text-[10px] text-brass-300">
                      {selected ? 'Equipped' : unlocked ? 'Unlocked' : theme.unlockHint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Achievements & Match History */}
        <div className="space-y-6 lg:col-span-7">
          <div className="rounded-2xl border border-table-700 bg-table-900 p-5">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-ivory-50">
              <Award className="h-4 w-4 text-brass-400" />
              Achievements ({profile.achievements.length}/{Object.keys(ACHIEVEMENT_META).length})
            </h2>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              {Object.entries(ACHIEVEMENT_META).map(([key, meta]) => {
                const earned = profile.achievements.includes(key);
                return (
                  <div
                    key={key}
                    className={`rounded-xl border p-3 text-xs ${
                      earned
                        ? 'border-emerald-500/40 bg-emerald-950/35 text-ivory-50'
                        : 'border-table-800 bg-table-950/50 text-ivory-200/45'
                    }`}
                  >
                    <div className="font-bold">{meta.title}</div>
                    <p className="mt-0.5 text-[11px] opacity-80">{meta.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-table-700 bg-table-900 p-5">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-ivory-50">
              <Trophy className="h-4 w-4 text-brass-400" />
              Match History
            </h2>
            {history.length === 0 ? (
              <p className="mt-3 text-xs text-ivory-200/55">No matches played yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-table-700 text-[11px] uppercase text-ivory-200/55">
                    <tr>
                      <th className="py-2 pr-3">Mode</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Winner</th>
                      <th className="py-2 text-right">Turns</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-table-800">
                    {history.map((m) => (
                      <tr key={m.id}>
                        <td className="py-2.5 pr-3 capitalize">{m.mode.replace('_', ' ')}</td>
                        <td className="py-2.5 pr-3">
                          {m.status === 'active' ? (
                            <Link to={`/match/${m.id}`} className="font-bold text-emerald-400 hover:underline">
                              In Progress
                            </Link>
                          ) : (
                            <span className="text-ivory-200/70">Completed</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 font-semibold text-brass-300">
                          {m.winnerName ?? (m.status === 'completed' ? 'AI' : '—')}
                        </td>
                        <td className="py-2.5 text-right font-mono">{m.turnCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
