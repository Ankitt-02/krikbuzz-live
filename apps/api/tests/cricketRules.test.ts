import { describe, expect, it } from 'vitest';
import {
  advanceFreeHitState,
  buildInningsScoreboard,
  isDismissalAllowedOnFreeHit,
  type BallRecord,
} from '@krikbuzz/shared';
import {
  enforceFreeHitRules,
  reconstructInningsState,
  type DeliveryOutcome,
} from '../src/services/simulator';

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
    bowler_name: 'J. Bumrah',
    batting_team: 'Mumbai Mavericks',
    bowling_team: 'Bengaluru Strikers',
    event_label: '0',
    created_at: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

describe('wide delivery strike rotation (single source of truth)', () => {
  it('WD with no completed runs does not rotate strike', () => {
    const wd = makeBall({
      seq: 1,
      runs: 1,
      extra_runs: 1,
      extra_type: 'wide',
      is_legal: false,
      ball_number: 0,
      event_label: 'WD',
    });
    const simState = reconstructInningsState(1, 'Mumbai Mavericks', 'Bengaluru Strikers', [wd]);
    const sb = buildInningsScoreboard(1, [wd], 20);

    expect(simState.striker).toBe('R. Sharma');
    expect(simState.nonStriker).toBe('I. Kishan');
    expect(simState.striker).toBe(sb.currentStriker);
    expect(simState.nonStriker).toBe(sb.currentNonStriker);
  });

  it('WD+1 rotates strike', () => {
    const wd1 = makeBall({
      seq: 1,
      runs: 2,
      extra_runs: 2,
      extra_type: 'wide',
      is_legal: false,
      ball_number: 0,
      event_label: 'WD+1',
    });
    const simState = reconstructInningsState(1, 'Mumbai Mavericks', 'Bengaluru Strikers', [wd1]);
    const sb = buildInningsScoreboard(1, [wd1], 20);

    expect(simState.striker).toBe('I. Kishan');
    expect(simState.nonStriker).toBe('R. Sharma');
    expect(simState.striker).toBe(sb.currentStriker);
    expect(simState.nonStriker).toBe(sb.currentNonStriker);
  });

  it('WD+2 does not rotate strike', () => {
    const wd2 = makeBall({
      seq: 1,
      runs: 3,
      extra_runs: 3,
      extra_type: 'wide',
      is_legal: false,
      ball_number: 0,
      event_label: 'WD+2',
    });
    const simState = reconstructInningsState(1, 'Mumbai Mavericks', 'Bengaluru Strikers', [wd2]);
    const sb = buildInningsScoreboard(1, [wd2], 20);

    expect(simState.striker).toBe('R. Sharma');
    expect(simState.nonStriker).toBe('I. Kishan');
    expect(simState.striker).toBe(sb.currentStriker);
    expect(simState.nonStriker).toBe(sb.currentNonStriker);
  });
});

