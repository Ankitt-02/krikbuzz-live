import {
  advanceCreaseState,
  advanceFreeHitState,
  buildInningsScoreboard,
  calculateRunRate,
  getBattingPhaseForOver,
  getBucketForRuns,
  isDismissalAllowedOnFreeHit,
  type BallRecord,
  type ExtraType,
  type MatchRecord,
  type WicketType,
} from '@krikbuzz/shared';
import * as repo from '../db/repository';
import { getEnv } from '../config/env';
import { sendWicketPushNotifications } from './pushService';
import {
  generateBallCommentary,
  generateInningsSummaryWithMeta,
  recordSummaryProvider,
} from './aiService';
import {
  BATTING_ROLE_MODIFIERS,
  BOWLING_STYLE_PROFILES,
  getBatterProfile,
  getBowlerProfile,
  getTeamProfiles,
  type PlayerProfile,
} from './playerProfiles';
import type { MatchWebSocketHub } from '../ws/wsHub';

function getSquad(teamName: string): { batters: string[]; bowlers: string[] } {
  const profiles = getTeamProfiles(teamName);
  return {
    batters: profiles.batters.map((p) => p.name),
    bowlers: profiles.bowlers.map((p) => p.name),
  };
}

export interface DeliveryOutcome {
  runs: number;
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  eventLabel: string;
}

export interface BowlerWorkload {
  name: string;
  legalBalls: number;
  completedOvers: number;
  runsConceded: number;
  wickets: number;
  economy: number;
  remainingOvers: number;
}

export interface ReconstructedState {
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  nextBatterIndex: number;
  legalBalls: number;
  totalRuns: number;
  wickets: number;
  overNumber: number;
  ballNumber: number;
  isFreeHit: boolean;
  previousOverBowler: string | null;
  bowlerWorkloads: BowlerWorkload[];
}

export function deriveBowlerWorkloads(
  bowlingSquad: PlayerProfile[],
  inningsBalls: BallRecord[],
  maxOversPerBowler: number
): BowlerWorkload[] {
  const stats = new Map<string, { legalBalls: number; runsConceded: number; wickets: number }>();
  for (const bowler of bowlingSquad) {
    stats.set(bowler.name, { legalBalls: 0, runsConceded: 0, wickets: 0 });
  }

  for (const ball of inningsBalls) {
    let entry = stats.get(ball.bowler_name);
    if (!entry) {
      entry = { legalBalls: 0, runsConceded: 0, wickets: 0 };
      stats.set(ball.bowler_name, entry);
    }
    if (ball.is_legal) entry.legalBalls += 1;
    if (ball.extra_type !== 'bye' && ball.extra_type !== 'legbye') {
      entry.runsConceded += ball.runs;
    }
    if (ball.is_wicket && ball.wicket_type !== 'run_out') {
      entry.wickets += 1;
    }
  }

  return bowlingSquad.map((bowler) => {
    const s = stats.get(bowler.name) ?? { legalBalls: 0, runsConceded: 0, wickets: 0 };
    const completedOvers = Math.floor(s.legalBalls / 6);
    const economy = s.legalBalls > 0 ? Number(((s.runsConceded * 6) / s.legalBalls).toFixed(2)) : 0;
    return {
      name: bowler.name,
      legalBalls: s.legalBalls,
      completedOvers,
      runsConceded: s.runsConceded,
      wickets: s.wickets,
      economy,
      remainingOvers: Math.max(0, maxOversPerBowler - completedOvers),
    };
  });
}

function deterministicJitter(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 1000) / 1000;
}

/**
 * Selects the bowler for `overNumber` using tactical T20 phase preferences
 * while strictly enforcing:
 * - max overs per bowler (4 in a 20-over innings)
 * - no consecutive overs by the same bowler
 * - never changing bowler mid-over (including after wides / no-balls)
 * - feasibility lookahead so no single bowler is ever forced into consecutive overs later
 */
