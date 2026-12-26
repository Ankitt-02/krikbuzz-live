import { describe, expect, it } from 'vitest';
import {
  applyBallToScoreboard,
  buildMatchScoreboard,
  classifyIncomingBallSeq,
  mergeBallsDescending,
  reconcileScoreboardSnapshot,
  type BallRecord,
  type InningsRecord,
  type MatchRecord,
} from '@krikbuzz/shared';

function makeMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: 'demo',
    title: 'Mumbai Mavericks vs Bengaluru Strikers',
    venue: 'Wankhede Stadium',
    format: 'T20',
    overs_per_innings: 2,
    team_a: 'Mumbai Mavericks',
    team_a_short: 'MUM',
    team_b: 'Bengaluru Strikers',
    team_b_short: 'BLR',
    status: 'live',
    is_demo: true,
    cycle_number: 1,
    current_innings: 1,
    last_seq: 0,
    winner_text: null,
    simulator_enabled: true,
    created_at: '2026-12-24T00:00:00.000Z',
    updated_at: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

function makeInnings(overrides: Partial<InningsRecord> = {}): InningsRecord {
  return {
    id: 'inn-1',
    match_id: 'demo',
    cycle_number: 1,
    innings_number: 1,
    batting_team: 'Mumbai Mavericks',
    bowling_team: 'Bengaluru Strikers',
    total_runs: 0,
    wickets: 0,
    legal_balls: 0,
    extras: 0,
    target_runs: null,
    status: 'in_progress',
    summary: null,
    created_at: '2026-12-24T00:00:00.000Z',
    updated_at: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

function makeBall(overrides: Partial<BallRecord> & { seq: number }): BallRecord {
  return {
    id: `ball-${overrides.seq}`,
    match_id: 'demo',
    cycle_number: 1,
    innings: 1,
    over_number: 1,
    ball_number: 1,
    runs: 0,
    batter_runs: 0,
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
    event_label: '0',
    created_at: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

describe('scoreboard and live feed synchronization', () => {
  it('updates scoreboard immediately and matches the feed sequence', () => {
    const initial = buildMatchScoreboard(makeMatch({ last_seq: 0 }), [makeInnings()], []);
    const ball1 = makeBall({ seq: 1, runs: 4, batter_runs: 4, event_label: '4', ball_number: 1 });

    const next = applyBallToScoreboard(initial, ball1);
    const feed = mergeBallsDescending([], [ball1]);

    expect(next.match.last_seq).toBe(1);
    expect(feed[0].seq).toBe(1);
    expect(next.activeInnings?.totalRuns).toBe(4);
    expect(next.activeInnings?.overs).toBe('0.1');
    expect(next.activeInnings?.runRate).toBe(24);
    expect(next.recentBalls[0].seq).toBe(feed[0].seq);
    expect(next.nextOpenOver).toBe(2);
  });

  it('prevents an older HTTP snapshot from overwriting newer scoreboard state', () => {
    const ball1 = makeBall({ seq: 1, runs: 4, batter_runs: 4, event_label: '4', ball_number: 1 });
    const ball2 = makeBall({ seq: 2, runs: 6, batter_runs: 6, event_label: '6', ball_number: 2 });

    const staleSnapshot = buildMatchScoreboard(makeMatch({ last_seq: 1 }), [makeInnings()], [ball1]);
    const currentState = applyBallToScoreboard(staleSnapshot, ball2);

    const reconciled = reconcileScoreboardSnapshot(currentState, staleSnapshot);
    expect(reconciled.match.last_seq).toBe(2);
    expect(reconciled.activeInnings?.totalRuns).toBe(10);
    expect(reconciled.activeInnings?.overs).toBe('0.2');
  });

  it('handles out-of-order HTTP responses correctly', () => {
    const b1 = makeBall({ seq: 1, runs: 1, batter_runs: 1, event_label: '1', ball_number: 1 });
    const b2 = makeBall({ seq: 2, runs: 4, batter_runs: 4, event_label: '4', ball_number: 2 });
    const b3 = makeBall({ seq: 3, runs: 2, batter_runs: 2, event_label: '2', ball_number: 3 });

    const snap1 = buildMatchScoreboard(makeMatch({ last_seq: 1 }), [makeInnings()], [b1]);
    const snap2 = buildMatchScoreboard(makeMatch({ last_seq: 2 }), [makeInnings()], [b1, b2]);
    const snap3 = buildMatchScoreboard(makeMatch({ last_seq: 3 }), [makeInnings()], [b1, b2, b3]);

    // Simulate responses arriving out of order: snap3 -> snap1 -> snap2
    let state = reconcileScoreboardSnapshot(null, snap3);
    state = reconcileScoreboardSnapshot(state, snap1);
    state = reconcileScoreboardSnapshot(state, snap2);

    expect(state.match.last_seq).toBe(3);
    expect(state.activeInnings?.totalRuns).toBe(7);
    expect(state.activeInnings?.overs).toBe('0.3');
  });

  it('ignores duplicate WebSocket messages without double-counting runs', () => {
    const initial = buildMatchScoreboard(makeMatch({ last_seq: 0 }), [makeInnings()], []);
    const ball1 = makeBall({ seq: 1, runs: 6, batter_runs: 6, event_label: '6', ball_number: 1 });

    const once = applyBallToScoreboard(initial, ball1);
    const twice = applyBallToScoreboard(once, ball1);
    const feed = mergeBallsDescending([ball1], [ball1]);

    expect(twice).toBe(once);
    expect(twice.activeInnings?.totalRuns).toBe(6);
    expect(twice.activeInnings?.legalBalls).toBe(1);
    expect(feed).toHaveLength(1);
  });

  it('classifies duplicates, contiguous deliveries, and sequence gaps accurately', () => {
    expect(classifyIncomingBallSeq(5, 4)).toBe('duplicate');
    expect(classifyIncomingBallSeq(5, 5)).toBe('duplicate');
    expect(classifyIncomingBallSeq(5, 6)).toBe('contiguous');
    expect(classifyIncomingBallSeq(5, 8)).toBe('gap');
    expect(classifyIncomingBallSeq(0, 1)).toBe('contiguous');
  });

  it('does not increment legal overs for wides and no-balls while tracking extras and runs', () => {
    let state = buildMatchScoreboard(makeMatch({ last_seq: 0 }), [makeInnings()], []);
    state = applyBallToScoreboard(
      state,
      makeBall({ seq: 1, runs: 1, extra_runs: 1, extra_type: 'wide', is_legal: false, ball_number: 0, event_label: 'WD' })
    );
    state = applyBallToScoreboard(
      state,
      makeBall({ seq: 2, runs: 5, batter_runs: 4, extra_runs: 1, extra_type: 'noball', is_legal: false, ball_number: 0, event_label: 'NB+4' })
    );
    state = applyBallToScoreboard(
      state,
      makeBall({ seq: 3, runs: 2, batter_runs: 2, is_legal: true, ball_number: 1, event_label: '2' })
    );

    expect(state.activeInnings?.totalRuns).toBe(8);
    expect(state.activeInnings?.extras).toBe(2);
    expect(state.activeInnings?.legalBalls).toBe(1);
    expect(state.activeInnings?.overs).toBe('0.1');
    expect(state.activeInnings?.runRate).toBe(48);
    const batter = state.activeInnings?.batters.find((b) => b.name === 'R. Sharma');
    expect(batter?.runs).toBe(6);
    expect(batter?.balls).toBe(2); // Wide excluded, NB + legal ball counted
  });

  it('handles wickets and transitions from innings 1 to innings 2 with target calculation', () => {
    // overs_per_innings = 2 (12 legal balls)
    let state = buildMatchScoreboard(makeMatch({ overs_per_innings: 2, last_seq: 0 }), [makeInnings()], []);
    for (let i = 1; i <= 11; i++) {
      state = applyBallToScoreboard(
        state,
        makeBall({
          seq: i,
          over_number: i <= 6 ? 1 : 2,
          ball_number: ((i - 1) % 6) + 1,
          runs: i === 6 ? 0 : 2,
          batter_runs: i === 6 ? 0 : 2,
          is_wicket: i === 6,
          wicket_type: i === 6 ? 'bowled' : null,
          dismissed_batter: i === 6 ? 'R. Sharma' : null,
          event_label: i === 6 ? 'W' : '2',
        })
      );
    }

    expect(state.activeInnings?.inningsNumber).toBe(1);
    expect(state.activeInnings?.totalRuns).toBe(20);
    expect(state.activeInnings?.wickets).toBe(1);
    expect(state.activeInnings?.overs).toBe('1.5');
    expect(state.activeInnings?.lastOverNumber).toBe(1);

    // 12th legal ball ends innings 1 and opens innings 2 chasing 25
    state = applyBallToScoreboard(
      state,
      makeBall({
        seq: 12,
        over_number: 2,
        ball_number: 6,
        runs: 4,
        batter_runs: 4,
        striker_name: 'S. Yadav',
        event_label: '4',
      })
    );

    expect(state.match.current_innings).toBe(2);
    expect(state.innings[0].status).toBe('completed');
    expect(state.innings[0].totalRuns).toBe(24);
    expect(state.activeInnings?.inningsNumber).toBe(2);
    expect(state.activeInnings?.battingTeam).toBe('Bengaluru Strikers');
    expect(state.activeInnings?.targetRuns).toBe(25);
    expect(state.activeInnings?.requiredRuns).toBe(25);
    expect(state.activeInnings?.overs).toBe('0.0');
  });

  it('reconciles commentary on matching sequence snapshots without losing WS commentary', () => {
    const ball1 = makeBall({ seq: 1, runs: 4, batter_runs: 4, event_label: '4', commentary: 'Live WS commentary' });
    const ball1NoComm = makeBall({ seq: 1, runs: 4, batter_runs: 4, event_label: '4', commentary: null });

    const current = buildMatchScoreboard(makeMatch({ last_seq: 1 }), [makeInnings()], [ball1]);
    const incoming = buildMatchScoreboard(makeMatch({ last_seq: 1 }), [makeInnings()], [ball1NoComm]);

    const reconciled = reconcileScoreboardSnapshot(current, incoming);
    expect(reconciled.recentBalls[0].commentary).toBe('Live WS commentary');
  });
});
