import { AlertCircle, Loader2, Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '@krikbuzz/shared';

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  currentUserId?: string | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

function getRankBadgeClass(rank: number): string {
  if (rank === 1) return 'bg-amber-500/20 text-amber-300 border border-amber-500/40';
  if (rank === 2) return 'bg-zinc-400/15 text-zinc-200 border border-zinc-400/30';
  if (rank === 3) return 'bg-orange-500/15 text-orange-300 border border-orange-500/30';
  return 'bg-white/[0.05] text-zinc-400 border border-transparent';
}

export function LeaderboardPanel({
  entries,
  currentUserId,
  loading = false,
  error = null,
  onRetry,
}: LeaderboardPanelProps) {
  const myEntry = currentUserId ? entries.find((e) => e.user_id === currentUserId) : undefined;

  return (
    <section aria-label="Prediction leaderboard" className="border-b border-white/10 pb-1.5">
      <div className="flex items-center justify-between px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <Trophy className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
          <h2 className="text-[11px] font-bold uppercase tracking-wider text-zinc-200">
            Leaderboard
          </h2>
        </div>
        {myEntry ? (
          <span className="font-mono text-[10px] font-semibold text-turf-400">
            Your rank #{myEntry.rank}
          </span>
        ) : (
          <span className="text-[10px] text-zinc-500">Top predictors</span>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-zinc-400">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-turf-400" aria-hidden="true" />
          <span>Loading standings…</span>
        </div>
      ) : error ? (
        <div role="alert" className="px-3 py-4 text-center text-xs text-red-300">
          <AlertCircle className="mx-auto mb-1 h-4 w-4 text-red-400" aria-hidden="true" />
          <p>{error}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-2 rounded border border-white/15 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/[0.06] focus:outline-none focus:ring-2 focus:ring-turf-400"
            >
              Retry
            </button>
          )}
        </div>
      ) : entries.length === 0 ? (
        <p className="px-3 py-5 text-center text-xs text-zinc-500">
          No scored predictions yet. Complete an over to join the standings.
        </p>
      ) : (
        <ol className="max-h-36 divide-y divide-white/[0.06] overflow-y-auto text-xs tabular-nums lg:max-h-[96px]">
          {entries.map((entry) => {
            const isMe = currentUserId === entry.user_id;
            return (
              <li
                key={entry.user_id}
                className={`flex items-center justify-between gap-2 px-3 py-2 lg:py-1.5 ${
                  isMe
                    ? 'border-l-2 border-l-turf-400 bg-turf-900/20'
                    : entry.rank === 1
                      ? 'border-l-2 border-l-amber-400/70 bg-amber-500/[0.03]'
                      : 'border-l-2 border-l-transparent'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[10px] font-bold ${getRankBadgeClass(entry.rank)}`}
                  >
                    {entry.rank}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-zinc-100">
                      {entry.name}
                      {isMe && <span className="ml-1 text-[10px] font-normal text-turf-400">(you)</span>}
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      {entry.predictions_count} pred · {entry.exact_hits} exact
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <span className="font-mono text-sm font-bold text-turf-400">
                    {entry.total_points}
                  </span>
                  <span className="ml-0.5 text-[10px] text-zinc-500">pts</span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
