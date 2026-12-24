import { Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '@krikbuzz/shared';

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  currentUserId?: string | null;
}

export function LeaderboardPanel({ entries, currentUserId }: LeaderboardPanelProps) {
  return (
    <div className="rounded-lg border border-pitch-800 bg-pitch-900/40 p-3.5">
      <div className="mb-2.5 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <h2 className="text-sm font-bold text-white">Leaderboard</h2>
        </div>
        <span className="text-[11px] text-zinc-500">Top predictors</span>
      </div>

      {entries.length === 0 ? (
        <p className="py-4 text-center text-xs text-zinc-500">
          No scored predictions yet. Complete an over to climb the board.
        </p>
      ) : (
        <ol className="divide-y divide-pitch-800/70 text-xs tabular-nums" aria-label="Prediction leaderboard">
          {entries.map((entry) => {
            const isMe = currentUserId === entry.user_id;
            return (
              <li
                key={entry.user_id}
                className={`flex items-center justify-between gap-2 py-2 ${
                  isMe ? 'rounded bg-turf-900/25 px-2 -mx-2' : ''
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[11px] font-bold ${
                      entry.rank === 1
                        ? 'bg-amber-500/20 text-amber-300'
                        : entry.rank === 2
                          ? 'bg-zinc-400/20 text-zinc-200'
                          : entry.rank === 3
                            ? 'bg-orange-500/20 text-orange-300'
                            : 'bg-pitch-800 text-zinc-400'
                    }`}
                  >
                    {entry.rank}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-medium text-zinc-100">
                      {entry.name} {isMe && <span className="text-[10px] text-turf-400">(you)</span>}
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      {entry.predictions_count} pred · {entry.exact_hits} exact
                    </div>
                  </div>
                </div>
                <span className="font-mono text-sm font-bold text-turf-400">
                  {entry.total_points}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
