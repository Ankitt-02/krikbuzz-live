import type {
  BallRecord,
  BatterStats,
  BattingPhase,
  BowlerStats,
  InningsRecord,
  InningsScoreboard,
  MatchRecord,
  MatchScoreboard,
} from './types';
import { getNextOpenOver } from './predictions';

export function getBattingPhaseForOver(overNumber: number): BattingPhase {
  if (overNumber <= 6) return 'powerplay';
  if (overNumber <= 15) return 'middle';
  return 'death';
}

export function getTeamShort(
  teamName: string,
  match?: Pick<MatchRecord, 'team_a' | 'team_b' | 'team_a_short' | 'team_b_short'>
): string {
  if (match) {
    if (teamName === match.team_a) return match.team_a_short;
    if (teamName === match.team_b) return match.team_b_short;
  }
  return teamName.slice(0, 3).toUpperCase();
}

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

/**
 * Computes the batting pair ends immediately after a delivery completes,
 * accounting for run crossings (including WD+1, NB+odd, byes, leg-byes),
 * dismissals (striker or non-striker run-out), and end-of-over swap.
 * A dismissed slot is set to null so a dismissed batter never remains active.
 */
export function advanceCreaseState(
  ball: Pick<
    BallRecord,
    | 'striker_name'
    | 'non_striker_name'
    | 'batter_runs'
    | 'extra_runs'
    | 'extra_type'
    | 'is_legal'
    | 'is_wicket'
    | 'dismissed_batter'
  >,
  legalBallsAfter: number
): { striker: string | null; nonStriker: string | null } {
  let striker: string | null = ball.striker_name;
  let nonStriker: string | null = ball.non_striker_name;

  if (ball.is_wicket) {
    const dismissed = ball.dismissed_batter ?? ball.striker_name;
    if (dismissed === nonStriker) {
      nonStriker = null;
    } else {
      striker = null;
    }
  } else {
    const batterRunsOdd = ball.batter_runs % 2 === 1;
    const byeRunsOdd =
      (ball.extra_type === 'bye' || ball.extra_type === 'legbye') &&
      ball.extra_runs % 2 === 1;
    // Wide includes 1 penalty run; batters cross only on extra runs beyond the penalty (e.g. WD+1 => extra_runs = 2)
    const wideCrossed =
      ball.extra_type === 'wide' && ball.extra_runs > 1 && (ball.extra_runs - 1) % 2 === 1;

    if (batterRunsOdd || byeRunsOdd || wideCrossed) {
      [striker, nonStriker] = [nonStriker, striker];
    }
  }

  // End-of-over strike swap happens after any run crossing or dismissal on the 6th legal ball
  if (ball.is_legal && legalBallsAfter > 0 && legalBallsAfter % 6 === 0) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  return { striker, nonStriker };
}

/**
 * Determines whether the NEXT delivery after `ball` is a free hit.
 * - A no-ball always sets/renews free-hit entitlement for the next legal delivery.
 * - A wide never consumes an active free hit.
 * - A legal delivery consumes an active free hit.
 */
export function advanceFreeHitState(
  currentlyFreeHit: boolean,
  ball: Pick<BallRecord, 'extra_type' | 'is_legal'>
): boolean {
  if (ball.extra_type === 'noball') return true;
  if (ball.extra_type === 'wide') return currentlyFreeHit;
  if (ball.is_legal) return false;
  return currentlyFreeHit;
}

/**
 * Under the existing wicket_type model ('bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped'),
 * only 'run_out' is a permitted dismissal on a free-hit delivery.
 */
