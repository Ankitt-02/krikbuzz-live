import { describe, expect, it } from 'vitest';
import {
  createSeededRng,
  getBatterProfile,
  getBowlerProfile,
} from '../src/services/playerProfiles';
import {
  computeDeliveryProbabilities,
  sampleDelivery,
} from '../src/services/simulator';

function simulateBalls(
  count: number,
  seed: number,
  batterId: string,
  bowlerId: string
) {
  const rng = createSeededRng(seed);
  const batter = getBatterProfile(batterId);
  const bowler = getBowlerProfile(bowlerId);

  let runs = 0;
  let boundaries = 0;
  let sixes = 0;
  let wickets = 0;
  let stumped = 0;
  let caught = 0;
  let bowled = 0;
  let extras = 0;
  let dots = 0;
  let legal = 0;

  for (let i = 0; i < count; i++) {
    const out = sampleDelivery(5, 2, false, { batter, bowler, rng });
    runs += out.runs;
    extras += out.extraRuns;
    if (out.isLegal) legal += 1;
    if (out.batterRuns === 4 || out.batterRuns === 6) boundaries += 1;
    if (out.batterRuns === 6) sixes += 1;
    if (out.runs === 0 && !out.isWicket) dots += 1;
    if (out.isWicket) {
      wickets += 1;
      if (out.wicketType === 'stumped') stumped += 1;
      if (out.wicketType === 'caught') caught += 1;
      if (out.wicketType === 'bowled') bowled += 1;
    }
  }

  return { runs, boundaries, sixes, wickets, stumped, caught, bowled, extras, dots, legal };
}

