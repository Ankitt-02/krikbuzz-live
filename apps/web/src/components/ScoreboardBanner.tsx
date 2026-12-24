import { MapPin, Trophy } from 'lucide-react';
import type { BallRecord, MatchScoreboard } from '@krikbuzz/shared';

interface ScoreboardBannerProps {
  scoreboard: MatchScoreboard;
  lastBallFlash: number;
}

function getBallBadgeClass(ball: BallRecord): string {
  if (ball.is_wicket) return 'bg-red-600 text-white border-red-500';
  if (ball.batter_runs === 6) return 'bg-turf-600 text-white border-turf-400';
  if (ball.batter_runs === 4) return 'bg-amber-500 text-zinc-950 border-amber-400';
  if (ball.extra_type !== 'none') return 'bg-sky-900/80 text-sky-200 border-sky-700';
  if (ball.runs === 0) return 'bg-pitch-800 text-zinc-400 border-pitch-700';
  return 'bg-pitch-800 text-zinc-100 border-pitch-700';
}

export function ScoreboardBanner({ scoreboard, lastBallFlash }: ScoreboardBannerProps) {
  const { match, activeInnings, innings, recentBalls } = scoreboard;
  const firstInnings = innings.find((i) => i.inningsNumber === 1);
  const latestBall = recentBalls[0] ?? null;

  const activeBatters = activeInnings
    ? activeInnings.batters.filter((b) => !b.isOut)
    : [];
  const strikerName = latestBall?.striker_name;
  const currentBowler = latestBall
    ? activeInnings?.bowlers.find((bw) => bw.name === latestBall.bowler_name)
    : undefined;

  return (
    <section
      aria-label="Live Match Scoreboard"
      className="border-b border-pitch-800 bg-gradient-to-b from-pitch-900 to-pitch-950"
    >
      <div
        key={lastBallFlash}
        className="mx-auto max-w-7xl px-4 py-4 animate-score-flash sm:py-5"
      >
        {/* Match Meta Row */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-pitch-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-turf-400">
              {match.format}
            </span>
            <span className="font-medium text-zinc-200">{match.title}</span>
            <span className="hidden items-center gap-1 text-zinc-500 sm:inline-flex">
              <MapPin className="h-3 w-3" aria-hidden="true" />
              {match.venue}
            </span>
          </div>
          <span className="font-mono text-[11px] text-zinc-500">
            Innings {match.current_innings} · Cycle {match.cycle_number}
          </span>
        </div>

        {/* Score Hierarchy */}
        {activeInnings ? (
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <div className="flex items-baseline gap-3">
                <span className="text-sm font-semibold uppercase tracking-wider text-turf-400 sm:text-base">
                  {activeInnings.battingTeam}
                </span>
                {match.current_innings === 2 && firstInnings && (
                  <span className="text-xs text-zinc-400 tabular-nums">
                    vs {firstInnings.battingTeam} {firstInnings.totalRuns}/{firstInnings.wickets} ({firstInnings.overs})
                  </span>
                )}
              </div>

              <div className="mt-1 flex items-baseline gap-3 tabular-nums">
                <span className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
                  {activeInnings.totalRuns}/{activeInnings.wickets}
                </span>
                <span className="text-lg font-semibold text-zinc-300 sm:text-xl">
                  ({activeInnings.overs} <span className="text-sm font-normal text-zinc-500">/ {match.overs_per_innings}</span>)
                </span>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-300 tabular-nums">
                <span>
                  CRR <strong className="font-semibold text-white">{activeInnings.runRate.toFixed(2)}</strong>
                </span>
                <span>
                  Extras <strong className="font-semibold text-white">{activeInnings.extras}</strong>
                </span>
                {activeInnings.targetRuns !== null && (
                  <span>
                    Target <strong className="font-semibold text-amber-300">{activeInnings.targetRuns}</strong>
                  </span>
                )}
                {activeInnings.requiredRuns !== null && activeInnings.requiredRunRate !== null && (
                  <span>
                    Need <strong className="font-semibold text-turf-400">{activeInnings.requiredRuns}</strong> · RRR{' '}
                    <strong className="font-semibold text-white">{activeInnings.requiredRunRate.toFixed(2)}</strong>
                  </span>
                )}
              </div>
            </div>

            {/* Current Over Strip */}
            <div className="flex flex-col gap-2 md:items-end">
              <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                This Over
              </span>
              <div className="flex flex-wrap items-center gap-1.5" role="list" aria-label="Current over deliveries">
                {activeInnings.currentOverBalls.length === 0 ? (
                  <span className="text-xs text-zinc-500">New over about to begin</span>
                ) : (
                  activeInnings.currentOverBalls.map((ball) => (
                    <span
                      key={ball.seq}
                      role="listitem"
                      aria-label={`Ball ${ball.event_label}`}
                      className={`inline-flex h-8 min-w-[2rem] items-center justify-center rounded-full border px-1.5 font-mono text-xs font-bold ${getBallBadgeClass(ball)}`}
                    >
                      {ball.event_label}
                    </span>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-zinc-400">Waiting for first delivery…</p>
        )}

        {/* Match Winner Banner */}
        {match.winner_text && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-turf-700/60 bg-turf-900/50 px-3 py-2 text-xs font-semibold text-turf-300">
            <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span>{match.winner_text}</span>
            {match.is_demo && (
              <span className="ml-auto text-[11px] font-normal text-zinc-400">
                Next match cycle starts shortly
              </span>
            )}
          </div>
        )}

        {/* On-Crease Players Mini-Bar */}
        {(activeBatters.length > 0 || currentBowler) && (
          <div className="mt-4 grid grid-cols-1 gap-2 border-t border-pitch-800/80 pt-3 text-xs sm:grid-cols-3">
            {activeBatters.slice(-2).map((batter) => {
              const onStrike = batter.name === strikerName;
              return (
                <div
                  key={batter.name}
                  className="flex items-center justify-between rounded bg-pitch-900/70 px-2.5 py-1.5 tabular-nums"
                >
                  <span className="truncate font-medium text-zinc-100">
                    {batter.name}
                    {onStrike && <span className="ml-1 text-turf-400" aria-label="on strike">*</span>}
                  </span>
                  <span className="ml-2 shrink-0 text-zinc-400">
                    <strong className="text-white">{batter.runs}</strong> ({batter.balls})
                  </span>
                </div>
              );
            })}
            {currentBowler && (
              <div className="flex items-center justify-between rounded bg-pitch-900/70 px-2.5 py-1.5 tabular-nums">
                <span className="truncate font-medium text-zinc-300">
                  Bowl: <span className="text-zinc-100">{currentBowler.name}</span>
                </span>
                <span className="ml-2 shrink-0 text-zinc-400">
                  <strong className="text-white">
                    {currentBowler.wickets}/{currentBowler.runsConceded}
                  </strong>{' '}
                  ({currentBowler.overs})
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
