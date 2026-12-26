import { describe, expect, it } from 'vitest';
import {
  advanceCreaseState,
  applyBallToScoreboard,
  buildInningsScoreboard,
  buildMatchScoreboard,
  type BallRecord,
  type InningsRecord,
  type MatchRecord,
} from '@krikbuzz/shared';

function makeBall(overrides: Partial<BallRecord> & { seq: number }): BallRecord {
  return {
    id: `b-${overrides.seq}`,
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

function makeMatch(): MatchRecord {
  return {
    id: 'demo',
    title: 'Mumbai Mavericks vs Bengaluru Strikers',
    venue: 'Wankhede Stadium',
    format: 'T20',
    overs_per_innings: 20,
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
  };
}

function makeInnings(): InningsRecord {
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
  };
}

describe('active batting pair and striker indicator', () => {
  it('preserves striker on dot, double, four, and six', () => {
    for (const runs of [0, 2, 4, 6]) {
      const next = advanceCreaseState(
        makeBall({ seq: 1, runs, batter_runs: runs, event_label: String(runs) }),
        1
      );
      expect(next).toEqual({ striker: 'R. Sharma', nonStriker: 'I. Kishan' });
    }
  });

  it('changes striker on single and three runs', () => {
    for (const runs of [1, 3]) {
      const next = advanceCreaseState(
        makeBall({ seq: 1, runs, batter_runs: runs, event_label: String(runs) }),
        1
      );
      expect(next).toEqual({ striker: 'I. Kishan', nonStriker: 'R. Sharma' });
    }
  });

  it('changes striker at end of over (dot/even on ball 6 swaps; single on ball 6 retains)', () => {
    // Dot on 0.6 -> non-striker takes strike for 1.1
    expect(advanceCreaseState(makeBall({ seq: 6, ball_number: 6, runs: 0, batter_runs: 0 }), 6))
      .toEqual({ striker: 'I. Kishan', nonStriker: 'R. Sharma' });

    // Single on 0.6 -> odd swap + over-end swap keeps original striker on strike for 1.1
    expect(advanceCreaseState(makeBall({ seq: 6, ball_number: 6, runs: 1, batter_runs: 1 }), 6))
      .toEqual({ striker: 'R. Sharma', nonStriker: 'I. Kishan' });
  });

  it('clears dismissed striker on wicket so dismissed batter never stays active', () => {
    const ball = makeBall({
      seq: 1,
      is_wicket: true,
      wicket_type: 'bowled',
      dismissed_batter: 'R. Sharma',
      event_label: 'W',
    });
    expect(advanceCreaseState(ball, 1)).toEqual({ striker: null, nonStriker: 'I. Kishan' });

    // On ball 6 of an over, surviving non-striker rotates to strike for next over
    const endOfOverWicket = makeBall({
      seq: 6,
      ball_number: 6,
      is_wicket: true,
      wicket_type: 'caught',
      dismissed_batter: 'R. Sharma',
      event_label: 'W',
    });
    expect(advanceCreaseState(endOfOverWicket, 6)).toEqual({ striker: 'I. Kishan', nonStriker: null });
  });

  it('handles run-out of striker and non-striker correctly', () => {
    const nonStrikerOut = makeBall({
      seq: 2,
      is_wicket: true,
      wicket_type: 'run_out',
      dismissed_batter: 'I. Kishan',
      event_label: 'W',
    });
    expect(advanceCreaseState(nonStrikerOut, 2)).toEqual({ striker: 'R. Sharma', nonStriker: null });

    const strikerOut = makeBall({
      seq: 2,
      is_wicket: true,
      wicket_type: 'run_out',
      dismissed_batter: 'R. Sharma',
      event_label: 'W',
    });
    expect(advanceCreaseState(strikerOut, 2)).toEqual({ striker: null, nonStriker: 'I. Kishan' });
  });

  it('handles wide and WD+1 strike rotation accurately', () => {
    // Plain wide: no strike swap
    expect(
      advanceCreaseState(
        makeBall({ seq: 1, runs: 1, extra_runs: 1, extra_type: 'wide', is_legal: false, event_label: 'WD' }),
        0
      )
    ).toEqual({ striker: 'R. Sharma', nonStriker: 'I. Kishan' });

    // WD+1 (extra_runs = 2: 1 penalty + 1 run taken): batters cross ends
    expect(
      advanceCreaseState(
        makeBall({ seq: 2, runs: 2, extra_runs: 2, extra_type: 'wide', is_legal: false, event_label: 'WD+1' }),
        0
      )
    ).toEqual({ striker: 'I. Kishan', nonStriker: 'R. Sharma' });
  });

  it('handles no-ball, NB+1, bye, and leg-bye strike rotation correctly', () => {
    expect(
      advanceCreaseState(
        makeBall({ seq: 1, runs: 1, batter_runs: 0, extra_runs: 1, extra_type: 'noball', is_legal: false, event_label: 'NB' }),
        0
      )
    ).toEqual({ striker: 'R. Sharma', nonStriker: 'I. Kishan' });

    expect(
      advanceCreaseState(
        makeBall({ seq: 2, runs: 2, batter_runs: 1, extra_runs: 1, extra_type: 'noball', is_legal: false, event_label: 'NB+1' }),
        0
      )
    ).toEqual({ striker: 'I. Kishan', nonStriker: 'R. Sharma' });

    expect(
      advanceCreaseState(
        makeBall({ seq: 3, runs: 1, extra_runs: 1, extra_type: 'bye', is_legal: true, event_label: '1B' }),
        1
      )
    ).toEqual({ striker: 'I. Kishan', nonStriker: 'R. Sharma' });

    expect(
      advanceCreaseState(
        makeBall({ seq: 4, runs: 2, extra_runs: 2, extra_type: 'legbye', is_legal: true, event_label: '2LB' }),
        2
      )
    ).toEqual({ striker: 'R. Sharma', nonStriker: 'I. Kishan' });
  });

  it('keeps buildInningsScoreboard and applyBallToScoreboard crease state identical across replacements', () => {
    const b1 = makeBall({ seq: 1, ball_number: 1, runs: 1, batter_runs: 1, event_label: '1' });
    const b2 = makeBall({
      seq: 2,
      ball_number: 2,
      striker_name: 'I. Kishan',
      non_striker_name: 'R. Sharma',
      is_wicket: true,
      wicket_type: 'caught',
      dismissed_batter: 'I. Kishan',
      event_label: 'W',
    });
    const b3 = makeBall({
      seq: 3,
      ball_number: 3,
      striker_name: 'S. Yadav',
      non_striker_name: 'R. Sharma',
      runs: 4,
      batter_runs: 4,
      event_label: '4',
    });

    const built = buildInningsScoreboard(1, [b1, b2, b3], 20);
    let synced = buildMatchScoreboard(makeMatch(), [makeInnings()], []);
    synced = applyBallToScoreboard(synced, b1);
    expect(synced.activeInnings?.currentStriker).toBe('I. Kishan');
    synced = applyBallToScoreboard(synced, b2);
    expect(synced.activeInnings?.currentStriker).toBeNull();
    expect(synced.activeInnings?.currentNonStriker).toBe('R. Sharma');
    synced = applyBallToScoreboard(synced, b3);

    expect(synced.activeInnings?.currentStriker).toBe(built.currentStriker);
    expect(synced.activeInnings?.currentNonStriker).toBe(built.currentNonStriker);
    expect(built.currentStriker).toBe('S. Yadav');
    expect(built.currentNonStriker).toBe('R. Sharma');
  });
});
