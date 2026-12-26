import { Clock, MapPin, Trophy, Zap } from 'lucide-react';
import type { BallRecord, BattingPhase, MatchScoreboard } from '@krikbuzz/shared';

interface ScoreboardBannerProps {
  scoreboard: MatchScoreboard;
  lastBallFlash: number;
}

const PHASE_META: Record<BattingPhase, { label: string; badgeClass: string }> = {
  powerplay: {
    label: 'POWERPLAY',
    badgeClass: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  },
  middle: {
    label: 'MIDDLE',
    badgeClass: 'border-turf-600/40 bg-turf-900/50 text-turf-300',
  },
  death: {
    label: 'DEATH',
    badgeClass: 'border-red-500/40 bg-red-950/60 text-red-300',
  },
};

function getBallBadgeClass(ball: BallRecord): string {
  if (ball.is_wicket) return 'bg-red-600 text-white border-red-500';
  if (ball.batter_runs === 6) return 'bg-turf-600 text-white border-turf-400';
  if (ball.batter_runs === 4) return 'bg-amber-500 text-zinc-950 border-amber-400';
  if (ball.extra_type === 'noball') return 'bg-indigo-700 text-white border-indigo-500';
  if (ball.extra_type === 'wide') return 'bg-sky-700 text-white border-sky-500';
  if (ball.extra_type !== 'none') return 'bg-slate-700 text-zinc-100 border-slate-500';
  if (ball.runs === 0) return 'bg-pitch-850 text-zinc-400 border-white/10';
  return 'bg-pitch-800 text-zinc-100 border-white/15';
}

function getTeamShort(teamName: string, match: MatchScoreboard['match']): string {
  if (teamName === match.team_a) return match.team_a_short;
  if (teamName === match.team_b) return match.team_b_short;
  return teamName.slice(0, 3).toUpperCase();
}