export function selectTacticalBowler(input: {
  inningsNumber: number;
  overNumber: number;
  totalOvers: number;
  bowlingSquad: PlayerProfile[];
  workloads: BowlerWorkload[];
  currentOverBowler: string | null;
  previousOverBowler: string | null;
  cycleSeed?: number;
  rng?: () => number;
}): string {
  // Never change bowler once an over has started (even on illegal deliveries)
  if (input.currentOverBowler) {
    return input.currentOverBowler;
  }

  const workloadByName = new Map(input.workloads.map((w) => [w.name, w]));
  const eligible = input.bowlingSquad.filter((bowler) => {
    const w = workloadByName.get(bowler.name);
    if (!w || w.remainingOvers <= 0) return false;
    if (input.previousOverBowler && bowler.name === input.previousOverBowler) return false;
    return true;
  });

  if (eligible.length === 0) {
    // Defensive fallback only if caller passed an undersized squad (< 5 bowlers)
    const anyWithQuota = input.bowlingSquad.find((b) => (workloadByName.get(b.name)?.remainingOvers ?? 0) > 0);
    return anyWithQuota?.name ?? input.bowlingSquad[0].name;
  }

  // Lookahead feasibility check: avoid leaving any other bowler with more remaining overs
  // than can be scheduled without bowling consecutive overs in the remaining innings.
  const oversLeftAfterThis = Math.max(0, input.totalOvers - input.overNumber);
  const maxAllowedAfterThis = Math.ceil(oversLeftAfterThis / 2);
  const feasible = eligible.filter((candidate) => {
    for (const other of input.bowlingSquad) {
      if (other.name === candidate.name) continue;
      const otherRem = workloadByName.get(other.name)?.remainingOvers ?? 0;
      if (otherRem > maxAllowedAfterThis) return false;
    }
    return true;
  });
  const pool = feasible.length > 0 ? feasible : eligible;

  const phase = getBattingPhaseForOver(input.overNumber);
  let bestBowler = pool[0];
  let bestScore = -Infinity;

  for (const bowler of pool) {
    const w = workloadByName.get(bowler.name)!;
    const skill = bowler.bowlingSkill ?? 0.75;
    const role = bowler.bowlingRole ?? 'all_rounder';
    const isPace = (bowler.bowlingStyle ?? 'pace') === 'pace';
    const isSpin = bowler.bowlingStyle === 'spin';

    let score = skill * 22;

    // Distinct bowling-role suitability across phases (soft weights, never rigid locks)
    if (role === 'part_time') {
      // Part-time bowlers are clearly less favourable and primarily used sparingly in middle overs
      score -= phase === 'middle' ? 6 : 22;
      if (w.completedOvers >= 2) score -= 18;
    } else if (role === 'all_rounder') {
      score += 4;
    } else if (role === 'economical') {
      score += phase === 'middle' ? 10 : 5;
    } else if (role === 'strike') {
      score += 6;
    }

    // Phase-specific tactical preferences
    if (phase === 'powerplay') {
      score += isPace ? 20 : 2;
      if (role === 'powerplay') score += 10;
      if (role === 'death') score += 4;
      score += w.remainingOvers * 2.5;
    } else if (phase === 'middle') {
      score += isSpin ? 20 : 8;
      if (role === 'middle') score += 10;
      if (role === 'economical') score += 6;
      if (w.legalBalls >= 6) {
        score += Math.max(-10, Math.min(10, (8.5 - w.economy) * 2.2));
        score += w.wickets * 4.5;
      }
      score += w.remainingOvers * 2;
    } else {
      // Death overs: favor death specialists, high-skill pace, and bowlers in form
      score += isPace ? 16 + skill * 14 : 5 + skill * 6;
      if (role === 'death') score += 12;
      if (role === 'strike') score += 6;
      if (w.legalBalls >= 6) {
        score += Math.max(-8, Math.min(10, (9.5 - w.economy) * 1.8));
        score += w.wickets * 5;
      }
      score += w.remainingOvers * 2;
    }

    // Gentle workload balance so different specialists rotate organically across cycles
    score -= w.completedOvers * 3.5;

    // Controlled deterministic variation (survives restart cleanly & varies across cycles)
    const variation = input.rng
      ? input.rng()
      : deterministicJitter(`${input.cycleSeed ?? 1}:${input.inningsNumber}:${input.overNumber}:${bowler.id}`);
    score += variation * 20;

    if (score > bestScore) {
      bestScore = score;
      bestBowler = bowler;
    }
  }

  return bestBowler.name;
}

/**
 * Reconstructs the authoritative innings state solely from persisted deliveries,
 * reusing shared cricket-rule helpers so simulator, backend, and frontend always agree.
 */
