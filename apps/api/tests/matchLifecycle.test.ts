import { describe, expect, it } from 'vitest';
import { buildMatchScoreboard, type BallRecord, type InningsRecord, type MatchRecord } from '@krikbuzz/shared';
import { createSeededRng, getTeamProfiles } from '../src/services/playerProfiles';
import {
  deriveMatchContext,
  enforceFreeHitRules,
  evaluateMatchLifecycle,
  reconstructInningsState,
  sampleDelivery,
  shouldAdvanceCompletedDemoCycle,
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
    striker_name: 'R. Sharma',
    non_striker_name: 'I. Kishan',
    bowler_name: 'M. Siraj',
    batting_team: 'Mumbai Mavericks',
    bowling_team: 'Bengaluru Strikers',
    event_label: '1',
    created_at: '2026-12-26T00:00:00.000Z',
    ...overrides,
  };
}

function runFullT20Match(seed: number, startSeq = 1, cycleNumber = 1) {
  const rng = createSeededRng(seed);
  const teamA = 'Mumbai Mavericks';
  const teamB = 'Bengaluru Strikers';
  const allBalls: BallRecord[] = [];
  let seq = startSeq;
  let target: number | null = null;
  let status: MatchRecord['status'] = 'live';
  let winnerText: string | null = null;

  const inningsSnapshots: Array<{ innings: number; battingTeam: string; bowlingTeam: string; runs: number; wickets: number; legalBalls: number }> = [];

  for (const inningsNum of [1, 2] as const) {
    const battingTeam = inningsNum === 1 ? teamA : teamB;
    const bowlingTeam = inningsNum === 1 ? teamB : teamA;
    const batters = getTeamProfiles(battingTeam).batters;
    const bowlers = getTeamProfiles(bowlingTeam).bowlers;
    const innBalls: BallRecord[] = [];

    if (inningsNum === 2) {
      expect(status).toBe('innings_break');
      status = 'live';
    }

    while (true) {
      const state = reconstructInningsState(inningsNum, battingTeam, bowlingTeam, innBalls, 20, cycleNumber);
      const ctx = deriveMatchContext({
        innings: inningsNum,
        over: state.overNumber,
        legalBalls: state.legalBalls,
        score: state.totalRuns,
        wickets: state.wickets,
        totalOvers: 20,
        target,
        status,
      });

      const batter = batters.find((b) => b.name === state.striker) ?? batters[0];
      const bowler = bowlers.find((bw) => bw.name === state.bowler) ?? bowlers[0];
      const out = enforceFreeHitRules(
        sampleDelivery(state.overNumber, state.wickets, state.isFreeHit, { batter, bowler, context: ctx, rng }),
        state.isFreeHit
      );

      const newLegal = state.legalBalls + (out.isLegal ? 1 : 0);
      const newRuns = state.totalRuns + out.runs;
      const newWkts = state.wickets + (out.isWicket ? 1 : 0);

      const ball = makeBall({
        seq: seq++,
        cycle_number: cycleNumber,
        innings: inningsNum,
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
      });
      innBalls.push(ball);
      allBalls.push(ball);

      const lc = evaluateMatchLifecycle({
        currentInnings: inningsNum,
        totalRuns: newRuns,
        legalBalls: newLegal,
        wickets: newWkts,
        maxLegalBalls: 120,
        targetRuns: target,
        battingTeam,
        bowlingTeam,
      });

      if (lc.inningsCompleted) {
        inningsSnapshots.push({ innings: inningsNum, battingTeam, bowlingTeam, runs: newRuns, wickets: newWkts, legalBalls: newLegal });
        status = lc.nextStatus;
        if (inningsNum === 1) target = lc.nextTargetRuns;
        else winnerText = lc.winnerText;
        break;
      }
    }
  }

  return { allBalls, inningsSnapshots, target, status, winnerText, nextSeq: seq };
}

