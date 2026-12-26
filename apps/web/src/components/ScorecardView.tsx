import { Fragment } from 'react';
import { Clock, Target, Trophy } from 'lucide-react';
import {
  buildChaseSummary,
  type ChaseSummary,
  type InningsScoreboard,
  type MatchRecord,
} from '@krikbuzz/shared';

interface ScorecardViewProps {
  match: MatchRecord;
  innings: InningsScoreboard[];
}

function CricketBatIcon() {
  return (
    <span
      role="img"
      aria-label="On strike"
      title="On strike"
      className="mr-1.5 inline-flex shrink-0 items-center text-turf-400"
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-3.5 w-3.5"
        aria-hidden="true"
      >
        <path
          d="M14.7 3.3a1 1 0 0 1 1.4 0l4.6 4.6a1 1 0 0 1 0 1.4l-9.2 9.2a1.5 1.5 0 0 1-2.1 0l-3.9-3.9a1.5 1.5 0 0 1 0-2.1l9.2-9.2Z"
          fill="currentColor"
          fillOpacity="0.22"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M7.6 16.4 3.5 20.5"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <path
          d="M12.5 5.5 18.5 11.5"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeOpacity="0.7"
        />
      </svg>
    </span>
  );
}

function ChaseSummaryBand({ summary }: { summary: ChaseSummary }) {
  if (summary.kind === 'innings_break') {
    return (
      <section
        aria-label="Second innings target summary"
        className="border-y border-amber-500/30 bg-amber-950/25 px-3 py-2.5 tabular-nums"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Clock className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
              Innings Break
            </span>
          </div>
          <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-xs font-extrabold text-amber-200">
            Target {summary.targetRuns}
          </span>
        </div>
        <p className="mt-1.5 text-xs font-semibold text-zinc-100">
          {summary.chasingTeam} need{' '}
          <strong className="text-turf-400">{summary.targetRuns}</strong>{' '}
          {summary.targetRuns === 1 ? 'run' : 'runs'} from{' '}
          <strong className="text-white">{summary.totalBalls}</strong> balls to win.
        </p>
      </section>
    );
  }

  if (summary.kind === 'completed') {
    return (
      <section
        aria-label="Match result summary"
        className={`border-y px-3 py-2.5 tabular-nums ${
          summary.isTie
            ? 'border-amber-500/40 bg-amber-950/30'
            : 'border-turf-600/50 bg-turf-950/40'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Trophy
              className={`h-4 w-4 shrink-0 ${summary.isTie ? 'text-amber-300' : 'text-turf-400'}`}
              aria-hidden="true"
            />
            <span
              className={`text-xs font-extrabold tracking-wide ${
                summary.isTie ? 'text-amber-200' : 'text-turf-300'
              }`}
            >
              {summary.label}
            </span>
          </div>
          {summary.targetRuns !== null && (
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Target {summary.targetRuns}
            </span>
          )}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Second innings run chase summary"
      className="border-y border-turf-600/40 bg-pitch-900 px-3 py-2.5 tabular-nums"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-turf-400">
          <Target className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Run Chase</span>
        </div>
        <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-200">
          Target {summary.targetRuns}
        </span>
      </div>

      <p className="mt-1 text-xs font-bold text-white sm:text-sm">
        {summary.chasingTeam} need{' '}
        <span className="text-turf-400">{summary.runsRequired}</span>{' '}
        {summary.runsRequired === 1 ? 'run' : 'runs'} from{' '}
        <span className="text-amber-200">{summary.ballsRemaining}</span>{' '}
        {summary.ballsRemaining === 1 ? 'ball' : 'balls'} to win.
      </p>

      <div className="mt-2 grid grid-cols-4 gap-2 border-t border-white/[0.08] pt-2 text-[11px]">
        <div>
          <span className="block text-[10px] uppercase tracking-wider text-zinc-500">Score</span>
          <strong className="font-mono font-bold text-zinc-100">
            {summary.currentRuns}/{summary.currentWickets}
          </strong>
        </div>
        <div>
          <span className="block text-[10px] uppercase tracking-wider text-zinc-500">Need</span>
          <strong className="font-mono font-bold text-turf-400">{summary.runsRequired}</strong>
        </div>
        <div>
          <span className="block text-[10px] uppercase tracking-wider text-zinc-500">Balls Left</span>
          <strong className="font-mono font-bold text-zinc-100">{summary.ballsRemaining}</strong>
        </div>
        <div className="text-right">
          <span className="block text-[10px] uppercase tracking-wider text-zinc-500">RRR</span>
          <strong className="font-mono font-bold text-amber-300">
            {summary.requiredRunRate.toFixed(2)}
          </strong>
        </div>
      </div>
    </section>
  );
}

export function ScorecardView({ match, innings }: ScorecardViewProps) {
  const orderedInnings = [...innings].sort((a, b) => a.inningsNumber - b.inningsNumber);

  if (orderedInnings.length === 0) {
    return (
      <div className="border-y border-white/10 py-10 text-center text-sm text-zinc-400">
        Scorecard will appear once the first ball is bowled.
      </div>
    );
  }

  const chaseSummary = buildChaseSummary(match, orderedInnings);
  const hasSecondInnings = orderedInnings.some((i) => i.inningsNumber === 2);

  return (
    <div className="space-y-4">
      {orderedInnings.map((inn) => {
        const isFirst = inn.inningsNumber === 1;
        const isInningsLive = match.status === 'live' && inn.status === 'in_progress';

        return (
          <Fragment key={inn.inningsNumber}>
            <section
              aria-label={`${inn.battingTeam} innings ${inn.inningsNumber} scorecard`}
              className={`border-y bg-pitch-900/30 ${
                isInningsLive ? 'border-turf-600/40' : 'border-white/10'
              }`}
            >
              <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-pitch-900 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate text-sm font-bold text-white">{inn.battingTeam}</h3>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                        isInningsLive
                          ? 'bg-turf-900/80 text-turf-300'
                          : 'bg-white/[0.06] text-zinc-400'
                      }`}
                    >
                      {isInningsLive ? 'Live' : 'Final'}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Innings {inn.inningsNumber} · Extras {inn.extras}
                  </p>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <span className="text-base font-extrabold text-turf-400">
                    {inn.totalRuns}/{inn.wickets}
                  </span>
                  <span className="ml-1.5 text-xs text-zinc-400">({inn.overs})</span>
                </div>
              </div>

              {/* Batting Table (contained horizontal scroll prevents page-level overflow) */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[360px] text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[10px] uppercase tracking-wider text-zinc-400">
                      <th className="px-3 py-2 font-semibold">Batter</th>
                      <th className="px-2 py-2 text-right font-semibold">R</th>
                      <th className="px-2 py-2 text-right font-semibold">B</th>
                      <th className="px-2 py-2 text-right font-semibold">4s</th>
                      <th className="px-2 py-2 text-right font-semibold">6s</th>
                      <th className="px-3 py-2 text-right font-semibold">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {inn.batters.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-4 text-center text-zinc-500">
                          No batting data yet
                        </td>
                      </tr>
                    ) : (
                      inn.batters.map((b) => {
                        const isActiveStriker =
                          isInningsLive && !b.isOut && inn.currentStriker === b.name;
                        const isAtCrease =
                          isInningsLive &&
                          !b.isOut &&
                          (inn.currentStriker === b.name || inn.currentNonStriker === b.name);

                        return (
                          <tr
                            key={b.name}
                            className={
                              isActiveStriker
                                ? 'bg-turf-900/20'
                                : isAtCrease
                                  ? 'bg-white/[0.02]'
                                  : 'hover:bg-white/[0.02]'
                            }
                          >
                            <td className="px-3 py-2">
                              <div className="flex items-center font-semibold text-zinc-100">
                                {isActiveStriker && <CricketBatIcon />}
                                <span className="truncate">{b.name}</span>
                                {isActiveStriker && (
                                  <span className="ml-0.5 text-turf-400" aria-hidden="true">
                                    *
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-zinc-400">
                                {b.isOut ? (b.dismissal ?? 'out') : isAtCrease ? 'batting' : 'not out'}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-right font-bold text-white">{b.runs}</td>
                            <td className="px-2 py-2 text-right text-zinc-300">{b.balls}</td>
                            <td className="px-2 py-2 text-right text-zinc-400">{b.fours}</td>
                            <td className="px-2 py-2 text-right text-zinc-400">{b.sixes}</td>
                            <td className="px-3 py-2 text-right text-zinc-300">
                              {b.strikeRate.toFixed(1)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Bowling Table (no invented maidens column) */}
              <div className="overflow-x-auto border-t border-white/10">
                <table className="w-full min-w-[320px] text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-pitch-950/40 text-[10px] uppercase tracking-wider text-zinc-400">
                      <th className="px-3 py-2 font-semibold">Bowler</th>
                      <th className="px-2 py-2 text-right font-semibold">O</th>
                      <th className="px-2 py-2 text-right font-semibold">R</th>
                      <th className="px-2 py-2 text-right font-semibold">W</th>
                      <th className="px-3 py-2 text-right font-semibold">Econ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {inn.bowlers.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-center text-zinc-500">
                          No bowling data yet
                        </td>
                      </tr>
                    ) : (
                      inn.bowlers.map((bw) => (
                        <tr key={bw.name} className="hover:bg-white/[0.02]">
                          <td className="px-3 py-2 font-semibold text-zinc-100">{bw.name}</td>
                          <td className="px-2 py-2 text-right text-zinc-300">{bw.overs}</td>
                          <td className="px-2 py-2 text-right text-zinc-300">{bw.runsConceded}</td>
                          <td className="px-2 py-2 text-right font-bold text-turf-400">
                            {bw.wickets}
                          </td>
                          <td className="px-3 py-2 text-right text-zinc-300">
                            {bw.economy.toFixed(1)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Render chase summary directly BETWEEN Innings 1 and Innings 2 */}
            {isFirst && chaseSummary && <ChaseSummaryBand summary={chaseSummary} />}
          </Fragment>
        );
      })}

      {/* Edge guard if chase summary exists before innings 2 row appears */}
      {!hasSecondInnings && !orderedInnings.some((i) => i.inningsNumber === 1) && chaseSummary && (
        <ChaseSummaryBand summary={chaseSummary} />
      )}
    </div>
  );
}