export function reconstructInningsState(
  inningsNumber: number,
  battingTeam: string,
  bowlingTeam: string,
  inningsBalls: BallRecord[],
  oversPerInnings = 20,
  cycleNumber = 1
): ReconstructedState {
  const battingSquad = getSquad(battingTeam).batters;
  const bowlingProfiles = getTeamProfiles(bowlingTeam).bowlers;

  let striker = battingSquad[0];
  let nonStriker = battingSquad[1];
  let nextBatterIndex = 2;
  let legalBalls = 0;
  let totalRuns = 0;
  let wickets = 0;
  let isFreeHit = false;

  for (const ball of inningsBalls) {
    totalRuns += ball.runs;
    if (ball.is_legal) legalBalls += 1;
    if (ball.is_wicket) wickets += 1;

    isFreeHit = advanceFreeHitState(isFreeHit, ball);

    const nextCrease = advanceCreaseState(ball, legalBalls);
    let nextStriker = nextCrease.striker;
    let nextNonStriker = nextCrease.nonStriker;

    // Place incoming batter into whichever crease slot was vacated by dismissal
    if (ball.is_wicket && nextBatterIndex < battingSquad.length) {
      const incoming = battingSquad[nextBatterIndex++];
      if (nextStriker === null) {
        nextStriker = incoming;
      } else if (nextNonStriker === null) {
        nextNonStriker = incoming;
      }
    }

    striker = nextStriker ?? striker;
    nonStriker = nextNonStriker ?? nonStriker;
  }

  const overNumber = Math.floor(legalBalls / 6) + 1;
  const ballNumber = legalBalls % 6;
  const maxOversPerBowler = Math.max(1, Math.ceil(oversPerInnings / 5));

  const currentOverBall = inningsBalls.find((b) => b.over_number === overNumber) ?? null;
  const previousOverBalls = inningsBalls.filter((b) => b.over_number === overNumber - 1);
  const previousOverBowler =
    previousOverBalls.length > 0 ? previousOverBalls[previousOverBalls.length - 1].bowler_name : null;

  const bowlerWorkloads = deriveBowlerWorkloads(bowlingProfiles, inningsBalls, maxOversPerBowler);
  const bowler = selectTacticalBowler({
    inningsNumber,
    overNumber,
    totalOvers: oversPerInnings,
    bowlingSquad: bowlingProfiles,
    workloads: bowlerWorkloads,
    currentOverBowler: currentOverBall?.bowler_name ?? null,
    previousOverBowler,
    cycleSeed: cycleNumber,
  });

  return {
    battingTeam,
    bowlingTeam,
    striker,
    nonStriker,
    bowler,
    nextBatterIndex,
    legalBalls,
    totalRuns,
    wickets,
    overNumber,
    ballNumber,
    isFreeHit,
    previousOverBowler,
    bowlerWorkloads,
  };
}

/**
 * Enforces free-hit dismissal restrictions on a candidate delivery outcome.
 * Disallowed dismissals (bowled, caught, lbw, stumped) are converted to a dot ball.
 */
export function enforceFreeHitRules(
  outcome: DeliveryOutcome,
  isFreeHit: boolean
): DeliveryOutcome {
  if (!isFreeHit || !outcome.isWicket) return outcome;
  if (isDismissalAllowedOnFreeHit(outcome.wicketType)) return outcome;

  return {
    ...outcome,
    isWicket: false,
    wicketType: null,
    eventLabel: outcome.extraType === 'none' ? String(outcome.runs) : outcome.eventLabel,
  };
}

export type BattingPhase = 'powerplay' | 'middle' | 'death';

export interface MatchContext {
  innings: 1 | 2;
  over: number;
  legalBalls: number;
  score: number;
  wickets: number;
  wicketsRemaining: number;
  totalOvers: number;
  currentRunRate: number;
  target: number | null;
  runsRequired: number | null;
  ballsRemaining: number;
  requiredRunRate: number | null;
  phase: BattingPhase;
  status: MatchRecord['status'];
}

interface OutcomeModifiers {
  fourMult: number;
  sixMult: number;
  rotationMult: number;
  dotMult: number;
  wicketMult: number;
}

export function deriveMatchContext(input: {
  innings: 1 | 2;
  over: number;
  legalBalls: number;
  score: number;
  wickets: number;
  totalOvers: number;
  target: number | null;
  status: MatchRecord['status'];
}): MatchContext {
  const maxBalls = input.totalOvers * 6;
  const ballsRemaining = Math.max(0, maxBalls - input.legalBalls);
  const wicketsRemaining = Math.max(0, 10 - input.wickets);
  const currentRunRate = calculateRunRate(input.score, input.legalBalls);
  const runsRequired =
    input.innings === 2 && input.target !== null
      ? Math.max(0, input.target - input.score)
      : null;
  const requiredRunRate =
    runsRequired !== null && ballsRemaining > 0
      ? Number(((runsRequired * 6) / ballsRemaining).toFixed(2))
      : null;

  return {
    innings: input.innings,
    over: input.over,
    legalBalls: input.legalBalls,
    score: input.score,
    wickets: input.wickets,
    wicketsRemaining,
    totalOvers: input.totalOvers,
    currentRunRate,
    target: input.innings === 2 ? input.target : null,
    runsRequired,
    ballsRemaining,
    requiredRunRate,
    phase: getBattingPhaseForOver(input.over),
    status: input.status,
  };
}

