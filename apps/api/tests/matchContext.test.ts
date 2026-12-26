import { describe, expect, it } from 'vitest';
import {
  createSeededRng,
  getBatterProfile,
  getBowlerProfile,
  getTeamProfiles,
} from '../src/services/playerProfiles';
import {
  computeDeliveryProbabilities,
  deriveMatchContext,
  sampleDelivery,
} from '../src/services/simulator';

function boundaryProb(p: ReturnType<typeof computeDeliveryProbabilities>): number {
  return p.four + p.six;
}

function sumProbs(p: ReturnType<typeof computeDeliveryProbabilities>): number {
  return p.wicket + p.wide + p.noball + p.legbye + p.six + p.four + p.twoPlus + p.one + p.dot;
}

function simulateInnings(seed: number, target: number | null = null) {
  const rng = createSeededRng(seed);
  const battingTeam = target === null ? 'Mumbai Mavericks' : 'Bengaluru Strikers';
  const bowlingTeam = target === null ? 'Bengaluru Strikers' : 'Mumbai Mavericks';
  const batters = getTeamProfiles(battingTeam).batters;
  const bowlers = getTeamProfiles(bowlingTeam).bowlers;

  let legalBalls = 0;
  let score = 0;
  let wickets = 0;
  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextIdx = 2;
  let isFreeHit = false;

  const phaseRuns = { powerplay: 0, middle: 0, death: 0 };
  const phaseBalls = { powerplay: 0, middle: 0, death: 0 };

  while (legalBalls < 120 && wickets < 10 && (target === null || score < target)) {
    const over = Math.floor(legalBalls / 6) + 1;
    const bowler = bowlers[(over - 1) % bowlers.length];
    const batter = batters[strikerIdx];
    const ctx = deriveMatchContext({
      innings: target === null ? 1 : 2,
      over,
      legalBalls,
      score,
      wickets,
      totalOvers: 20,
      target,
      status: 'live',
    });

    const out = sampleDelivery(over, wickets, isFreeHit, { batter, bowler, context: ctx, rng });
    score += out.runs;
    phaseRuns[ctx.phase] += out.runs;
    if (out.isLegal) {
      legalBalls += 1;
      phaseBalls[ctx.phase] += 1;
    }

    if (out.extraType === 'noball') isFreeHit = true;
    else if (out.isLegal) isFreeHit = false;

    if (out.isWicket) {
      wickets += 1;
      if (nextIdx < batters.length) {
        strikerIdx = nextIdx++;
      }
    } else if (
      out.batterRuns % 2 === 1 ||
      ((out.extraType === 'bye' || out.extraType === 'legbye') && out.extraRuns % 2 === 1) ||
      (out.extraType === 'wide' && out.extraRuns > 1 && (out.extraRuns - 1) % 2 === 1)
    ) {
      [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    }

    if (out.isLegal && legalBalls % 6 === 0) {
      [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    }
  }

  return { score, wickets, legalBalls, runRate: (score * 6) / legalBalls, phaseRuns, phaseBalls };
}

describe('match-context-aware delivery simulation', () => {
  const opener = getBatterProfile('mum-r-sharma');
  const finisher = getBatterProfile('mum-h-pandya');
  const tailender = getBatterProfile('mum-j-bumrah');
  const pacer = getBowlerProfile('blr-m-siraj');
  const spinner = getBowlerProfile('mum-p-chawla');

  it('derives accurate MatchContext fields including chase metrics and phase', () => {
    const pp = deriveMatchContext({ innings: 1, over: 4, legalBalls: 18, score: 30, wickets: 1, totalOvers: 20, target: null, status: 'live' });
    expect(pp.phase).toBe('powerplay');
    expect(pp.wicketsRemaining).toBe(9);
    expect(pp.ballsRemaining).toBe(102);
    expect(pp.currentRunRate).toBe(10);
    expect(pp.requiredRunRate).toBeNull();

    const chase = deriveMatchContext({ innings: 2, over: 15, legalBalls: 84, score: 130, wickets: 4, totalOvers: 20, target: 170, status: 'live' });
    expect(chase.phase).toBe('middle');
    expect(chase.runsRequired).toBe(40);
    expect(chase.ballsRemaining).toBe(36);
    expect(chase.requiredRunRate).toBeCloseTo(6.67, 2);
  });

  it('differentiates powerplay vs middle vs death-over probabilities', () => {
    const pp = computeDeliveryProbabilities(
      opener,
      pacer,
      deriveMatchContext({ innings: 1, over: 3, legalBalls: 12, score: 18, wickets: 0, totalOvers: 20, target: null, status: 'live' })
    );
    const mid = computeDeliveryProbabilities(
      opener,
      pacer,
      deriveMatchContext({ innings: 1, over: 11, legalBalls: 60, score: 82, wickets: 2, totalOvers: 20, target: null, status: 'live' })
    );
    const death = computeDeliveryProbabilities(
      opener,
      pacer,
      deriveMatchContext({ innings: 1, over: 18, legalBalls: 102, score: 148, wickets: 4, totalOvers: 20, target: null, status: 'live' })
    );

    expect(boundaryProb(pp)).toBeGreaterThan(boundaryProb(mid));
    expect(mid.one + mid.twoPlus).toBeGreaterThan(pp.one + pp.twoPlus);
    expect(boundaryProb(death)).toBeGreaterThan(boundaryProb(mid));
    expect(death.wicket).toBeGreaterThan(mid.wicket);
    expect(sumProbs(pp)).toBeCloseTo(1, 6);
    expect(sumProbs(mid)).toBeCloseTo(1, 6);
    expect(sumProbs(death)).toBeCloseTo(1, 6);
  });

  it('escalates attacking intent and wicket risk across comfortable, moderate, high, and extreme chase pressure', () => {
    const comfortable = computeDeliveryProbabilities(
      opener,
      pacer,
      deriveMatchContext({ innings: 2, over: 11, legalBalls: 60, score: 90, wickets: 2, totalOvers: 20, target: 165, status: 'live' }) // 75 off 60
    );
    const moderate = computeDeliveryProbabilities(
      opener,
      pacer,
      deriveMatchContext({ innings: 2, over: 15, legalBalls: 84, score: 110, wickets: 3, totalOvers: 20, target: 170, status: 'live' }) // 60 off 36
    );
    const high = computeDeliveryProbabilities(
      opener,
      pacer,
      deriveMatchContext({ innings: 2, over: 18, legalBalls: 102, score: 130, wickets: 4, totalOvers: 20, target: 170, status: 'live' }) // 40 off 18
    );
    const extreme = computeDeliveryProbabilities(
      opener,
      pacer,
      deriveMatchContext({ innings: 2, over: 20, legalBalls: 114, score: 142, wickets: 5, totalOvers: 20, target: 170, status: 'live' }) // 28 off 6
    );

    expect(boundaryProb(moderate)).toBeGreaterThan(boundaryProb(comfortable));
    expect(boundaryProb(high)).toBeGreaterThan(boundaryProb(moderate));
    expect(boundaryProb(extreme)).toBeGreaterThan(boundaryProb(high));
    expect(extreme.wicket).toBeGreaterThan(comfortable.wicket);
  });

  it('accounts for wickets in hand, finisher death-over boost, and tailender vulnerability', () => {
    const highWkts = computeDeliveryProbabilities(
      opener,
      pacer,
      deriveMatchContext({ innings: 1, over: 10, legalBalls: 54, score: 75, wickets: 1, totalOvers: 20, target: null, status: 'live' })
    );
    const lowWkts = computeDeliveryProbabilities(
      opener,
      pacer,
      deriveMatchContext({ innings: 1, over: 10, legalBalls: 54, score: 75, wickets: 7, totalOvers: 20, target: null, status: 'live' })
    );
    expect(boundaryProb(highWkts)).toBeGreaterThan(boundaryProb(lowWkts));
    expect(lowWkts.one + lowWkts.twoPlus).toBeGreaterThan(highWkts.one + highWkts.twoPlus);

    const deathCtx = deriveMatchContext({ innings: 1, over: 19, legalBalls: 108, score: 160, wickets: 4, totalOvers: 20, target: null, status: 'live' });
    const finisherDeath = computeDeliveryProbabilities(finisher, pacer, deathCtx);
    const finisherMid = computeDeliveryProbabilities(
      finisher,
      pacer,
      deriveMatchContext({ innings: 1, over: 11, legalBalls: 60, score: 85, wickets: 4, totalOvers: 20, target: null, status: 'live' })
    );
    expect(finisherDeath.six).toBeGreaterThan(finisherMid.six);

    const tailLowWkts = computeDeliveryProbabilities(
      tailender,
      spinner,
      deriveMatchContext({ innings: 1, over: 18, legalBalls: 102, score: 145, wickets: 8, totalOvers: 20, target: null, status: 'live' })
    );
    expect(tailLowWkts.wicket).toBeGreaterThan(finisherDeath.wicket * 1.4);
    expect(boundaryProb(tailLowWkts)).toBeLessThan(boundaryProb(finisherDeath) * 0.5);
    expect(sumProbs(tailLowWkts)).toBeCloseTo(1, 6);
  });

  it('produces reproducible outcomes for identical context and RNG seed', () => {
    const ctx = deriveMatchContext({ innings: 2, over: 17, legalBalls: 96, score: 135, wickets: 4, totalOvers: 20, target: 175, status: 'live' });
    const a = sampleDelivery(17, 4, false, { batter: finisher, bowler: pacer, context: ctx, rng: createSeededRng(777) });
    const b = sampleDelivery(17, 4, false, { batter: finisher, bowler: pacer, context: ctx, rng: createSeededRng(777) });
    expect(a).toEqual(b);
  });

  it('produces realistic T20 innings statistics across 60 seeded innings', () => {
    let totalScore = 0;
    let totalWickets = 0;
    let totalBalls = 0;
    let ppRuns = 0;
    let ppBalls = 0;
    let midRuns = 0;
    let midBalls = 0;
    let deathRuns = 0;
    let deathBalls = 0;

    for (let i = 1; i <= 60; i++) {
      const inn = simulateInnings(5000 + i, null);
      totalScore += inn.score;
      totalWickets += inn.wickets;
      totalBalls += inn.legalBalls;
      ppRuns += inn.phaseRuns.powerplay;
      ppBalls += inn.phaseBalls.powerplay;
      midRuns += inn.phaseRuns.middle;
      midBalls += inn.phaseBalls.middle;
      deathRuns += inn.phaseRuns.death;
      deathBalls += inn.phaseBalls.death;
      expect(inn.wickets).toBeLessThanOrEqual(10);
      expect(inn.legalBalls).toBeLessThanOrEqual(120);
      expect(inn.score).toBeGreaterThanOrEqual(40);
    }

    const avgScore = totalScore / 60;
    const avgWickets = totalWickets / 60;
    const ppRR = (ppRuns * 6) / ppBalls;
    const midRR = (midRuns * 6) / midBalls;
    const deathRR = (deathRuns * 6) / deathBalls;
    const overallRR = (totalScore * 6) / totalBalls;

    expect(avgScore).toBeGreaterThan(125);
    expect(avgScore).toBeLessThan(215);
    expect(avgWickets).toBeGreaterThan(3.5);
    expect(avgWickets).toBeLessThan(9.5);
    expect(overallRR).toBeGreaterThan(6.5);
    expect(overallRR).toBeLessThan(11.0);
    // Death overs score faster than middle overs in T20 cricket
    expect(deathRR).toBeGreaterThan(midRR);
    expect(ppRR).toBeGreaterThan(5.0);
  });
});
