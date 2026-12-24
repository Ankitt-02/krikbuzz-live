import { Sparkles } from 'lucide-react';
import type { BallRecord, InningsScoreboard } from '@krikbuzz/shared';

interface BallFeedProps {
  balls: BallRecord[];
  innings: InningsScoreboard[];
}

function getEventPillClass(ball: BallRecord): string {
  if (ball.is_wicket) return 'bg-red-600 text-white';
  if (ball.batter_runs === 6) return 'bg-turf-600 text-white';
  if (ball.batter_runs === 4) return 'bg-amber-500 text-zinc-950';
  if (ball.extra_type !== 'none') return 'bg-sky-700 text-white';
  return 'bg-pitch-800 text-zinc-200';
}

export function BallFeed({ balls, innings }: BallFeedProps) {
  const summaries = innings.filter((i) => i.summary && i.summary.length > 0);

  return (
    <div className="space-y-4">
      {summaries.map((inn) => (
        <div
          key={`summary-${inn.inningsNumber}`}
          className="rounded-lg border border-turf-800/70 bg-turf-900/25 p-3"
        >
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-turf-400">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Innings {inn.inningsNumber} Highlights — {inn.battingTeam}</span>
          </div>
          <ul className="space-y-1 text-xs text-zinc-200">
            {inn.summary?.map((line, idx) => (
              <li key={idx} className="leading-relaxed">• {line}</li>
            ))}
          </ul>
        </div>
      ))}

      {balls.length === 0 ? (
        <div className="rounded-lg border border-pitch-800 bg-pitch-900/60 p-8 text-center">
          <p className="text-sm font-medium text-zinc-300">No deliveries yet</p>
          <p className="mt-1 text-xs text-zinc-500">
            Live ball-by-ball updates will appear here automatically.
          </p>
        </div>
      ) : (
        <ol className="divide-y divide-pitch-800/80 rounded-lg border border-pitch-800 bg-pitch-900/40" aria-label="Ball by ball commentary feed">
          {balls.map((ball) => (
            <li
              key={ball.seq}
              className="flex items-start gap-3 px-3.5 py-3 transition hover:bg-pitch-900/80"
            >
              <div className="flex flex-col items-center gap-1 pt-0.5 w-11 shrink-0">
                <span className="font-mono text-[11px] font-semibold text-zinc-400 tabular-nums">
                  {ball.over_number - 1}.{ball.ball_number}
                </span>
                <span
                  className={`inline-flex h-6 min-w-[1.75rem] items-center justify-center rounded px-1 font-mono text-[11px] font-bold ${getEventPillClass(ball)}`}
                >
                  {ball.event_label}
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-zinc-100">
                    {ball.bowler_name} <span className="font-normal text-zinc-500">to</span> {ball.striker_name}
                  </span>
                  <span className="font-mono text-[10px] text-zinc-500">
                    #{ball.seq}
                  </span>
                </div>
                {ball.commentary ? (
                  <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                    {ball.commentary}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-zinc-500">
                    {ball.is_wicket
                      ? `Wicket! ${ball.dismissed_batter ?? ball.striker_name} (${ball.wicket_type ?? 'out'})`
                      : ball.extra_type !== 'none'
                        ? `${ball.runs} run${ball.runs === 1 ? '' : 's'} (${ball.extra_type})`
                        : ball.batter_runs === 0
                          ? 'No run scored on this delivery.'
                          : `${ball.batter_runs} run${ball.batter_runs === 1 ? '' : 's'} scored.`}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