function getPhaseModifiers(
  phase: BattingPhase,
  batter: PlayerProfile,
  bowler: PlayerProfile
): OutcomeModifiers {
  const isSpin = bowler.bowlingStyle === 'spin';

  if (phase === 'powerplay') {
    return {
      fourMult: 1.2,
      sixMult: 1.1,
      rotationMult: 0.94,
      dotMult: 1.04,
      wicketMult: 1.02,
    };
  }

  if (phase === 'middle') {
    return {
      fourMult: isSpin ? 0.86 : 0.92,
      sixMult: isSpin ? 0.88 : 0.82,
      rotationMult: 1.14,
      dotMult: isSpin ? 0.92 : 0.96,
      wicketMult: isSpin ? 0.96 : 0.88,
    };
  }

  // Death overs: stronger boundary intent + elevated wicket risk; finishers excel here
  const finisherBoost = batter.battingRole === 'finisher' ? 1.14 : 1.0;
  return {
    fourMult: 1.24 * (batter.battingRole === 'finisher' ? 1.08 : 1.0),
    sixMult: 1.48 * finisherBoost,
    rotationMult: 0.86,
    dotMult: 0.86,
    wicketMult: batter.battingRole === 'tailender' ? 1.45 : 1.32,
  };
}

function getChasePressureModifiers(context: MatchContext): OutcomeModifiers {
  if (context.innings !== 2 || context.requiredRunRate === null) {
    return { fourMult: 1, sixMult: 1, rotationMult: 1, dotMult: 1, wicketMult: 1 };
  }

  const rrr = context.requiredRunRate;
  if (rrr <= 7.5) {
    // Comfortable chase: calm accumulation
    return { fourMult: 0.94, sixMult: 0.88, rotationMult: 1.1, dotMult: 1.02, wicketMult: 0.86 };
  }
  if (rrr <= 10.5) {
    // Moderate pressure
    return { fourMult: 1.08, sixMult: 1.12, rotationMult: 1.02, dotMult: 0.96, wicketMult: 1.06 };
  }
  if (rrr <= 14) {
    // High pressure
    return { fourMult: 1.24, sixMult: 1.36, rotationMult: 0.88, dotMult: 0.88, wicketMult: 1.26 };
  }
  // Extreme pressure (bounded so outcomes stay plausible)
  return { fourMult: 1.38, sixMult: 1.62, rotationMult: 0.78, dotMult: 0.84, wicketMult: 1.48 };
}

function getWicketsInHandModifiers(
  context: MatchContext,
  batter: PlayerProfile
): OutcomeModifiers {
  const inHand = context.wicketsRemaining;
  if (inHand >= 7) {
    return { fourMult: 1.08, sixMult: 1.08, rotationMult: 1, dotMult: 0.96, wicketMult: 1.04 };
  }
  if (inHand >= 4) {
    return { fourMult: 1, sixMult: 1, rotationMult: 1, dotMult: 1, wicketMult: 1 };
  }

  // Low wickets remaining (<= 3): preserve wickets unless chase pressure forces big hits
  const urgentChase = context.innings === 2 && context.requiredRunRate !== null && context.requiredRunRate > 10.5;
  if (batter.battingRole === 'tailender') {
    return urgentChase
      ? { fourMult: 0.95, sixMult: 1.05, rotationMult: 0.9, dotMult: 1.05, wicketMult: 1.25 }
      : { fourMult: 0.8, sixMult: 0.75, rotationMult: 0.95, dotMult: 1.15, wicketMult: 1.15 };
  }

  return urgentChase
    ? { fourMult: 1.02, sixMult: 1.08, rotationMult: 0.96, dotMult: 0.96, wicketMult: 1.08 }
    : { fourMult: 0.82, sixMult: 0.78, rotationMult: 1.12, dotMult: 1.08, wicketMult: 0.8 };
}

export interface DeliverySampleOptions {
  batter?: PlayerProfile;
  bowler?: PlayerProfile;
  context?: MatchContext;
  rng?: () => number;
}

export interface DeliveryProbabilities {
  wicket: number;
  wide: number;
  noball: number;
  legbye: number;
  six: number;
  four: number;
  twoPlus: number;
  one: number;
  dot: number;
  dismissalWeights: Record<WicketType, number>;
}

/**
 * Computes normalized delivery probabilities weighted by:
 * 1) batter profile & skill
 * 2) bowler profile & skill
 * 3) match phase (powerplay / middle / death)
 * 4) second-innings chase pressure (required run rate)
 * 5) wickets remaining in hand
 */
