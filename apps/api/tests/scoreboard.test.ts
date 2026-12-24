import { describe, expect, it } from 'vitest';
import {
  buildInningsScoreboard,
  formatOvers,
  calculateRunRate,
  getBucketForRuns,
  scorePrediction,
  getNextOpenOver,
  type BallRecord,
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
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('scoreboard calculations', () => {
  it('calculates overs using legal deliveries only', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(13)).toBe('2.1');
  });

  it('calculates run rate correctly', () => {
    expect(calculateRunRate(10, 0)).toBe(0);
    expect(calculateRunRate(12, 6)).toBe(12);
    expect(calculateRunRate(15, 12)).toBe(7.5);
    expect(calculateRunRate(10, 7)).toBe(8.57);
  });

  it('excludes wides and no-balls from legal ball counts while charging runs correctly', () => {
    const balls: BallRecord[] = [
      makeBall({ seq: 1, over_number: 1, ball_number: 1, runs: 4, batter_runs: 4, event_label: '4' }),
      makeBall({ seq: 2, over_number: 1, ball_number: 1, runs: 1, extra_runs: 1, extra_type: 'wide', is_legal: false, event_label: 'WD' }),
      makeBall({ seq: 3, over_number: 1, ball_number: 1, runs: 5, batter_runs: 4, extra_runs: 1, extra_type: 'noball', is_legal: false, event_label: 'NB+4' }),
      makeBall({ seq: 4, over_number: 1, ball_number: 2, runs: 1, extra_runs: 1, extra_type: 'legbye', is_legal: true, event_label: '1LB' }),
      makeBall({ seq: 5, over_number: 1, ball_number: 3, runs: 0, is_wicket: true, wicket_type: 'caught', dismissed_batter: 'R. Sharma', event_label: 'W' }),
      makeBall({ seq: 6, over_number: 1, ball_number: 4, runs: 6, batter_runs: 6, striker_name: 'S. Yadav', event_label: '6' }),
    ];

    const inn = buildInningsScoreboard(1, balls, 20);
    expect(inn.totalRuns).toBe(17);
    expect(inn.extras).toBe(3);
    expect(inn.legalBalls).toBe(4);
    expect(inn.overs).toBe('0.4');
    expect(inn.wickets).toBe(1);
    expect(inn.runRate).toBe(25.5);

    const rohit = inn.batters.find((b) => b.name === 'R. Sharma')!;
    // Balls faced excludes wide (seq 2), includes seq 1, 3, 4, 5
    expect(rohit.runs).toBe(8);
    expect(rohit.balls).toBe(4);
    expect(rohit.fours).toBe(2);
    expect(rohit.isOut).toBe(true);

    const siraj = inn.bowlers.find((bw) => bw.name === 'M. Siraj')!;
    // Legbye (1 run) is NOT conceded by bowler
    expect(siraj.runsConceded).toBe(16);
    expect(siraj.overs).toBe('0.4');
    expect(siraj.wickets).toBe(1);
    expect(siraj.wides).toBe(1);
    expect(siraj.noBalls).toBe(1);
  });
});

describe('prediction scoring and locking', () => {
  it('maps runs to the right bucket', () => {
    expect(getBucketForRuns(0)).toBe('0-5');
    expect(getBucketForRuns(5)).toBe('0-5');
    expect(getBucketForRuns(6)).toBe('6-10');
    expect(getBucketForRuns(10)).toBe('6-10');
    expect(getBucketForRuns(11)).toBe('11+');
    expect(getBucketForRuns(24)).toBe('11+');
  });

  it('awards 10 exact, 3 adjacent, and 0 opposite points', () => {
    expect(scorePrediction('0-5', '0-5')).toBe(10);
    expect(scorePrediction('6-10', '6-10')).toBe(10);
    expect(scorePrediction('11+', '11+')).toBe(10);
    expect(scorePrediction('0-5', '6-10')).toBe(3);
    expect(scorePrediction('6-10', '0-5')).toBe(3);
    expect(scorePrediction('6-10', '11+')).toBe(3);
    expect(scorePrediction('11+', '6-10')).toBe(3);
    expect(scorePrediction('0-5', '11+')).toBe(0);
    expect(scorePrediction('11+', '0-5')).toBe(0);
  });

  it('locks the over immediately once its first delivery (even illegal) is bowled', () => {
    expect(getNextOpenOver([], 1, 20)).toEqual({ nextOpenOver: 1, currentOverStarted: false });
    expect(
      getNextOpenOver([{ innings: 1, over_number: 1, is_legal: false }], 1, 20)
    ).toEqual({ nextOpenOver: 2, currentOverStarted: true });

    const oneFullOver = Array.from({ length: 6 }, () => ({
      innings: 1,
      over_number: 1,
      is_legal: true,
    }));
    expect(getNextOpenOver(oneFullOver, 1, 20)).toEqual({
      nextOpenOver: 2,
      currentOverStarted: false,
    });
  });
});
