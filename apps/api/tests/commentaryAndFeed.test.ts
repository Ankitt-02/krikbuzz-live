import { describe, expect, it } from 'vitest';
import {
  buildInningsScoreboard,
  computeCompletedOverSummaries,
  getCommentaryProviderLabel,
  mergeBallsDescending,
  stripLeadingOverPrefix,
  type BallRecord,
} from '@krikbuzz/shared';
import { buildFallbackCommentary, generateBallCommentary, setGeminiClientForTesting } from '../src/services/aiService';
import { createGeminiClient } from '../src/services/geminiClient';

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

describe('over-by-over summaries', () => {
  it('calculates over runs including extras and omits incomplete overs', () => {
    const balls: BallRecord[] = [
      makeBall({ seq: 1, over_number: 1, ball_number: 1, runs: 4, batter_runs: 4, event_label: '4' }),
      makeBall({ seq: 2, over_number: 1, ball_number: 1, runs: 1, batter_runs: 0, extra_runs: 1, extra_type: 'wide', is_legal: false, event_label: 'WD' }),
      makeBall({ seq: 3, over_number: 1, ball_number: 2, runs: 2, batter_runs: 2, event_label: '2' }),
      makeBall({ seq: 4, over_number: 1, ball_number: 2, runs: 1, batter_runs: 0, extra_runs: 1, extra_type: 'noball', is_legal: false, event_label: 'NB' }),
      makeBall({ seq: 5, over_number: 1, ball_number: 3, runs: 0, batter_runs: 0, event_label: '0' }),
      makeBall({ seq: 6, over_number: 1, ball_number: 4, runs: 1, batter_runs: 0, extra_runs: 1, extra_type: 'legbye', event_label: '1LB' }),
      makeBall({ seq: 7, over_number: 1, ball_number: 5, runs: 2, batter_runs: 2, event_label: '2' }),
      // Only 5 legal balls so far -> MUST NOT produce summary yet
    ];
    expect(computeCompletedOverSummaries(balls).size).toBe(0);

    // 6th legal ball is a wicket -> completes over with 11 total runs & 1 wicket
    const completeBall = makeBall({
      seq: 8,
      over_number: 1,
      ball_number: 6,
      runs: 0,
      batter_runs: 0,
      is_wicket: true,
      wicket_type: 'caught',
      dismissed_batter: 'R. Sharma',
      event_label: 'W',
    });
    const allBalls = [...balls, completeBall];
    const inn = buildInningsScoreboard(1, allBalls, 20);
    const summaries = computeCompletedOverSummaries(allBalls, [inn], 1);

    expect(summaries.size).toBe(1);
    const ov1 = summaries.get('1:1:1')!;
    expect(ov1.runs).toBe(11);
    expect(ov1.wickets).toBe(1);
    expect(ov1.teamRunsAtEnd).toBe(11);
    expect(ov1.teamWicketsAtEnd).toBe(1);
    expect(ov1.bowlerName).toBe('M. Siraj');
    expect(ov1.finalBallSeq).toBe(8);
  });

  it('groups innings independently and never produces duplicate summaries on replay', () => {
    const inn1 = Array.from({ length: 6 }, (_, i) =>
      makeBall({ seq: i + 1, innings: 1, over_number: 1, ball_number: i + 1, runs: 2, batter_runs: 2, event_label: '2' })
    );
    const inn2 = Array.from({ length: 6 }, (_, i) =>
      makeBall({
        seq: i + 7,
        innings: 2,
        over_number: 1,
        ball_number: i + 1,
        runs: 1,
        batter_runs: 1,
        batting_team: 'Bengaluru Strikers',
        bowling_team: 'Mumbai Mavericks',
        bowler_name: 'J. Bumrah',
      })
    );

    // Intentionally include duplicates simulating WS replay overlap
    const summaries = computeCompletedOverSummaries([...inn1, ...inn1.slice(0, 3), ...inn2, inn2[5]]);
    expect(summaries.size).toBe(2);
    expect(summaries.get('1:1:1')?.runs).toBe(12);
    expect(summaries.get('1:1:1')?.bowlerName).toBe('M. Siraj');
    expect(summaries.get('1:2:1')?.runs).toBe(6);
    expect(summaries.get('1:2:1')?.bowlerName).toBe('J. Bumrah');
  });
});

describe('commentary formatting, provider labeling, and async association', () => {
  it('omits redundant over-number prefix in fallback commentary and strips legacy stored prefixes', () => {
    const sixBall = makeBall({ seq: 42, over_number: 10, ball_number: 3, runs: 6, batter_runs: 6, event_label: '6' });
    const text = buildFallbackCommentary(sixBall);
    expect(text).not.toMatch(/^\d+\.\d+\s*:/);
    expect(text).toContain('R. Sharma');
    expect(text).toContain('M. Siraj');

    expect(stripLeadingOverPrefix('16.5: R. Sharma works 1 run off Y. Dayal.')).toBe('R. Sharma works 1 run off Y. Dayal.');
    expect(stripLeadingOverPrefix('Clean cover drive through mid-off.')).toBe('Clean cover drive through mid-off.');
  });

  it('distinguishes gemini AI provider from fallback without mislabeling', () => {
    expect(getCommentaryProviderLabel('gemini')).toBe('AI');
    expect(getCommentaryProviderLabel('fallback')).toBe('Fallback');
    expect(getCommentaryProviderLabel(null)).toBeNull();
    expect(getCommentaryProviderLabel(undefined)).toBeNull();
  });

  it('falls back gracefully without throwing when Gemini is unconfigured', async () => {
    setGeminiClientForTesting(
      createGeminiClient({
        getConfig: () => ({ apiKey: '', model: 'gemini-3.1-flash-lite' }),
        logger: () => {},
      })
    );
    try {
      const res = await generateBallCommentary(makeBall({ seq: 5, runs: 4, batter_runs: 4, event_label: '4' }));
      expect(res.provider).toBe('fallback');
      expect(res.text).not.toMatch(/^\d+\.\d+\s*:/);
    } finally {
      setGeminiClientForTesting(null);
    }
  });

  it('preserves historical commentary and provider on merge without reordering or mis-attaching', () => {
    const existing = [
      makeBall({ seq: 10, commentary: 'Live AI line', commentary_provider: 'gemini' }),
      makeBall({ seq: 9, commentary: 'Historical fallback line', commentary_provider: 'fallback' }),
    ];
    const incomingNoComm = [
      makeBall({ seq: 11, commentary: null, commentary_provider: null }),
      makeBall({ seq: 10, commentary: null, commentary_provider: null }),
    ];

    const merged = mergeBallsDescending(existing, incomingNoComm, 60);
    expect(merged.map((b) => b.seq)).toEqual([11, 10, 9]);
    expect(merged[0].commentary).toBeNull();
    expect(merged[1].commentary).toBe('Live AI line');
    expect(merged[1].commentary_provider).toBe('gemini');
    expect(merged[2].commentary).toBe('Historical fallback line');
    expect(merged[2].commentary_provider).toBe('fallback');
  });
});