describe('player-specific batting and bowling profiles', () => {
  it('assigns distinct, stable profiles by player ID and name', () => {
    const suryaById = getBatterProfile('mum-s-yadav');
    const suryaByName = getBatterProfile('S. Yadav');
    expect(suryaById.id).toBe('mum-s-yadav');
    expect(suryaByName.id).toBe(suryaById.id);
    expect(suryaById.battingRole).toBe('aggressor');

    const kohli = getBatterProfile('blr-v-kohli');
    expect(kohli.battingRole).toBe('anchor');

    const bumrah = getBowlerProfile('mum-j-bumrah');
    expect(bumrah.bowlingStyle).toBe('pace');

    const chawla = getBowlerProfile('mum-p-chawla');
    expect(chawla.bowlingStyle).toBe('spin');
  });

  it('produces valid normalized probabilities summing to 1 for every role combination', () => {
    const batters = ['mum-r-sharma', 'blr-v-kohli', 'mum-s-yadav', 'mum-h-pandya', 'mum-j-bumrah'];
    const bowlers = ['mum-j-bumrah', 'mum-p-chawla'];

    for (const bId of batters) {
      for (const bwId of bowlers) {
        const p = computeDeliveryProbabilities(getBatterProfile(bId), getBowlerProfile(bwId));
        const sum = p.wicket + p.wide + p.noball + p.legbye + p.six + p.four + p.twoPlus + p.one + p.dot;
        expect(sum).toBeCloseTo(1, 6);
        for (const v of [p.wicket, p.wide, p.noball, p.legbye, p.six, p.four, p.twoPlus, p.one, p.dot]) {
          expect(v).toBeGreaterThan(0);
          expect(v).toBeLessThan(1);
        }
      }
    }
  });

  it('gives aggressor and finisher higher boundary intent than anchor', () => {
    const bowler = getBowlerProfile('blr-m-siraj');
    const anchor = computeDeliveryProbabilities(getBatterProfile('blr-v-kohli'), bowler);
    const aggressor = computeDeliveryProbabilities(getBatterProfile('mum-s-yadav'), bowler);
    const finisher = computeDeliveryProbabilities(getBatterProfile('mum-h-pandya'), bowler);

    expect(aggressor.four + aggressor.six).toBeGreaterThan(anchor.four + anchor.six);
    expect(finisher.four + finisher.six).toBeGreaterThan(anchor.four + anchor.six);
    expect(aggressor.six).toBeGreaterThan(anchor.six);
    expect(anchor.one + anchor.twoPlus).toBeGreaterThan(aggressor.one + aggressor.twoPlus);
  });

  it('gives tailender higher dismissal risk and lower boundary rate than established batter', () => {
    const bowler = getBowlerProfile('blr-m-siraj');
    const opener = computeDeliveryProbabilities(getBatterProfile('mum-r-sharma'), bowler);
    const anchor = computeDeliveryProbabilities(getBatterProfile('blr-v-kohli'), bowler);
    const tail = computeDeliveryProbabilities(getBatterProfile('mum-j-bumrah'), bowler);

    expect(tail.wicket).toBeGreaterThan(opener.wicket * 1.8);
    expect(tail.wicket).toBeGreaterThan(anchor.wicket * 2.0);
    expect(tail.four + tail.six).toBeLessThan(opener.four + opener.six);
  });

  it('produces distinctly different dismissal distributions for pace vs spin', () => {
    // 1,200 overs (7,200 balls) per bowling style with fixed seed
    const pace = simulateBalls(7200, 42, 'mum-r-sharma', 'mum-j-bumrah');
    const spin = simulateBalls(7200, 42, 'mum-r-sharma', 'mum-p-chawla');

    expect(spin.stumped).toBeGreaterThan(pace.stumped * 4);
    expect(pace.caught).toBeGreaterThan(0);
    expect(pace.bowled).toBeGreaterThan(0);
    // Pace stumping is rare but not strictly impossible in the weight table
    expect(getBowlerProfile('mum-j-bumrah').bowlingStyle).toBe('pace');
    expect(computeDeliveryProbabilities(getBatterProfile('mum-r-sharma'), getBowlerProfile('mum-j-bumrah')).dismissalWeights.stumped).toBeGreaterThan(0);
  });

  it('passes a seeded 1,000+ over statistical sanity simulation across profiles', () => {
    // 250 overs (1,500 balls) each for 4 distinct batting roles = 1,000 overs total (6,000 balls)
    const ballsPerRole = 1500;
    const anchor = simulateBalls(ballsPerRole, 101, 'blr-v-kohli', 'blr-m-siraj');
    const aggressor = simulateBalls(ballsPerRole, 102, 'mum-s-yadav', 'blr-m-siraj');
    const finisher = simulateBalls(ballsPerRole, 103, 'mum-h-pandya', 'blr-m-siraj');
    const tailender = simulateBalls(ballsPerRole, 104, 'mum-j-bumrah', 'blr-m-siraj');

    // Relative ordering assertions
    expect(aggressor.boundaries).toBeGreaterThan(anchor.boundaries);
    expect(finisher.boundaries).toBeGreaterThan(anchor.boundaries);
    expect(tailender.wickets).toBeGreaterThan(anchor.wickets * 2);
    expect(tailender.boundaries).toBeLessThan(aggressor.boundaries * 0.45);

    // Broad T20 sanity bounds across the full 1,000 overs
    const totalBalls = ballsPerRole * 4;
    const totalWickets = anchor.wickets + aggressor.wickets + finisher.wickets + tailender.wickets;
    const totalBoundaries = anchor.boundaries + aggressor.boundaries + finisher.boundaries + tailender.boundaries;
    const totalRuns = anchor.runs + aggressor.runs + finisher.runs + tailender.runs;
    const totalLegal = anchor.legal + aggressor.legal + finisher.legal + tailender.legal;
    const runRate = (totalRuns * 6) / totalLegal;

    expect(totalWickets / totalBalls).toBeGreaterThan(0.03);
    expect(totalWickets / totalBalls).toBeLessThan(0.11);
    expect(totalBoundaries / totalBalls).toBeGreaterThan(0.08);
    expect(totalBoundaries / totalBalls).toBeLessThan(0.28);
    expect(runRate).toBeGreaterThan(5.0);
    expect(runRate).toBeLessThan(12.0);
  });

  it('produces identical outcomes for identical RNG seeds', () => {
    const a = simulateBalls(120, 9999, 'mum-s-yadav', 'mum-p-chawla');
    const b = simulateBalls(120, 9999, 'mum-s-yadav', 'mum-p-chawla');
    expect(a).toEqual(b);
  });
});