describe('complete T20 match lifecycle', () => {
  it('completes first innings at 20 overs and sets target = score + 1', () => {
    const res = evaluateMatchLifecycle({
      currentInnings: 1,
      totalRuns: 182,
      legalBalls: 120,
      wickets: 5,
      maxLegalBalls: 120,
      targetRuns: null,
      battingTeam: 'Mumbai Mavericks',
      bowlingTeam: 'Bengaluru Strikers',
    });
    expect(res).toEqual({
      inningsCompleted: true,
      matchCompleted: false,
      nextStatus: 'innings_break',
      nextTargetRuns: 183,
      winnerText: null,
    });
  });

  it('completes first innings on 10 wickets before 20 overs', () => {
    const res = evaluateMatchLifecycle({
      currentInnings: 1,
      totalRuns: 144,
      legalBalls: 98,
      wickets: 10,
      maxLegalBalls: 120,
      targetRuns: null,
      battingTeam: 'Mumbai Mavericks',
      bowlingTeam: 'Bengaluru Strikers',
    });
    expect(res.inningsCompleted).toBe(true);
    expect(res.matchCompleted).toBe(false);
    expect(res.nextStatus).toBe('innings_break');
    expect(res.nextTargetRuns).toBe(145);
  });

  it('handles successful chase before the final over', () => {
    const res = evaluateMatchLifecycle({
      currentInnings: 2,
      totalRuns: 175,
      legalBalls: 109,
      wickets: 4,
      maxLegalBalls: 120,
      targetRuns: 175,
      battingTeam: 'Bengaluru Strikers',
      bowlingTeam: 'Mumbai Mavericks',
    });
    expect(res.matchCompleted).toBe(true);
    expect(res.nextStatus).toBe('completed');
    expect(res.winnerText).toBe('Bengaluru Strikers won by 6 wickets');
  });

  it('handles all-out second-innings defeat', () => {
    const res = evaluateMatchLifecycle({
      currentInnings: 2,
      totalRuns: 158,
      legalBalls: 112,
      wickets: 10,
      maxLegalBalls: 120,
      targetRuns: 175,
      battingTeam: 'Bengaluru Strikers',
      bowlingTeam: 'Mumbai Mavericks',
    });
    expect(res.matchCompleted).toBe(true);
    expect(res.winnerText).toBe('Mumbai Mavericks won by 16 runs');
  });

  it('handles full 20-over unsuccessful chase (defence) and singular run margin', () => {
    const res = evaluateMatchLifecycle({
      currentInnings: 2,
      totalRuns: 173,
      legalBalls: 120,
      wickets: 7,
      maxLegalBalls: 120,
      targetRuns: 175,
      battingTeam: 'Bengaluru Strikers',
      bowlingTeam: 'Mumbai Mavericks',
    });
    expect(res.matchCompleted).toBe(true);
    expect(res.winnerText).toBe('Mumbai Mavericks won by 1 run');
  });

  it('handles exact match tie cleanly', () => {
    const res = evaluateMatchLifecycle({
      currentInnings: 2,
      totalRuns: 174,
      legalBalls: 120,
      wickets: 8,
      maxLegalBalls: 120,
      targetRuns: 175,
      battingTeam: 'Bengaluru Strikers',
      bowlingTeam: 'Mumbai Mavericks',
    });
    expect(res.matchCompleted).toBe(true);
    expect(res.winnerText).toBe('Match tied');
  });

  it('never invents a winner if targetRuns is missing', () => {
    const res = evaluateMatchLifecycle({
      currentInnings: 2,
      totalRuns: 120,
      legalBalls: 120,
      wickets: 10,
      maxLegalBalls: 120,
      targetRuns: null,
      battingTeam: 'Bengaluru Strikers',
      bowlingTeam: 'Mumbai Mavericks',
    });
    expect(res.matchCompleted).toBe(true);
    expect(res.winnerText).toBeNull();
  });

  it('evaluates restart-safe demo cooldown solely from persisted updated_at', () => {
    const now = Date.parse('2026-12-26T10:00:10.000Z');
    // Just completed 1s ago -> wait
    expect(
      shouldAdvanceCompletedDemoCycle(
        { status: 'completed', is_demo: true, updated_at: '2026-12-26T10:00:09.000Z' },
        now,
        2500
      )
    ).toBe(false);
    // Completed 3s ago (even after a backend restart!) -> advance safely
    expect(
      shouldAdvanceCompletedDemoCycle(
        { status: 'completed', is_demo: true, updated_at: '2026-12-26T10:00:07.000Z' },
        now,
        2500
      )
    ).toBe(true);
    // Non-demo match or innings_break -> never auto-advance to a new cycle
    expect(
      shouldAdvanceCompletedDemoCycle(
        { status: 'completed', is_demo: false, updated_at: '2026-12-26T09:59:00.000Z' },
        now,
        2500
      )
    ).toBe(false);
    expect(
      shouldAdvanceCompletedDemoCycle(
        { status: 'innings_break', is_demo: true, updated_at: '2026-12-26T09:59:00.000Z' },
        now,
        2500
      )
    ).toBe(false);
  });

  it('runs complete deterministic 2-cycle T20 simulation with team reversal, fresh workloads, and monotonic seq', () => {
    const cycle1 = runFullT20Match(101, 1, 1);
    const cycle2 = runFullT20Match(202, cycle1.nextSeq, 2);

    // Cycle 1 lifecycle assertions
    expect(cycle1.status).toBe('completed');
    expect(cycle1.winnerText).toBeTruthy();
    expect(cycle1.inningsSnapshots).toHaveLength(2);
    expect(cycle1.inningsSnapshots[0].battingTeam).toBe('Mumbai Mavericks');
    expect(cycle1.inningsSnapshots[1].battingTeam).toBe('Bengaluru Strikers');
    expect(cycle1.target).toBe(cycle1.inningsSnapshots[0].runs + 1);

    // Strictly contiguous monotonic seq across BOTH cycles
    const combined = [...cycle1.allBalls, ...cycle2.allBalls];
    for (let i = 1; i < combined.length; i++) {
      expect(combined[i].seq).toBe(combined[i - 1].seq + 1);
    }

    // Fresh innings 2 scoreboard has no leaked stats from innings 1
    const inn1Balls = cycle1.allBalls.filter((b) => b.innings === 1);
    const matchStub: MatchRecord = {
      id: 'demo',
      title: 'Mumbai Mavericks vs Bengaluru Strikers',
      venue: 'Wankhede Stadium',
      format: 'T20',
      overs_per_innings: 20,
      team_a: 'Mumbai Mavericks',
      team_a_short: 'MUM',
      team_b: 'Bengaluru Strikers',
      team_b_short: 'BLR',
      status: 'innings_break',
      is_demo: true,
      cycle_number: 1,
      current_innings: 2,
      last_seq: inn1Balls[inn1Balls.length - 1].seq,
      winner_text: null,
      simulator_enabled: true,
      created_at: '2026-12-26T00:00:00.000Z',
      updated_at: '2026-12-26T00:00:00.000Z',
    };
    const inningsMeta: InningsRecord[] = [
      {
        id: 'i1', match_id: 'demo', cycle_number: 1, innings_number: 1,
        batting_team: 'Mumbai Mavericks', bowling_team: 'Bengaluru Strikers',
        total_runs: cycle1.inningsSnapshots[0].runs, wickets: cycle1.inningsSnapshots[0].wickets,
        legal_balls: cycle1.inningsSnapshots[0].legalBalls, extras: 0, target_runs: null,
        status: 'completed', summary: null, created_at: '2026-12-26T00:00:00.000Z', updated_at: '2026-12-26T00:00:00.000Z',
      },
      {
        id: 'i2', match_id: 'demo', cycle_number: 1, innings_number: 2,
        batting_team: 'Bengaluru Strikers', bowling_team: 'Mumbai Mavericks',
        total_runs: 0, wickets: 0, legal_balls: 0, extras: 0, target_runs: cycle1.target,
        status: 'in_progress', summary: null, created_at: '2026-12-26T00:00:00.000Z', updated_at: '2026-12-26T00:00:00.000Z',
      },
    ];
    const breakSb = buildMatchScoreboard(matchStub, inningsMeta, inn1Balls);
    expect(breakSb.activeInnings?.inningsNumber).toBe(2);
    expect(breakSb.activeInnings?.totalRuns).toBe(0);
    expect(breakSb.activeInnings?.wickets).toBe(0);
    expect(breakSb.activeInnings?.legalBalls).toBe(0);
    expect(breakSb.activeInnings?.batters).toHaveLength(0);
    expect(breakSb.activeInnings?.bowlers).toHaveLength(0);
    expect(breakSb.activeInnings?.targetRuns).toBe(cycle1.target);
    expect(breakSb.activeInnings?.battingTeam).toBe('Bengaluru Strikers');
    expect(breakSb.nextOpenOver).toBe(1);
  });
});