export function ScoreboardBanner({ scoreboard, lastBallFlash }: ScoreboardBannerProps) {
  const { match, activeInnings, innings, recentBalls } = scoreboard;
  const firstInnings = innings.find((i) => i.inningsNumber === 1);
  const secondInnings = innings.find((i) => i.inningsNumber === 2);
  const latestBall = recentBalls[0] ?? null;

  const isInningsBreak = match.status === 'innings_break' && firstInnings;
  const ballsRemaining = activeInnings
    ? Math.max(0, match.overs_per_innings * 6 - activeInnings.legalBalls)
    : 0;

  const findActiveBatter = (name: string | null) =>
    name ? activeInnings?.batters.find((b) => b.name === name && !b.isOut) ?? null : null;

  const strikerBatter = activeInnings ? findActiveBatter(activeInnings.currentStriker) : null;
  const nonStrikerBatter = activeInnings ? findActiveBatter(activeInnings.currentNonStriker) : null;
  const currentBowler = latestBall
    ? activeInnings?.bowlers.find((bw) => bw.name === latestBall.bowler_name)
    : undefined;

  const phaseInfo = activeInnings ? PHASE_META[activeInnings.phase ?? 'powerplay'] : null;

  return (
    <section
      aria-label="Live Match Scoreboard"
      className="border-b border-white/10 bg-pitch-900"
    >
      {/* Top Broadcast Context Strip */}
      <div className="border-b border-white/5 bg-pitch-950/60">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-1.5 text-[11px] sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 font-bold uppercase tracking-wider text-turf-400">
              {match.format}
            </span>
            <span className="truncate font-medium text-zinc-200">
              {match.team_a_short} vs {match.team_b_short}
            </span>
            <span className="hidden items-center gap-1 text-zinc-400 md:inline-flex">
              <MapPin className="h-3 w-3" aria-hidden="true" />
              {match.venue}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2 tabular-nums">
            {match.status === 'live' && phaseInfo && (
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${phaseInfo.badgeClass}`}
              >
                {phaseInfo.label}
              </span>
            )}
            {activeInnings?.isFreeHit && match.status === 'live' && (
              <span
                role="status"
                aria-label="Next delivery is a free hit"
                className="inline-flex items-center gap-1 rounded border border-amber-400/70 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-200"
              >
                <Zap className="h-2.5 w-2.5" aria-hidden="true" />
                Free Hit
              </span>
            )}
            <span className="font-mono text-[10px] text-zinc-400">
              {match.is_demo ? `Sim · C${match.cycle_number}` : `Inns ${match.current_innings}`}
            </span>
          </div>
        </div>
      </div>

      {/* Dedicated Innings Break Transition Band */}
      {isInningsBreak ? (
        <div
          key={lastBallFlash}
          role="status"
          aria-live="polite"
          className="mx-auto max-w-7xl px-3 py-4 sm:px-4 sm:py-5"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Innings Break</span>
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular-nums">
                <span className="text-base font-bold text-zinc-100 sm:text-lg">
                  {firstInnings.battingTeam}
                </span>
                <span className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                  {firstInnings.totalRuns}/{firstInnings.wickets}
                </span>
                <span className="text-sm font-medium text-zinc-400">
                  ({firstInnings.overs} / {match.overs_per_innings})
                </span>
              </div>
            </div>

            <div className="flex items-baseline gap-2 border-t border-white/10 pt-2 text-xs sm:border-t-0 sm:pt-0 sm:text-right tabular-nums">
              <span className="text-zinc-400">
                Target for <strong className="text-zinc-100">{secondInnings?.battingTeam ?? match.team_b}</strong>:
              </span>
              <span className="text-2xl font-extrabold text-turf-400">
                {secondInnings?.targetRuns ?? firstInnings.totalRuns + 1}
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div
          key={lastBallFlash}
          className="mx-auto max-w-7xl animate-score-flash px-3 py-3 sm:px-4 sm:py-4"
        >
          {activeInnings ? (
            <>
              {/* Primary Score Row */}
              <div className="flex flex-col gap-2.5 md:flex-row md:items-end md:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 tabular-nums">
                    <span className="rounded bg-pitch-800 px-2 py-0.5 text-xs font-extrabold tracking-wider text-turf-400 sm:text-sm">
                      {getTeamShort(activeInnings.battingTeam, match)}
                    </span>
                    <span className="text-3xl font-extrabold leading-none tracking-tight text-white sm:text-5xl">
                      {activeInnings.totalRuns}/{activeInnings.wickets}
                    </span>
                    <span className="text-base font-semibold text-zinc-300 sm:text-xl">
                      ({activeInnings.overs}
                      <span className="text-xs font-normal text-zinc-400 sm:text-sm">
                        /{match.overs_per_innings}
                      </span>)
                    </span>
                    {match.current_innings === 2 && firstInnings && (
                      <span className="text-[11px] text-zinc-400 sm:text-xs">
                        {getTeamShort(firstInnings.battingTeam, match)} {firstInnings.totalRuns}/{firstInnings.wickets}
                      </span>
                    )}
                  </div>

                  {/* Secondary Match Rates Row */}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-zinc-300 sm:text-xs tabular-nums">
                    <span>
                      CRR <strong className="font-semibold text-white">{activeInnings.runRate.toFixed(2)}</strong>
                    </span>
                    <span>
                      Ext <strong className="font-semibold text-white">{activeInnings.extras}</strong>
                    </span>
                    {activeInnings.targetRuns !== null && (
                      <span>
                        Tgt <strong className="font-semibold text-amber-300">{activeInnings.targetRuns}</strong>
                      </span>
                    )}
                    {activeInnings.requiredRuns !== null && activeInnings.requiredRunRate !== null && (
                      <span>
                        Need <strong className="font-semibold text-turf-400">{activeInnings.requiredRuns}</strong> off{' '}
                        <strong className="font-semibold text-white">{ballsRemaining}</strong> · RRR{' '}
                        <strong className="font-semibold text-white">{activeInnings.requiredRunRate.toFixed(2)}</strong>
                      </span>
                    )}
                  </div>
                </div>

                {/* This Over Delivery Strip */}
                <div className="flex items-center gap-2 md:flex-col md:items-end md:gap-1">
                  <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Over
                  </span>
                  <div
                    className="flex flex-wrap items-center gap-1"
                    role="list"
                    aria-label="Current over deliveries"
                  >
                    {activeInnings.currentOverBalls.length === 0 ? (
                      <span className="text-[11px] text-zinc-500">New over</span>
                    ) : (
                      activeInnings.currentOverBalls.map((ball) => (
                        <span
                          key={ball.seq}
                          role="listitem"
                          aria-label={`Ball ${ball.event_label}`}
                          className={`inline-flex h-6 min-w-[1.5rem] items-center justify-center rounded-full border px-1 font-mono text-[10px] font-bold sm:h-7 sm:min-w-[1.75rem] sm:text-xs ${getBallBadgeClass(ball)}`}
                        >
                          {ball.event_label}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Match Winner Banner */}
              {match.winner_text && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-white/10 pt-2 text-xs font-semibold text-turf-300">
                  <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                  <span>{match.winner_text}</span>
                  {match.is_demo && (
                    <span className="ml-auto text-[11px] font-normal text-zinc-400">
                      Next demo match starts shortly
                    </span>
                  )}
                </div>
              )}

              {/* Compact Hairline Batting & Bowling Strip */}
              {(strikerBatter || nonStrikerBatter || currentBowler) && activeInnings.status === 'in_progress' && (
                <div className="mt-2.5 border-t border-white/10 pt-2 text-[11px] sm:text-xs tabular-nums">
                  <div className="flex flex-col gap-1.5 md:flex-row md:items-center md:justify-between md:gap-4">
                    {/* Batters: compact 2-column row on mobile */}
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 md:flex md:items-center md:gap-5">
                      {[
                        { batter: strikerBatter, isStriker: true },
                        { batter: nonStrikerBatter, isStriker: false },
                      ].map(({ batter, isStriker }, slot) =>
                        batter ? (
                          <div
                            key={batter.name}
                            className="flex min-w-0 items-center justify-between gap-1.5 md:justify-start md:gap-2"
                          >
                            <span className="truncate font-semibold text-zinc-100">
                              {batter.name}
                              {isStriker && (
                                <span className="ml-0.5 text-turf-400" aria-label="on strike">
                                  *
                                </span>
                              )}
                            </span>
                            <span className="shrink-0 text-zinc-400">
                              <strong className="font-bold text-white">{batter.runs}</strong>
                              <span className="text-[10px] sm:text-[11px]">({batter.balls})</span>
                            </span>
                          </div>
                        ) : activeInnings.wickets < 10 ? (
                          <span
                            key={`incoming-${slot}`}
                            className="truncate italic text-zinc-500"
                          >
                            New batter…
                          </span>
                        ) : null
                      )}
                    </div>

                    {/* Bowler directly below on mobile, right-aligned on desktop */}
                    {currentBowler && (
                      <div className="flex items-center justify-between gap-2 border-t border-white/5 pt-1 text-zinc-300 md:border-t-0 md:pt-0">
                        <span className="truncate">
                          <span className="text-zinc-500">Bowl </span>
                          <strong className="font-semibold text-zinc-100">{currentBowler.name}</strong>
                        </span>
                        <span className="shrink-0 text-zinc-400">
                          <strong className="font-bold text-white">
                            {currentBowler.wickets}/{currentBowler.runsConceded}
                          </strong>{' '}
                          ({currentBowler.overs})
                          <span className="ml-2 text-zinc-400">
                            Ec {currentBowler.economy.toFixed(1)}
                          </span>
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-zinc-400">Waiting for first delivery…</p>
          )}
        </div>
      )}
    </section>
  );
}