export function computeDeliveryProbabilities(
  batter: PlayerProfile,
  bowler: PlayerProfile,
  context?: MatchContext
): DeliveryProbabilities {
  const roleMod = BATTING_ROLE_MODIFIERS[batter.battingRole];
  const bowlStyle = bowler.bowlingStyle ?? 'pace';
  const bowlProfile = BOWLING_STYLE_PROFILES[bowlStyle];
  const bowlSkill = bowler.bowlingSkill ?? 0.75;
  const batSkill = batter.battingSkill;

  // Relative edge: positive favours the batter, negative favours the bowler
  const skillEdge = batSkill - bowlSkill;
  const batEdgeMult = Math.max(0.65, Math.min(1.4, 1 + skillEdge * 0.55));
  const bowlEdgeMult = Math.max(0.65, Math.min(1.45, 1 - skillEdge * 0.6));

  const neutral: OutcomeModifiers = { fourMult: 1, sixMult: 1, rotationMult: 1, dotMult: 1, wicketMult: 1 };
  const phaseMod = context ? getPhaseModifiers(context.phase, batter, bowler) : neutral;
  const chaseMod = context ? getChasePressureModifiers(context) : neutral;
  const wicketsMod = context ? getWicketsInHandModifiers(context, batter) : neutral;

  const wicket = Math.max(
    0.015,
    Math.min(0.2, 0.048 * roleMod.wicketMult * bowlProfile.wicketMult * bowlEdgeMult * phaseMod.wicketMult * chaseMod.wicketMult * wicketsMod.wicketMult)
  );
  const wide = Math.max(0.012, Math.min(0.07, bowlProfile.wideProb * (1.15 - bowlSkill * 0.3)));
  const noball = Math.max(0.004, Math.min(0.03, bowlProfile.noBallProb * (1.15 - bowlSkill * 0.3)));
  const legbye = 0.022;

  const six = Math.max(
    0.008,
    Math.min(0.24, 0.055 * roleMod.sixMult * bowlProfile.boundaryMult * batEdgeMult * phaseMod.sixMult * chaseMod.sixMult * wicketsMod.sixMult)
  );
  const four = Math.max(
    0.02,
    Math.min(0.28, 0.1 * roleMod.boundaryMult * bowlProfile.boundaryMult * batEdgeMult * phaseMod.fourMult * chaseMod.fourMult * wicketsMod.fourMult)
  );
  const twoPlus = Math.max(
    0.03,
    Math.min(0.16, 0.085 * roleMod.rotationMult * phaseMod.rotationMult * chaseMod.rotationMult * wicketsMod.rotationMult)
  );
  const one = Math.max(
    0.12,
    Math.min(0.48, 0.32 * roleMod.rotationMult * phaseMod.rotationMult * chaseMod.rotationMult * wicketsMod.rotationMult)
  );
  const dot = Math.max(
    0.12,
    Math.min(0.58, 0.31 * roleMod.dotMult * phaseMod.dotMult * chaseMod.dotMult * wicketsMod.dotMult)
  );

  const total = wicket + wide + noball + legbye + six + four + twoPlus + one + dot;
  return {
    wicket: wicket / total,
    wide: wide / total,
    noball: noball / total,
    legbye: legbye / total,
    six: six / total,
    four: four / total,
    twoPlus: twoPlus / total,
    one: one / total,
    dot: dot / total,
    dismissalWeights: bowlProfile.dismissalWeights,
  };
}

function pickWicketType(weights: Record<WicketType, number>, rng: () => number): WicketType {
  const entries = Object.entries(weights) as Array<[WicketType, number]>;
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  const roll = rng() * total;
  let acc = 0;
  for (const [type, weight] of entries) {
    acc += weight;
    if (roll < acc) return type;
  }
  return 'caught';
}

export function sampleDelivery(
  overNumber: number,
  wickets: number,
  isFreeHit = false,
  options: DeliverySampleOptions = {}
): DeliveryOutcome {
  const batter = options.batter ?? getBatterProfile(null);
  const bowler = options.bowler ?? getBowlerProfile(null);
  const rng = options.rng ?? Math.random;
  const context = options.context ?? deriveMatchContext({
    innings: 1,
    over: overNumber,
    legalBalls: Math.max(0, (overNumber - 1) * 6),
    score: 0,
    wickets,
    totalOvers: 20,
    target: null,
    status: 'live',
  });
  const probs = computeDeliveryProbabilities(batter, bowler, context);
  const roll = rng();

  let cursor = probs.wicket;
  if (roll < cursor) {
    const wicketType = pickWicketType(probs.dismissalWeights, rng);
    return enforceFreeHitRules(
      {
        runs: 0,
        batterRuns: 0,
        extraRuns: 0,
        extraType: 'none',
        isLegal: true,
        isWicket: true,
        wicketType,
        eventLabel: 'W',
      },
      isFreeHit
    );
  }

  cursor += probs.wide;
  if (roll < cursor) {
    const wideRoll = rng();
    const extra = wideRoll < 0.04 ? 3 : wideRoll < 0.16 ? 2 : 1;
    return {
      runs: extra,
      batterRuns: 0,
      extraRuns: extra,
      extraType: 'wide',
      isLegal: false,
      isWicket: false,
      wicketType: null,
      eventLabel: extra > 1 ? `WD+${extra - 1}` : 'WD',
    };
  }

  cursor += probs.noball;
  if (roll < cursor) {
    const hitRoll = rng();
    const hit = hitRoll < 0.25 ? 4 : hitRoll < 0.4 ? 1 : 0;
    return {
      runs: 1 + hit,
      batterRuns: hit,
      extraRuns: 1,
      extraType: 'noball',
      isLegal: false,
      isWicket: false,
      wicketType: null,
      eventLabel: hit > 0 ? `NB+${hit}` : 'NB',
    };
  }

  cursor += probs.legbye;
  if (roll < cursor) {
    const extra = rng() < 0.25 ? 2 : 1;
    const isBye = rng() < 0.3;
    return {
      runs: extra,
      batterRuns: 0,
      extraRuns: extra,
      extraType: isBye ? 'bye' : 'legbye',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventLabel: isBye ? `${extra}B` : `${extra}LB`,
    };
  }

  cursor += probs.six;
  if (roll < cursor) {
    return {
      runs: 6,
      batterRuns: 6,
      extraRuns: 0,
      extraType: 'none',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventLabel: '6',
    };
  }

  cursor += probs.four;
  if (roll < cursor) {
    return {
      runs: 4,
      batterRuns: 4,
      extraRuns: 0,
      extraType: 'none',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventLabel: '4',
    };
  }

  cursor += probs.twoPlus;
  if (roll < cursor) {
    const r = rng() < 0.08 ? 3 : 2;
    return {
      runs: r,
      batterRuns: r,
      extraRuns: 0,
      extraType: 'none',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventLabel: String(r),
    };
  }

  cursor += probs.one;
  if (roll < cursor) {
    return {
      runs: 1,
      batterRuns: 1,
      extraRuns: 0,
      extraType: 'none',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      eventLabel: '1',
    };
  }

  return {
    runs: 0,
    batterRuns: 0,
    extraRuns: 0,
    extraType: 'none',
    isLegal: true,
    isWicket: false,
    wicketType: null,
    eventLabel: '0',
  };
}