export function isDismissalAllowedOnFreeHit(wicketType: BallRecord['wicket_type']): boolean {
  return wicketType === 'run_out';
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

  const lastBall = inningsBalls.length > 0 ? inningsBalls[inningsBalls.length - 1] : null;
  const crease = lastBall
    ? advanceCreaseState(lastBall, legalBalls)
    : { striker: null, nonStriker: null };

  let isFreeHit = false;
  for (const ball of inningsBalls) {
    isFreeHit = advanceFreeHitState(isFreeHit, ball);
  }
  const phase = getBattingPhaseForOver(Math.min(oversPerInnings, Math.floor(legalBalls / 6) + 1));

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
    currentStriker: status === 'completed' ? null : crease.striker,
    currentNonStriker: status === 'completed' ? null : crease.nonStriker,
    isFreeHit: status === 'completed' ? false : isFreeHit,
    phase,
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
  // Strictly scope to the active match cycle so earlier demo cycles never leak into scorecards
  const currentCycleInnings = inningsRecords.filter((i) => i.cycle_number === match.cycle_number);
  const currentCycleBalls = cycleBalls.filter((b) => b.cycle_number === match.cycle_number);

  const inningsNumbers = Array.from(
    new Set([
      ...currentCycleInnings.map((i) => i.innings_number),
      ...currentCycleBalls.map((b) => b.innings),
      match.current_innings,
    ])
  ).sort((a, b) => a - b);

  const innings = inningsNumbers.map((num) => {
    const meta = currentCycleInnings.find((i) => i.innings_number === num);
    const balls = currentCycleBalls.filter((b) => b.innings === num).sort((a, b) => a.seq - b.seq);
    return buildInningsScoreboard(num, balls, match.overs_per_innings, meta);
  });

  const activeInnings =
    innings.find((i) => i.inningsNumber === match.current_innings) ?? innings[innings.length - 1] ?? null;

  const openInfo =
    activeInnings && activeInnings.status === 'in_progress'
      ? getNextOpenOver(currentCycleBalls, activeInnings.inningsNumber, match.overs_per_innings)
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

  const recentBalls = [...currentCycleBalls].sort((a, b) => b.seq - a.seq).slice(0, 40);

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

export type ChaseSummary =
  | {
      kind: 'innings_break';
      chasingTeam: string;
      targetRuns: number;
      firstInningsRuns: number;
      firstInningsWickets: number;
      firstInningsOvers: string;
      totalOvers: number;
      totalBalls: number;
    }
  | {
      kind: 'live_chase';
      chasingTeam: string;
      targetRuns: number;
      currentRuns: number;
      currentWickets: number;
      currentOvers: string;
      legalBalls: number;
      runsRequired: number;
      ballsRemaining: number;
      requiredRunRate: number;
    }
  | {
      kind: 'completed';
      isTie: boolean;
      label: string;
      winnerText: string | null;
      targetRuns: number | null;
      firstInningsSummary: string | null;
      secondInningsSummary: string | null;
    };

/**
 * Derives the authoritative second-innings chase summary from shared match and innings state.
 * Never invents a winner on the client; uses persisted `match.winner_text` for completed results.
 * Uses `legalBalls` (not displayed over strings) to compute balls remaining and exact RRR.
 */
export function buildChaseSummary(
  match: MatchRecord,
  innings: InningsScoreboard[]
): ChaseSummary | null {
  const ordered = [...innings].sort((a, b) => a.inningsNumber - b.inningsNumber);
  const firstInnings = ordered.find((i) => i.inningsNumber === 1);
  const secondInnings = ordered.find((i) => i.inningsNumber === 2);

  if (!firstInnings) return null;

  if (match.status === 'completed' || secondInnings?.status === 'completed') {
    const rawWinner = match.winner_text?.trim() || null;
    const isTie = Boolean(rawWinner && /\btied?\b/i.test(rawWinner));
    const label = isTie ? 'MATCH TIED' : rawWinner ?? 'Match completed';
    return {
      kind: 'completed',
      isTie,
      label,
      winnerText: rawWinner,
      targetRuns: secondInnings?.targetRuns ?? firstInnings.totalRuns + 1,
      firstInningsSummary: `${firstInnings.battingTeam} ${firstInnings.totalRuns}/${firstInnings.wickets} (${firstInnings.overs})`,
      secondInningsSummary: secondInnings
        ? `${secondInnings.battingTeam} ${secondInnings.totalRuns}/${secondInnings.wickets} (${secondInnings.overs})`
        : null,
    };
  }

  if (match.status === 'innings_break') {
    const chasingTeam = secondInnings?.battingTeam ?? firstInnings.bowlingTeam;
    const targetRuns = secondInnings?.targetRuns ?? firstInnings.totalRuns + 1;
    return {
      kind: 'innings_break',
      chasingTeam,
      targetRuns,
      firstInningsRuns: firstInnings.totalRuns,
      firstInningsWickets: firstInnings.wickets,
      firstInningsOvers: firstInnings.overs,
      totalOvers: match.overs_per_innings,
      totalBalls: match.overs_per_innings * 6,
    };
  }

  if (!secondInnings || match.current_innings < 2) {
    return null;
  }

  const targetRuns = secondInnings.targetRuns ?? firstInnings.totalRuns + 1;
  const runsRequired = Math.max(targetRuns - secondInnings.totalRuns, 0);
  const ballsRemaining = Math.max(match.overs_per_innings * 6 - secondInnings.legalBalls, 0);
  const requiredRunRate =
    ballsRemaining > 0 ? roundTwo((runsRequired * 6) / ballsRemaining) : 0;

  return {
    kind: 'live_chase',
    chasingTeam: secondInnings.battingTeam,
    targetRuns,
    currentRuns: secondInnings.totalRuns,
    currentWickets: secondInnings.wickets,
    currentOvers: secondInnings.overs,
    legalBalls: secondInnings.legalBalls,
    runsRequired,
    ballsRemaining,
    requiredRunRate,
  };
}

/**
 * Merges incoming balls into an existing descending ball feed without duplicates.
 */
export function mergeBallsDescending(
  existing: BallRecord[],
  incoming: BallRecord[],
  limit = 60
): BallRecord[] {
  const bySeq = new Map<number, BallRecord>();
  for (const b of existing) bySeq.set(b.seq, b);
  for (const b of incoming) {
    const prev = bySeq.get(b.seq);
    if (prev && !b.commentary && prev.commentary) {
      bySeq.set(b.seq, {
        ...b,
        commentary: prev.commentary,
        commentary_provider: b.commentary_provider ?? prev.commentary_provider ?? null,
      });
    } else if (prev && b.commentary && !b.commentary_provider && prev.commentary_provider) {
      bySeq.set(b.seq, {
        ...b,
        commentary_provider: prev.commentary_provider,
      });
    } else {
      bySeq.set(b.seq, b);
    }
  }
  return Array.from(bySeq.values())
    .sort((a, b) => b.seq - a.seq)
    .slice(0, limit);
}

/**
 * Reconciles an authoritative HTTP MatchScoreboard snapshot against the current client state.
 * Older snapshots (last_seq < current.match.last_seq) are strictly rejected so out-of-order
 * HTTP responses can never roll the scoreboard backward.
 */
export function reconcileScoreboardSnapshot(
  current: MatchScoreboard | null,
  incoming: MatchScoreboard
): MatchScoreboard {
  if (!current) return incoming;

  // Never let an older sequence overwrite a newer applied state
  if (incoming.match.last_seq < current.match.last_seq) {
    return current;
  }

  // Same sequence & same cycle: keep current, filling in any newly persisted commentary
  if (
    incoming.match.last_seq === current.match.last_seq &&
    incoming.match.cycle_number === current.match.cycle_number
  ) {
    const commentaryBySeq = new Map<number, { text: string; provider: string | null }>();
    for (const b of current.recentBalls) {
      if (b.commentary) {
        commentaryBySeq.set(b.seq, {
          text: b.commentary,
          provider: b.commentary_provider ?? null,
        });
      }
    }
    const mergedRecent = incoming.recentBalls.map((b) => {
      if (!b.commentary && commentaryBySeq.has(b.seq)) {
        const saved = commentaryBySeq.get(b.seq)!;
        return { ...b, commentary: saved.text, commentary_provider: saved.provider };
      }
      return b;
    });
    return { ...incoming, recentBalls: mergedRecent };
  }

  return incoming;
}

export interface CompletedOverSummary {
  key: string;
  cycleNumber: number;
  inningsNumber: number;
  overNumber: number;
  runs: number;
  wickets: number;
  bowlerName: string;
  battingTeam: string;
  teamRunsAtEnd: number | null;
  teamWicketsAtEnd: number | null;
  /** Seq of the final delivery in this completed over (where divider attaches in descending feed) */
  finalBallSeq: number;
}

/**
 * Strips any legacy leading "16.5: " or "0.1: " over prefix from stored commentary lines
 * so the commentary text never duplicates the over.ball badge displayed beside it.
 */
export function stripLeadingOverPrefix(text: string): string {
  return text.replace(/^\d+\.\d+\s*:\s*/, '').trim();
}

/**
 * Computes deduplicated completed-over summaries keyed by `${cycle}:${innings}:${over}`.
 * - Uses legal deliveries ONLY to determine completion (6 legal balls).
 * - Includes extras in each over's run total.
 * - Handles wickets on the final legal delivery.
 * - Omits incomplete overs.
 * - Groups innings and cycles independently.
 */
export function computeCompletedOverSummaries(
  balls: BallRecord[],
  inningsList: InningsScoreboard[] = [],
  activeCycleNumber?: number
): Map<string, CompletedOverSummary> {
  const uniqueBySeq = new Map<number, BallRecord>();
  for (const b of balls) uniqueBySeq.set(b.seq, b);
  const ordered = Array.from(uniqueBySeq.values()).sort((a, b) => a.seq - b.seq);

  // Group by cycle + innings
  const byInningsKey = new Map<string, BallRecord[]>();
  for (const ball of ordered) {
    const k = `${ball.cycle_number}:${ball.innings}`;
    const list = byInningsKey.get(k);
    if (list) list.push(ball);
    else byInningsKey.set(k, [ball]);
  }

  const summaries = new Map<string, CompletedOverSummary>();

  for (const [innKey, innBalls] of byInningsKey.entries()) {
    const [cycleStr, inningsStr] = innKey.split(':');
    const cycleNumber = Number(cycleStr);
    const inningsNumber = Number(inningsStr);

    // Derive cumulative team totals per ball: walk backward from authoritative innings score
    // when available so even a truncated 60-ball client window shows exact end-of-over scores.
    const innMeta =
      activeCycleNumber === undefined || activeCycleNumber === cycleNumber
        ? inningsList.find((i) => i.inningsNumber === inningsNumber)
        : undefined;

    const totalBeforeTail = new Map<number, { runsAfter: number; wicketsAfter: number }>();
    if (innMeta) {
      let runsCursor = innMeta.totalRuns;
      let wktsCursor = innMeta.wickets;
      for (let i = innBalls.length - 1; i >= 0; i--) {
        const b = innBalls[i];
        totalBeforeTail.set(b.seq, { runsAfter: runsCursor, wicketsAfter: wktsCursor });
        runsCursor -= b.runs;
        if (b.is_wicket) wktsCursor = Math.max(0, wktsCursor - 1);
      }
    } else {
      let runsCursor = 0;
      let wktsCursor = 0;
      for (const b of innBalls) {
        runsCursor += b.runs;
        if (b.is_wicket) wktsCursor += 1;
        totalBeforeTail.set(b.seq, { runsAfter: runsCursor, wicketsAfter: wktsCursor });
      }
    }

    // Group balls by over within this cycle & innings
    const byOver = new Map<number, BallRecord[]>();
    for (const ball of innBalls) {
      const list = byOver.get(ball.over_number);
      if (list) list.push(ball);
      else byOver.set(ball.over_number, [ball]);
    }

    for (const [overNumber, overBalls] of byOver.entries()) {
      const legalCount = overBalls.filter((b) => b.is_legal).length;
      if (legalCount < 6) continue; // Incomplete over -> no summary divider

      const runs = overBalls.reduce((sum, b) => sum + b.runs, 0);
      const wickets = overBalls.filter((b) => b.is_wicket).length;
      const finalBall = overBalls[overBalls.length - 1];
      const endTotals = totalBeforeTail.get(finalBall.seq);
      const key = `${cycleNumber}:${inningsNumber}:${overNumber}`;

      summaries.set(key, {
        key,
        cycleNumber,
        inningsNumber,
        overNumber,
        runs,
        wickets,
        bowlerName: finalBall.bowler_name,
        battingTeam: finalBall.batting_team,
        teamRunsAtEnd: endTotals ? Math.max(0, endTotals.runsAfter) : null,
        teamWicketsAtEnd: endTotals ? Math.max(0, endTotals.wicketsAfter) : null,
        finalBallSeq: finalBall.seq,
      });
    }
  }

  return summaries;
}

/**
 * Returns normalized display label for a commentary provider without mislabeling fallbacks as AI.
 */
export function getCommentaryProviderLabel(provider?: string | null): 'AI' | 'Fallback' | null {
  if (!provider) return null;
  if (provider.toLowerCase() === 'gemini') return 'AI';
  return 'Fallback';
}

/**
 * Applies a single committed delivery event to an existing MatchScoreboard synchronously
 * using the exact same cricket rules as buildInningsScoreboard.
 * Duplicate or stale deliveries (seq <= match.last_seq) are ignored safely.
 */
export function applyBallToScoreboard(
  current: MatchScoreboard,
  ball: BallRecord
): MatchScoreboard {
  // Reject duplicates or stale deliveries
  if (ball.seq <= current.match.last_seq) {
    return current;
  }
  // Defer new demo cycles to the authoritative HTTP snapshot
  if (ball.cycle_number !== current.match.cycle_number) {
    return current;
  }

  const oversPerInnings = current.match.overs_per_innings;
  const inningsList: InningsScoreboard[] = current.innings.map((inn) => ({
    ...inn,
    batters: inn.batters.map((b) => ({ ...b })),
    bowlers: inn.bowlers.map((bw) => ({ ...bw })),
    currentOverBalls: [...inn.currentOverBalls],
  }));

  let targetInn = inningsList.find((i) => i.inningsNumber === ball.innings);
  if (!targetInn) {
    const firstInn = inningsList.find((i) => i.inningsNumber === 1);
    const derivedTarget = ball.innings === 2 && firstInn ? firstInn.totalRuns + 1 : null;
    targetInn = {
      inningsNumber: ball.innings,
      battingTeam: ball.batting_team,
      bowlingTeam: ball.bowling_team,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
      extras: 0,
      targetRuns: derivedTarget,
      requiredRuns: derivedTarget,
      requiredRunRate:
        derivedTarget !== null ? roundTwo((derivedTarget * 6) / (oversPerInnings * 6)) : null,
      status: 'in_progress',
      batters: [],
      bowlers: [],
      currentStriker: null,
      currentNonStriker: null,
      isFreeHit: false,
      phase: 'powerplay',
      currentOverBalls: [],
      lastOverRuns: null,
      lastOverNumber: null,
      summary: null,
    };
    inningsList.push(targetInn);
    inningsList.sort((a, b) => a.inningsNumber - b.inningsNumber);
  }

  // Update core innings totals
  targetInn.totalRuns += ball.runs;
  targetInn.extras += ball.extra_runs;
  if (ball.is_legal) targetInn.legalBalls += 1;
  if (ball.is_wicket) targetInn.wickets = Math.min(10, targetInn.wickets + 1);
  targetInn.overs = formatOvers(targetInn.legalBalls);
  targetInn.runRate = calculateRunRate(targetInn.totalRuns, targetInn.legalBalls);

  // Update striker / non-striker stats (wides do not count as balls faced)
  const ensureBatter = (name: string): BatterStats => {
    let entry = targetInn!.batters.find((b) => b.name === name);
    if (!entry) {
      entry = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false, dismissal: null };
      targetInn!.batters.push(entry);
    }
    return entry;
  };
  const striker = ensureBatter(ball.striker_name);
  ensureBatter(ball.non_striker_name);
  if (ball.extra_type !== 'wide') {
    striker.balls += 1;
  }
  striker.runs += ball.batter_runs;
  if (ball.batter_runs === 4) striker.fours += 1;
  if (ball.batter_runs === 6) striker.sixes += 1;
  striker.strikeRate = striker.balls > 0 ? roundTwo((striker.runs * 100) / striker.balls) : 0;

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

  // Update bowler stats (byes/leg-byes excluded from runs conceded; run outs excluded from wickets)
  let bowler = targetInn.bowlers.find((bw) => bw.name === ball.bowler_name);
  if (!bowler) {
    bowler = { name: ball.bowler_name, overs: '0.0', legalBalls: 0, runsConceded: 0, wickets: 0, economy: 0, wides: 0, noBalls: 0 };
    targetInn.bowlers.push(bowler);
  }
  if (ball.is_legal) bowler.legalBalls += 1;
  if (ball.extra_type === 'wide') bowler.wides += 1;
  if (ball.extra_type === 'noball') bowler.noBalls += 1;
  if (ball.extra_type !== 'bye' && ball.extra_type !== 'legbye') {
    bowler.runsConceded += ball.runs;
  }
  if (ball.is_wicket && ball.wicket_type !== 'run_out') {
    bowler.wickets += 1;
  }
  bowler.overs = formatOvers(bowler.legalBalls);
  bowler.economy = bowler.legalBalls > 0 ? roundTwo((bowler.runsConceded * 6) / bowler.legalBalls) : 0;

  // Update current over strip & completed over totals
  const overCompleted = ball.is_legal && targetInn.legalBalls % 6 === 0;
  const overBalls = [...targetInn.currentOverBalls.filter((b) => b.over_number === ball.over_number), ball];
  if (overCompleted) {
    targetInn.lastOverNumber = ball.over_number;
    targetInn.lastOverRuns = overBalls.reduce((sum, b) => sum + b.runs, 0);
    targetInn.currentOverBalls = [];
  } else {
    targetInn.currentOverBalls = overBalls;
  }

  // Update chase metrics
  const remainingBalls = Math.max(0, oversPerInnings * 6 - targetInn.legalBalls);
  if (targetInn.targetRuns !== null) {
    targetInn.requiredRuns = Math.max(0, targetInn.targetRuns - targetInn.totalRuns);
    targetInn.requiredRunRate =
      remainingBalls > 0 ? roundTwo((targetInn.requiredRuns * 6) / remainingBalls) : null;
  }

  // Advance authoritative active batting pair, free-hit flag, and phase in lockstep
  const nextCrease = advanceCreaseState(ball, targetInn.legalBalls);
  targetInn.currentStriker = nextCrease.striker;
  targetInn.currentNonStriker = nextCrease.nonStriker;
  targetInn.isFreeHit = advanceFreeHitState(targetInn.isFreeHit ?? false, ball);
  targetInn.phase = getBattingPhaseForOver(Math.min(oversPerInnings, Math.floor(targetInn.legalBalls / 6) + 1));

  // Detect innings completion & transition (1 -> 2)
  const chased =
    ball.innings === 2 && targetInn.targetRuns !== null && targetInn.totalRuns >= targetInn.targetRuns;
  const allOut = targetInn.wickets >= 10;
  const oversDone = targetInn.legalBalls >= oversPerInnings * 6;
  const inningsCompleted = chased || allOut || oversDone;

  let nextCurrentInnings = Math.max(current.match.current_innings, ball.innings);
  let nextStatus = current.match.status === 'innings_break' && !inningsCompleted ? 'live' : current.match.status;
  if (inningsCompleted) {
    targetInn.status = 'completed';
    targetInn.currentStriker = null;
    targetInn.currentNonStriker = null;
    targetInn.isFreeHit = false;
    if (ball.innings === 1) {
      nextCurrentInnings = 2;
      nextStatus = 'innings_break';
      if (!inningsList.some((i) => i.inningsNumber === 2)) {
        const nextTarget = targetInn.totalRuns + 1;
        inningsList.push({
          inningsNumber: 2,
          battingTeam: ball.bowling_team,
          bowlingTeam: ball.batting_team,
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          overs: '0.0',
          runRate: 0,
          extras: 0,
          targetRuns: nextTarget,
          requiredRuns: nextTarget,
          requiredRunRate: roundTwo((nextTarget * 6) / (oversPerInnings * 6)),
          status: 'in_progress',
          batters: [],
          bowlers: [],
          currentStriker: null,
          currentNonStriker: null,
          isFreeHit: false,
          phase: 'powerplay',
          currentOverBalls: [],
          lastOverRuns: null,
          lastOverNumber: null,
          summary: null,
        });
      }
    } else {
      nextStatus = 'completed';
    }
  }

  const activeInnings =
    inningsList.find((i) => i.inningsNumber === nextCurrentInnings) ?? targetInn;

  // Next open prediction over for active innings
  let nextOpenOver: number | null = null;
  let currentOverStarted = false;
  if (activeInnings.status === 'in_progress') {
    const activeOver = Math.floor(activeInnings.legalBalls / 6) + 1;
    currentOverStarted = activeInnings.currentOverBalls.some((b) => b.over_number === activeOver);
    const candidate = currentOverStarted ? activeOver + 1 : activeOver;
    nextOpenOver = activeOver <= oversPerInnings && candidate <= oversPerInnings ? candidate : null;
  }

  const allBatters = inningsList.flatMap((i) => i.batters);
  const topScorer =
    allBatters.length > 0
      ? [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
      : null;

  const allBowlers = inningsList.flatMap((i) => i.bowlers);
  const topWicketTaker =
    allBowlers.length > 0
      ? [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0]
      : null;

  return {
    match: {
      ...current.match,
      last_seq: ball.seq,
      current_innings: nextCurrentInnings,
      status: nextStatus,
    },
    innings: inningsList,
    activeInnings,
    nextOpenOver,
    currentOverStarted,
    recentBalls: mergeBallsDescending(current.recentBalls, [ball], 40),
    topScorer,
    topWicketTaker,
  };
}

/**
 * Classifies an incoming WebSocket ball sequence against the last processed sequence.
 */
export function classifyIncomingBallSeq(
  lastProcessedSeq: number,
  incomingSeq: number
): 'duplicate' | 'contiguous' | 'gap' {
  if (incomingSeq <= lastProcessedSeq) return 'duplicate';
  if (lastProcessedSeq > 0 && incomingSeq > lastProcessedSeq + 1) return 'gap';
  return 'contiguous';
}