describe('free-hit tracking and dismissal rules', () => {
  it('activates free hit on no-ball and consumes it on the next legal delivery', () => {
    const nb = makeBall({ seq: 1, runs: 1, extra_runs: 1, extra_type: 'noball', is_legal: false, event_label: 'NB' });
    const afterNb = reconstructInningsState(1, 'Mumbai Mavericks', 'Bengaluru Strikers', [nb]);
    expect(afterNb.isFreeHit).toBe(true);

    const legal = makeBall({ seq: 2, runs: 0, extra_type: 'none', is_legal: true, event_label: '0' });
    const afterLegal = reconstructInningsState(1, 'Mumbai Mavericks', 'Bengaluru Strikers', [nb, legal]);
    expect(afterLegal.isFreeHit).toBe(false);
  });

  it('does not consume a pending free hit on a wide delivery', () => {
    const nb = makeBall({ seq: 1, runs: 1, extra_runs: 1, extra_type: 'noball', is_legal: false, event_label: 'NB' });
    const wd = makeBall({ seq: 2, runs: 1, extra_runs: 1, extra_type: 'wide', is_legal: false, event_label: 'WD' });
    const afterWd = reconstructInningsState(1, 'Mumbai Mavericks', 'Bengaluru Strikers', [nb, wd]);
    expect(afterWd.isFreeHit).toBe(true);

    const legal = makeBall({ seq: 3, runs: 4, batter_runs: 4, is_legal: true, event_label: '4' });
    const afterLegal = reconstructInningsState(1, 'Mumbai Mavericks', 'Bengaluru Strikers', [nb, wd, legal]);
    expect(afterLegal.isFreeHit).toBe(false);
  });

  it('continues free-hit entitlement across consecutive no-balls', () => {
    expect(advanceFreeHitState(false, { extra_type: 'noball', is_legal: false })).toBe(true);
    expect(advanceFreeHitState(true, { extra_type: 'noball', is_legal: false })).toBe(true);
    expect(advanceFreeHitState(true, { extra_type: 'wide', is_legal: false })).toBe(true);
    expect(advanceFreeHitState(true, { extra_type: 'none', is_legal: true })).toBe(false);

    const nb1 = makeBall({ seq: 1, extra_type: 'noball', extra_runs: 1, runs: 1, is_legal: false, event_label: 'NB' });
    const nb2 = makeBall({ seq: 2, extra_type: 'noball', extra_runs: 1, runs: 1, is_legal: false, event_label: 'NB' });
    expect(reconstructInningsState(1, 'Mumbai Mavericks', 'Bengaluru Strikers', [nb1, nb2]).isFreeHit).toBe(true);
  });

  it('rejects caught, bowled, lbw, and stumped dismissals on a free hit', () => {
    for (const wicketType of ['caught', 'bowled', 'lbw', 'stumped'] as const) {
      expect(isDismissalAllowedOnFreeHit(wicketType)).toBe(false);
      const candidate: DeliveryOutcome = {
        runs: 0,
        batterRuns: 0,
        extraRuns: 0,
        extraType: 'none',
        isLegal: true,
        isWicket: true,
        wicketType,
        eventLabel: 'W',
      };
      const resolved = enforceFreeHitRules(candidate, true);
      expect(resolved.isWicket).toBe(false);
      expect(resolved.wicketType).toBeNull();
      expect(resolved.eventLabel).toBe('0');
    }
  });

  it('permits run-out dismissals on a free hit', () => {
    expect(isDismissalAllowedOnFreeHit('run_out')).toBe(true);
    const candidate: DeliveryOutcome = {
      runs: 0,
      batterRuns: 0,
      extraRuns: 0,
      extraType: 'none',
      isLegal: true,
      isWicket: true,
      wicketType: 'run_out',
      eventLabel: 'W',
    };
    const resolved = enforceFreeHitRules(candidate, true);
    expect(resolved.isWicket).toBe(true);
    expect(resolved.wicketType).toBe('run_out');
    expect(resolved.eventLabel).toBe('W');
  });

  it('reconstructs free hit and active batting pair accurately after restart', () => {
    // Persisted sequence simulating state before backend restart:
    // 1: WD+1 (swap), 2: wicket on I. Kishan (replaced by S. Yadav), 3: NB (sets free hit), 4: WD (keeps free hit)
    const history: BallRecord[] = [
      makeBall({ seq: 1, runs: 2, extra_runs: 2, extra_type: 'wide', is_legal: false, ball_number: 0, event_label: 'WD+1' }),
      makeBall({
        seq: 2,
        striker_name: 'I. Kishan',
        non_striker_name: 'R. Sharma',
        is_wicket: true,
        wicket_type: 'caught',
        dismissed_batter: 'I. Kishan',
        ball_number: 1,
        event_label: 'W',
      }),
      makeBall({
        seq: 3,
        striker_name: 'S. Yadav',
        non_striker_name: 'R. Sharma',
        runs: 1,
        extra_runs: 1,
        extra_type: 'noball',
        is_legal: false,
        ball_number: 1,
        event_label: 'NB',
      }),
      makeBall({
        seq: 4,
        striker_name: 'S. Yadav',
        non_striker_name: 'R. Sharma',
        runs: 1,
        extra_runs: 1,
        extra_type: 'wide',
        is_legal: false,
        ball_number: 1,
        event_label: 'WD',
      }),
    ];

    const restored = reconstructInningsState(1, 'Mumbai Mavericks', 'Bengaluru Strikers', history);
    const sb = buildInningsScoreboard(1, history, 20);

    expect(restored.isFreeHit).toBe(true);
    expect(restored.striker).toBe('S. Yadav');
    expect(restored.nonStriker).toBe('R. Sharma');
    expect(restored.legalBalls).toBe(1);
    expect(restored.totalRuns).toBe(4);
    expect(restored.wickets).toBe(1);
    expect(restored.striker).toBe(sb.currentStriker);
    expect(restored.nonStriker).toBe(sb.currentNonStriker);
  });
});