export interface MatchLifecycleOutcome {
  inningsCompleted: boolean;
  matchCompleted: boolean;
  nextStatus: MatchRecord['status'];
  nextTargetRuns: number | null;
  winnerText: string | null;
}

/**
 * Pure, deterministic T20 lifecycle evaluator for both innings transitions and match results.
 * Never invents a winner when target data is unavailable.
 */
export function evaluateMatchLifecycle(input: {
  currentInnings: 1 | 2;
  totalRuns: number;
  legalBalls: number;
  wickets: number;
  maxLegalBalls: number;
  targetRuns: number | null;
  battingTeam: string;
  bowlingTeam: string;
}): MatchLifecycleOutcome {
  const chased =
    input.currentInnings === 2 &&
    input.targetRuns !== null &&
    input.totalRuns >= input.targetRuns;
  const allOut = input.wickets >= 10;
  const oversDone = input.legalBalls >= input.maxLegalBalls;
  const inningsCompleted = chased || allOut || oversDone;

  if (!inningsCompleted) {
    return {
      inningsCompleted: false,
      matchCompleted: false,
      nextStatus: 'live',
      nextTargetRuns: null,
      winnerText: null,
    };
  }

  if (input.currentInnings === 1) {
    return {
      inningsCompleted: true,
      matchCompleted: false,
      nextStatus: 'innings_break',
      nextTargetRuns: input.totalRuns + 1,
      winnerText: null,
    };
  }

  let winnerText: string | null = null;
  if (input.targetRuns !== null) {
    if (chased) {
      const wicketsLeft = Math.max(1, 10 - input.wickets);
      winnerText = `${input.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
    } else if (input.totalRuns === input.targetRuns - 1) {
      winnerText = 'Match tied';
    } else {
      const runMargin = Math.max(1, input.targetRuns - 1 - input.totalRuns);
      winnerText = `${input.bowlingTeam} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`;
    }
  }

  return {
    inningsCompleted: true,
    matchCompleted: true,
    nextStatus: 'completed',
    nextTargetRuns: null,
    winnerText,
  };
}

/**
 * Determines whether a completed demo match has waited long enough (using persisted
 * `updated_at`, never in-memory counters) to start a fresh cycle safely across restarts.
 */
export function shouldAdvanceCompletedDemoCycle(
  match: Pick<MatchRecord, 'status' | 'is_demo' | 'updated_at'>,
  nowMs: number,
  minCooldownMs: number
): boolean {
  if (match.status !== 'completed' || !match.is_demo) return false;
  const updatedMs = Date.parse(match.updated_at);
  if (!Number.isFinite(updatedMs)) return true;
  return nowMs - updatedMs >= minCooldownMs;
}

export class MatchSimulator {
  private readonly wsHub: MatchWebSocketHub;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly inFlight = new Set<string>();

  constructor(wsHub: MatchWebSocketHub) {
    this.wsHub = wsHub;
  }

  public isRunning(matchId: string): boolean {
    return this.timers.has(matchId);
  }

  public async start(matchId: string, persistFlag = true): Promise<boolean> {
    if (this.timers.has(matchId)) {
      return false; // Prevent duplicate simulator loops on restart or repeated calls
    }

    if (persistFlag) {
      await repo.updateMatchSimulatorFlag(matchId, true);
    }

    const intervalMs = getEnv().SIMULATOR_INTERVAL_MS;
    // Run first tick shortly, then every intervalMs (<= 3000ms)
    const timer = setInterval(() => {
      void this.tick(matchId).catch((err) => {
        console.error(`[sim:${matchId}] tick failed:`, err instanceof Error ? err.message : err);
      });
    }, intervalMs);

    this.timers.set(matchId, timer);
    console.log(`[sim:${matchId}] started (interval=${intervalMs}ms)`);
    return true;
  }

  public async stop(matchId: string, persistFlag = true): Promise<void> {
    const timer = this.timers.get(matchId);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(matchId);
    }
    if (persistFlag) {
      await repo.updateMatchSimulatorFlag(matchId, false);
    }
    console.log(`[sim:${matchId}] stopped`);
  }

  public stopAll(): void {
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();
  }

  public async resetCycle(matchId: string): Promise<MatchRecord> {
    const updated = await repo.startNewMatchCycle(matchId);
    this.wsHub.broadcastEvent(matchId, {
      type: 'cycle_reset',
      data: { match_id: matchId, cycle_number: updated.cycle_number },
    });
    return updated;
  }

  public async tick(matchId: string): Promise<BallRecord | null> {
    if (this.inFlight.has(matchId)) return null;
    this.inFlight.add(matchId);

    try {
      const match = await repo.getMatchById(matchId);
      if (!match) return null;

      // Restart-safe demo cycle advancement based on persisted `updated_at`
      if (match.status === 'completed') {
        const cooldownMs = Math.min(2500, getEnv().SIMULATOR_INTERVAL_MS);
        if (!shouldAdvanceCompletedDemoCycle(match, Date.now(), cooldownMs)) {
          return null;
        }
        const advanced = await repo.advanceDemoCycleIfCompleted(
          matchId,
          match.cycle_number,
          match.team_a,
          match.team_b
        );
        if (advanced) {
          this.wsHub.broadcastEvent(matchId, {
            type: 'cycle_reset',
            data: { match_id: matchId, cycle_number: advanced.cycle_number },
          });
        }
        return null;
      }

      const [inningsList, cycleBalls] = await Promise.all([
        repo.getInningsForCycle(matchId, match.cycle_number),
        repo.getBallsForCycle(matchId, match.cycle_number),
      ]);

      const currentInningsNum = match.current_innings === 2 ? 2 : 1;
      const inningsMeta = inningsList.find((i) => i.innings_number === currentInningsNum);
      const firstInningsMeta = inningsList.find((i) => i.innings_number === 1);

      // Never generate another delivery if the active innings is already completed
      if (inningsMeta?.status === 'completed') {
        return null;
      }

      const battingTeam =
        inningsMeta?.batting_team ?? (currentInningsNum === 1 ? match.team_a : match.team_b);
      const bowlingTeam =
        inningsMeta?.bowling_team ?? (currentInningsNum === 1 ? match.team_b : match.team_a);

      const inningsBalls = cycleBalls.filter((b) => b.innings === currentInningsNum);
      const state = reconstructInningsState(
        currentInningsNum,
        battingTeam,
        bowlingTeam,
        inningsBalls,
        match.overs_per_innings,
        match.cycle_number
      );

      const targetRuns =
        currentInningsNum === 2
          ? (inningsMeta?.target_runs ?? (firstInningsMeta ? firstInningsMeta.total_runs + 1 : null))
          : null;

      const matchContext = deriveMatchContext({
        innings: currentInningsNum,
        over: state.overNumber,
        legalBalls: state.legalBalls,
        score: state.totalRuns,
        wickets: state.wickets,
        totalOvers: match.overs_per_innings,
        target: targetRuns,
        status: match.status,
      });

      const batterProfile = getBatterProfile(state.striker);
      const bowlerProfile = getBowlerProfile(state.bowler);
      const outcome = enforceFreeHitRules(
        sampleDelivery(state.overNumber, state.wickets, state.isFreeHit, {
          batter: batterProfile,
          bowler: bowlerProfile,
          context: matchContext,
        }),
        state.isFreeHit
      );
      const newLegalBalls = state.legalBalls + (outcome.isLegal ? 1 : 0);
      const newTotalRuns = state.totalRuns + outcome.runs;
      const newWickets = state.wickets + (outcome.isWicket ? 1 : 0);
      const maxLegalBalls = match.overs_per_innings * 6;
      const ballNumber = outcome.isLegal ? ((newLegalBalls - 1) % 6) + 1 : state.ballNumber;

      const lifecycle = evaluateMatchLifecycle({
        currentInnings: currentInningsNum,
        totalRuns: newTotalRuns,
        legalBalls: newLegalBalls,
        wickets: newWickets,
        maxLegalBalls,
        targetRuns,
        battingTeam,
        bowlingTeam,
      });

      const dismissedBatter = outcome.isWicket
        ? (outcome.wicketType === 'run_out' && Math.random() < 0.3 ? state.nonStriker : state.striker)
        : null;

      // 1. Persist ball atomically FIRST (assigns monotonic seq & scores completed over)
      const commitResult = await repo.commitBallAtomic({
        matchId,
        innings: currentInningsNum,
        overNumber: state.overNumber,
        ballNumber,
        runs: outcome.runs,
        batterRuns: outcome.batterRuns,
        extraRuns: outcome.extraRuns,
        extraType: outcome.extraType,
        isLegal: outcome.isLegal,
        isWicket: outcome.isWicket,
        wicketType: outcome.wicketType,
        dismissedBatter,
        strikerName: state.striker,
        nonStrikerName: state.nonStriker,
        bowlerName: state.bowler,
        battingTeam,
        bowlingTeam,
        eventLabel: outcome.eventLabel,
        inningsCompleted: lifecycle.inningsCompleted,
        matchCompleted: lifecycle.matchCompleted,
        winnerText: lifecycle.winnerText,
        nextTargetRuns: lifecycle.nextTargetRuns,
      });

      // Mark `innings_break` explicitly when Innings 1 finishes (resumes seamlessly on next 2.5s tick)
      if (lifecycle.nextStatus === 'innings_break') {
        await repo.updateMatchStatus(matchId, 'innings_break');
      }

      const committedBall = commitResult.ball;

      // 2. Broadcast ball immediately WITHOUT waiting for LLM commentary
      this.wsHub.broadcastBall(matchId, committedBall);

      // 3. Broadcast prediction scoring event if the over completed
      if (commitResult.overCompleted && commitResult.scoredPredictions.length > 0) {
        this.wsHub.broadcastEvent(matchId, {
          type: 'prediction_scored',
          data: {
            innings: currentInningsNum,
            over_number: state.overNumber,
            actual_runs: commitResult.overRuns,
            actual_bucket: getBucketForRuns(commitResult.overRuns),
            count: commitResult.scoredPredictions.length,
          },
        });
      }

      // 4. Generate AI commentary asynchronously (fire-and-forget, never blocks live feed)
      void this.populateCommentaryAsync(matchId, committedBall);

      // 4b. Fire background Web Push notifications for wickets (non-blocking)
      if (committedBall.is_wicket) {
        const updatedForPush = [...inningsBalls, committedBall];
        const pushBoard = buildInningsScoreboard(currentInningsNum, updatedForPush, match.overs_per_innings, inningsMeta);
        void sendWicketPushNotifications(
          matchId,
          committedBall,
          `${committedBall.batting_team} ${pushBoard.totalRuns}/${pushBoard.wickets}`
        );
      }

      // 5. Optional secondary feature: async 3-highlight innings summary when innings ends
      if (lifecycle.inningsCompleted) {
        const updatedBalls = [...inningsBalls, committedBall];
        const summaryScoreboard = buildInningsScoreboard(currentInningsNum, updatedBalls, match.overs_per_innings, inningsMeta);
        void this.populateSummaryAsync(matchId, match.cycle_number, currentInningsNum, summaryScoreboard);
      }

      return committedBall;
    } finally {
      this.inFlight.delete(matchId);
    }
  }

  private async populateCommentaryAsync(matchId: string, ball: BallRecord): Promise<void> {
    try {
      const hasActiveViewers = this.wsHub.getClientCount(matchId) > 0;
      const commentary = await generateBallCommentary(ball, { hasActiveViewers });
      const saved = await repo.saveCommentary({
        matchId,
        ballId: ball.id,
        seq: ball.seq,
        text: commentary.text,
        provider: commentary.provider,
      });
      if (saved) {
        this.wsHub.broadcastEvent(matchId, {
          type: 'commentary',
          seq: ball.seq,
          data: {
            match_id: matchId,
            ball_id: ball.id,
            seq: ball.seq,
            text: saved.text,
            provider: saved.provider,
          },
        });
      }
    } catch (err) {
      console.warn(`[sim:${matchId}] async commentary skipped:`, err instanceof Error ? err.message : err);
    }
  }

  private async populateSummaryAsync(
    matchId: string,
    cycleNumber: number,
    inningsNumber: number,
    scoreboard: ReturnType<typeof buildInningsScoreboard>
  ): Promise<void> {
    try {
      const summaryResult = await generateInningsSummaryWithMeta(scoreboard);
      recordSummaryProvider(matchId, cycleNumber, inningsNumber, summaryResult.provider);
      await repo.updateInningsSummary(matchId, cycleNumber, inningsNumber, summaryResult.lines);
      this.wsHub.broadcastEvent(matchId, {
        type: 'summary',
        data: { innings_number: inningsNumber, summary: summaryResult.lines, provider: summaryResult.provider },
      });
    } catch (err) {
      console.warn(`[sim:${matchId}] async innings summary skipped:`, err instanceof Error ? err.message : err);
    }
  }
}
