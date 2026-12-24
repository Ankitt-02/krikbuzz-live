import type {
  BallRecord,
  BatterStats,
  BowlerStats,
  InningsRecord,
  InningsScoreboard,
  MatchRecord,
  MatchScoreboard,
} from './types';
import { getNextOpenOver } from './predictions';

export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const remainder = legalBalls % 6;
  return `${completed}.${remainder}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

function roundTwo(value: number): number {
  return Number(value.toFixed(2));
}

export function buildInningsScoreboard(
  inningsNumber: number,
  inningsBalls: BallRecord[],
  oversPerInnings: number,
  inningsMeta?: InningsRecord
): InningsScoreboard {
  const battingTeam = inningsMeta?.batting_team ?? inningsBalls[0]?.batting_team ?? 'TBD';
  const bowlingTeam = inningsMeta?.bowling_team ?? inningsBalls[0]?.bowling_team ?? 'TBD';

  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;

  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const overRunsMap = new Map<number, number>();
  const overLegalMap = new Map<number, number>();

  const ensureBatter = (name: string): BatterStats => {
    let entry = batterMap.get(name);
    if (!entry) {
      entry = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false, dismissal: null };
      batterMap.set(name, entry);
    }
    return entry;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let entry = bowlerMap.get(name);
    if (!entry) {
      entry = { name, overs: '0.0', legalBalls: 0, runsConceded: 0, wickets: 0, economy: 0, wides: 0, noBalls: 0 };
      bowlerMap.set(name, entry);
    }
    return entry;
  };

  for (const ball of inningsBalls) {
    totalRuns += ball.runs;
    extras += ball.extra_runs;
    if (ball.is_legal) legalBalls += 1;
    if (ball.is_wicket) wickets += 1;

    overRunsMap.set(ball.over_number, (overRunsMap.get(ball.over_number) ?? 0) + ball.runs);
    if (ball.is_legal) {
      overLegalMap.set(ball.over_number, (overLegalMap.get(ball.over_number) ?? 0) + 1);
    }

    // Batter stats: wides do not count as balls faced
    const batter = ensureBatter(ball.striker_name);
    ensureBatter(ball.non_striker_name);
    if (ball.extra_type !== 'wide') {
      batter.balls += 1;
    }
    batter.runs += ball.batter_runs;
    if (ball.batter_runs === 4) batter.fours += 1;
    if (ball.batter_runs === 6) batter.sixes += 1;

    if (ball.is_wicket) {
      const dismissedName = ball.dismissed_batter ?? ball.striker_name;
      const dismissed = ensureBatter(dismissedName);
      dismissed.isOut = true;
      dismissed.dismissal = ball.wicket_type
        ? ball.wicket_type === 'run_out'
          ? 'run out'
          : `${ball.wicket_type} b ${ball.bowler_name}`
        : `b ${ball.bowler_name}`;
    }

    // Bowler stats: byes and legbyes are not charged to the bowler
    const bowler = ensureBowler(ball.bowler_name);
    if (ball.is_legal) bowler.legalBalls += 1;
    if (ball.extra_type === 'wide') bowler.wides += 1;
    if (ball.extra_type === 'noball') bowler.noBalls += 1;
    if (ball.extra_type !== 'bye' && ball.extra_type !== 'legbye') {
      bowler.runsConceded += ball.runs;
    }
    if (ball.is_wicket && ball.wicket_type !== 'run_out') {
      bowler.wickets += 1;
    }
  }

  const batters = Array.from(batterMap.values()).map((b) => ({
    ...b,
    strikeRate: b.balls > 0 ? roundTwo((b.runs * 100) / b.balls) : 0,
  }));

  const bowlers = Array.from(bowlerMap.values()).map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: bw.legalBalls > 0 ? roundTwo((bw.runsConceded * 6) / bw.legalBalls) : 0,
  }));

  const activeOverNumber = Math.floor(legalBalls / 6) + 1;
  const currentOverBalls = inningsBalls.filter((b) => b.over_number === activeOverNumber);

  // Completed over tracking
  const completedOvers = Array.from(overLegalMap.entries())
    .filter(([, count]) => count >= 6)
    .map(([overNum]) => overNum)
    .sort((a, b) => b - a);
  const lastOverNumber = completedOvers[0] ?? null;
  const lastOverRuns = lastOverNumber !== null ? (overRunsMap.get(lastOverNumber) ?? 0) : null;

  const targetRuns = inningsMeta?.target_runs ?? null;
  const remainingBalls = Math.max(0, oversPerInnings * 6 - legalBalls);
  const requiredRuns = targetRuns !== null ? Math.max(0, targetRuns - totalRuns) : null;
  const requiredRunRate =
    targetRuns !== null && requiredRuns !== null && remainingBalls > 0
      ? roundTwo((requiredRuns * 6) / remainingBalls)
      : null;

  const status =
    inningsMeta?.status ??
    (wickets >= 10 || legalBalls >= oversPerInnings * 6 || (targetRuns !== null && totalRuns >= targetRuns)
      ? 'completed'
      : 'in_progress');

  return {
    inningsNumber,
    battingTeam,
    bowlingTeam,
    totalRuns,
    wickets: Math.min(10, wickets),
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
    extras,
    targetRuns,
    requiredRuns,
    requiredRunRate,
    status,
    batters,
    bowlers,
    currentOverBalls,
    lastOverRuns,
    lastOverNumber,
    summary: inningsMeta?.summary ?? null,
  };
}

export function buildMatchScoreboard(
  match: MatchRecord,
  inningsRecords: InningsRecord[],
  cycleBalls: BallRecord[]
): MatchScoreboard {
  const inningsNumbers = Array.from(
    new Set([
      ...inningsRecords.map((i) => i.innings_number),
      ...cycleBalls.map((b) => b.innings),
      match.current_innings,
    ])
  ).sort((a, b) => a - b);

  const innings = inningsNumbers.map((num) => {
    const meta = inningsRecords.find((i) => i.innings_number === num);
    const balls = cycleBalls.filter((b) => b.innings === num).sort((a, b) => a.seq - b.seq);
    return buildInningsScoreboard(num, balls, match.overs_per_innings, meta);
  });

  const activeInnings =
    innings.find((i) => i.inningsNumber === match.current_innings) ?? innings[innings.length - 1] ?? null;

  const openInfo =
    activeInnings && activeInnings.status === 'in_progress'
      ? getNextOpenOver(cycleBalls, activeInnings.inningsNumber, match.overs_per_innings)
      : { nextOpenOver: null, currentOverStarted: true };

  const allBatters = innings.flatMap((i) => i.batters);
  const topScorer =
    allBatters.length > 0
      ? [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
      : null;

  const allBowlers = innings.flatMap((i) => i.bowlers);
  const topWicketTaker =
    allBowlers.length > 0
      ? [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0]
      : null;

  const recentBalls = [...cycleBalls].sort((a, b) => b.seq - a.seq).slice(0, 40);

  return {
    match,
    innings,
    activeInnings,
    nextOpenOver: openInfo.nextOpenOver,
    currentOverStarted: openInfo.currentOverStarted,
    recentBalls,
    topScorer,
    topWicketTaker,
  };
}
