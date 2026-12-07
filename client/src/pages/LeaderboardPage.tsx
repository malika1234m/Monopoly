import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Trophy } from 'lucide-react';
import { fetchLeaderboard, type LeaderboardRow } from '../lib/api';
import { TokenIcon } from '../components/BrandAndTokens';

export function LeaderboardPage() {
  const [period, setPeriod] = useState<'weekly' | 'monthly' | 'all_time'>('all_time');
  const [entries, setEntries] = useState<LeaderboardRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetchLeaderboard(period, 50)
      .then((res) => setEntries(res.entries))
      .catch(() => setEntries([]))
      .finally(() => setLoading(false));
  }, [period]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-brass-400">
            Worldwide Standings
          </p>
          <h1 className="mt-1 font-display text-3xl font-bold text-ivory-50">
            Global Leaderboard
          </h1>
        </div>

        <div className="inline-flex rounded-xl border border-table-700 bg-table-900 p-1 text-xs font-semibold">
          {(
            [
              ['weekly', 'Weekly'],
              ['monthly', 'Monthly'],
              ['all_time', 'All-Time'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setPeriod(id)}
              className={`rounded-lg px-4 py-2 transition ${
                period === id
                  ? 'bg-brass-500 text-table-950'
                  : 'text-ivory-200/70 hover:text-ivory-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-table-700 bg-table-900 shadow-panel">
        {loading ? (
          <div className="py-16 text-center text-sm text-ivory-200/60">Loading rankings...</div>
        ) : entries.length === 0 ? (
          <div className="py-16 text-center">
            <Trophy className="mx-auto h-10 w-10 text-brass-400/50" />
            <p className="mt-3 font-display text-lg font-bold text-ivory-50">
              No ranked matches in this period yet
            </p>
            <p className="mt-1 text-xs text-ivory-200/65">
              Enter the global queue and finish a match to claim your spot.
            </p>
            <Link
              to="/lobby"
              className="mt-5 inline-block rounded-xl bg-brass-500 px-5 py-2.5 text-sm font-bold text-table-950"
            >
              Play Online Now
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-table-700 bg-table-950/60 text-xs uppercase tracking-wider text-ivory-200/60">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Player</th>
                  <th className="px-4 py-3 text-right">ELO</th>
                  <th className="px-4 py-3 text-right">Level</th>
                  <th className="px-4 py-3 text-right">Matches</th>
                  <th className="px-4 py-3 text-right">W – L</th>
                  <th className="px-4 py-3 text-right">Win %</th>
                  <th className="px-4 py-3 text-right">Total Worth</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-table-800">
                {entries.map((row) => (
                  <tr key={row.userId} className="transition hover:bg-table-850/60">
                    <td className="px-4 py-3 font-mono font-bold text-brass-400">#{row.rank}</td>
                    <td className="px-4 py-3">
                      <Link
                        to={`/profile/${row.userId}`}
                        className="inline-flex items-center gap-2.5 font-semibold text-ivory-50 hover:text-brass-300"
                      >
                        <TokenIcon token={row.avatar} size={24} />
                        <span>{row.username}</span>
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-brass-300 tabular-nums">
                      {row.eloRating}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-ivory-200/80">
                      Lv.{row.level}
                    </td>
                    <td className="px-4 py-3 text-right font-mono">{row.gamesPlayed}</td>
                    <td className="px-4 py-3 text-right font-mono">
                      <span className="text-emerald-400">{row.wins}</span> –{' '}
                      <span className="text-rose-300">{row.losses}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{row.winRate}%</td>
                    <td className="px-4 py-3 text-right font-mono text-emerald-400 tabular-nums">
                      ${row.totalNetWorth.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
