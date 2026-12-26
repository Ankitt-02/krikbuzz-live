import { describe, expect, it } from 'vitest';
import type { BallRecord } from '@krikbuzz/shared';
import { createSeededRng, getTeamProfiles } from '../src/services/playerProfiles';
import {
  deriveBowlerWorkloads,
  deriveMatchContext,
  reconstructInningsState,
  sampleDelivery,
  selectTacticalBowler,
} from '../src/services/simulator';

function makeBall(overrides: Partial<BallRecord> & { seq: number }): BallRecord {
  return {
    id: `b-${overrides.seq}`,
    match_id: 'demo',
    cycle_number: 1,
    innings: 1,
    over_number: 1,
    ball_number: 1,
    runs: 1,
    batter_runs: 1,
    extra_runs: 0,
    extra_type: 'none',
    is_legal: true,
    is_wicket: false,
    wicket_type: null,
    dismissed_batter: null,
    striker_name: 'V. Kohli',
    non_striker_name: 'F. du Plessis',
    bowler_name: 'J. Bumrah',
    batting_team: 'Bengaluru Strikers',
    bowling_team: 'Mumbai Mavericks',
    event_label: '1',
    created_at: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

function runFull20OverBowlingSim(seed: number, inningsNumber = 1) {
  const battingTeam = inningsNumber === 1 ? 'Bengaluru Strikers' : 'Mumbai Mavericks';
  const bowlingTeam = inningsNumber === 1 ? 'Mumbai Mavericks' : 'Bengaluru Strikers';
  const batters = getTeamProfiles(battingTeam).batters;
  const bowlers = getTeamProfiles(bowlingTeam).bowlers;
  const rng = createSeededRng(seed);

  const balls: BallRecord[] = [];
  const overBowlers: string[] = [];
  let seq = 1;

  while (true) {
    const state = reconstructInningsState(inningsNumber, battingTeam, bowlingTeam, balls, 20, seed);
    if (state.legalBalls >= 120 || state.wickets >= 10) break;

    if (overBowlers.length < state.overNumber) {
      overBowlers.push(state.bowler);
    }

    const batter = batters.find((b) => b.name === state.striker) ?? batters[0];
    const bowler = bowlers.find((bw) => bw.name === state.bowler) ?? bowlers[0];
    const ctx = deriveMatchContext({
      innings: inningsNumber === 2 ? 2 : 1,
      over: state.overNumber,
      legalBalls: state.legalBalls,
      score: state.totalRuns,
      wickets: state.wickets,
      totalOvers: 20,
      target: inningsNumber === 2 ? 175 : null,
      status: 'live',
    });

    const out = sampleDelivery(state.overNumber, state.wickets, state.isFreeHit, {
      batter,
      bowler,
      context: ctx,
      rng,
    });
    const newLegal = state.legalBalls + (out.isLegal ? 1 : 0);
    balls.push(
      makeBall({
        seq: seq++,
        innings: inningsNumber,
        over_number: state.overNumber,
        ball_number: out.isLegal ? ((newLegal - 1) % 6) + 1 : state.ballNumber,
        runs: out.runs,
        batter_runs: out.batterRuns,
        extra_runs: out.extraRuns,
        extra_type: out.extraType,
        is_legal: out.isLegal,
        is_wicket: out.isWicket,
        wicket_type: out.wicketType,
        dismissed_batter: out.isWicket ? state.striker : null,
        striker_name: state.striker,
        non_striker_name: state.nonStriker,
        bowler_name: state.bowler,
        batting_team: battingTeam,
        bowling_team: bowlingTeam,
        event_label: out.eventLabel,
      })
    );
  }

  return { balls, overBowlers, workloads: deriveBowlerWorkloads(bowlers, balls, 4) };
}

describe('tactical T20 bowling rotation and attack depth', () => {
  it('provides 6–7 eligible bowling options per team using existing squad members', () => {
    for (const team of ['Mumbai Mavericks', 'Bengaluru Strikers']) {
      const { batters, bowlers } = getTeamProfiles(team);
      const batterIds = new Set(batters.map((b) => b.id));
      expect(bowlers.length).toBeGreaterThanOrEqual(6);
      expect(bowlers.length).toBeLessThanOrEqual(7);
      // Every bowling option belongs to the existing 11-player squad
      for (const bowler of bowlers) {
        expect(batterIds.has(bowler.id)).toBe(true);
      }
      // Part-time bowlers have lower skill than specialists
      const specialists = bowlers.filter((b) => b.bowlingRole !== 'part_time' && b.bowlingRole !== 'all_rounder');
      const partTimers = bowlers.filter((b) => b.bowlingRole === 'part_time');
      expect(partTimers.length).toBeGreaterThanOrEqual(1);
      const minSpecialistSkill = Math.min(...specialists.map((s) => s.bowlingSkill ?? 0));
      const maxPartTimerSkill = Math.max(...partTimers.map((p) => p.bowlingSkill ?? 0));
      expect(maxPartTimerSkill).toBeLessThan(minSpecialistSkill);
    }
  });

  it('passes all hard bowling constraints and shows variety across 20 seeded full T20 innings', () => {
    const uniquePlans = new Set<string>();
    const bowlersUsedCounts: number[] = [];
    let partTimerOversTotal = 0;
    let specialistOversTotal = 0;

    const mumBowlers = getTeamProfiles('Mumbai Mavericks').bowlers;
    const partTimerNames = new Set(mumBowlers.filter((b) => b.bowlingRole === 'part_time').map((b) => b.name));

    for (let seed = 1; seed <= 20; seed++) {
      const sim = runFull20OverBowlingSim(seed, 1);
      uniquePlans.add(sim.overBowlers.join(','));

      const validNames = new Set(mumBowlers.map((b) => b.name));
      for (const name of sim.overBowlers) {
        expect(validNames.has(name)).toBe(true);
      }

      // No consecutive overs
      for (let i = 1; i < sim.overBowlers.length; i++) {
        expect(sim.overBowlers[i]).not.toBe(sim.overBowlers[i - 1]);
      }

      // Strict 4-over max
      for (const w of sim.workloads) {
        expect(w.completedOvers).toBeLessThanOrEqual(4);
      }

      // Single bowler per over across all balls
      const bowlersPerOver = new Map<number, Set<string>>();
      for (const b of sim.balls) {
        if (!bowlersPerOver.has(b.over_number)) bowlersPerOver.set(b.over_number, new Set());
        bowlersPerOver.get(b.over_number)!.add(b.bowler_name);
      }
      for (const set of bowlersPerOver.values()) {
        expect(set.size).toBe(1);
      }

      const used = sim.workloads.filter((w) => w.legalBalls > 0);
      bowlersUsedCounts.push(used.length);
      for (const w of used) {
        if (partTimerNames.has(w.name)) partTimerOversTotal += w.completedOvers;
        else specialistOversTotal += w.completedOvers;
      }
    }

    // Multiple distinct bowling plans across seeds & realistic depth (>5 bowlers used on average)
    expect(uniquePlans.size).toBeGreaterThanOrEqual(15);
    const avgBowlersUsed = bowlersUsedCounts.reduce((a, b) => a + b, 0) / bowlersUsedCounts.length;
    expect(avgBowlersUsed).toBeGreaterThan(5.0);
    // Frontline & all-rounder bowlers shoulder far more overs than part-timers
    expect(specialistOversTotal).toBeGreaterThan(partTimerOversTotal * 4);
  });

  it('keeps the same bowler during an over even after wides and no-balls', () => {
    const balls: BallRecord[] = [
      makeBall({ seq: 1, over_number: 1, ball_number: 0, bowler_name: 'G. Coetzee', extra_type: 'wide', extra_runs: 1, runs: 1, is_legal: false, event_label: 'WD' }),
      makeBall({ seq: 2, over_number: 1, ball_number: 0, bowler_name: 'G. Coetzee', extra_type: 'noball', extra_runs: 1, runs: 1, is_legal: false, event_label: 'NB' }),
    ];
    const state = reconstructInningsState(1, 'Bengaluru Strikers', 'Mumbai Mavericks', balls, 20, 1);
    expect(state.overNumber).toBe(1);
    expect(state.bowler).toBe('G. Coetzee');
  });

  it('never selects an ineligible bowler who has exhausted 4 overs', () => {
    const squad = getTeamProfiles('Mumbai Mavericks').bowlers;
    const exhaustedBalls: BallRecord[] = [];
    for (let i = 1; i <= 24; i++) {
      exhaustedBalls.push(
        makeBall({
          seq: i,
          over_number: Math.floor((i - 1) / 6) + 1,
          ball_number: ((i - 1) % 6) + 1,
          bowler_name: 'J. Bumrah',
        })
      );
    }
    const workloads = deriveBowlerWorkloads(squad, exhaustedBalls, 4);
    const chosen = selectTacticalBowler({
      inningsNumber: 1,
      overNumber: 18,
      totalOvers: 20,
      bowlingSquad: squad,
      workloads,
      currentOverBowler: null,
      previousOverBowler: 'G. Coetzee',
      cycleSeed: 3,
    });
    expect(chosen).not.toBe('J. Bumrah');
    expect(chosen).not.toBe('G. Coetzee');
  });

  it('prefers pace in powerplay, considers spin in middle overs, and prefers strong pace at the death', () => {
    const squad = getTeamProfiles('Mumbai Mavericks').bowlers;
    const emptyWorkloads = deriveBowlerWorkloads(squad, [], 4);
    const paceNames = new Set(squad.filter((b) => b.bowlingStyle === 'pace').map((b) => b.name));
    const spinNames = new Set(squad.filter((b) => b.bowlingStyle === 'spin').map((b) => b.name));

    let ppPace = 0;
    let midSpin = 0;
    let deathPace = 0;
    for (let seed = 1; seed <= 30; seed++) {
      if (paceNames.has(selectTacticalBowler({ inningsNumber: 1, overNumber: 1, totalOvers: 20, bowlingSquad: squad, workloads: emptyWorkloads, currentOverBowler: null, previousOverBowler: null, cycleSeed: seed }))) {
        ppPace += 1;
      }
      if (spinNames.has(selectTacticalBowler({ inningsNumber: 1, overNumber: 10, totalOvers: 20, bowlingSquad: squad, workloads: emptyWorkloads, currentOverBowler: null, previousOverBowler: null, cycleSeed: seed }))) {
        midSpin += 1;
      }
      if (paceNames.has(selectTacticalBowler({ inningsNumber: 1, overNumber: 19, totalOvers: 20, bowlingSquad: squad, workloads: emptyWorkloads, currentOverBowler: null, previousOverBowler: null, cycleSeed: seed }))) {
        deathPace += 1;
      }
    }

    expect(ppPace).toBeGreaterThanOrEqual(24);
    expect(midSpin).toBeGreaterThanOrEqual(20);
    expect(deathPace).toBeGreaterThanOrEqual(24);
  });

  it('resets bowling workloads between innings and reproduces identically across restarts', () => {
    const first = runFull20OverBowlingSim(42, 1);
    const secondRunSameSeed = runFull20OverBowlingSim(42, 1);
    expect(first.overBowlers).toEqual(secondRunSameSeed.overBowlers);

    const inn2Start = reconstructInningsState(2, 'Mumbai Mavericks', 'Bengaluru Strikers', [], 20, 42);
    expect(inn2Start.bowlerWorkloads.every((w) => w.completedOvers === 0 && w.remainingOvers === 4)).toBe(true);

    const midSnapshot = first.balls.slice(0, 42);
    const restored = reconstructInningsState(1, 'Bengaluru Strikers', 'Mumbai Mavericks', midSnapshot, 20, 42);
    const nextExpectedOver = Math.floor(midSnapshot.filter((b) => b.is_legal).length / 6) + 1;
    expect(restored.bowler).toBe(first.overBowlers[nextExpectedOver - 1]);
  });
});
