import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleGenerativeAIFetchError } from '@google/generative-ai';
import type { BallRecord, CommentaryRecord } from '@krikbuzz/shared';
import * as repo from '../src/db/repository';
import {
  buildFallbackCommentary,
  evaluateCommentaryEligibility,
  generateBallCommentary,
  isGeminiEligibleBall,
  resetCommentaryThrottleForTesting,
  setGeminiClientForTesting,
  validateCommentaryOutput,
  WICKET_COMMENTARY_MIN_INTERVAL_MS,
} from '../src/services/aiService';
import { createGeminiClient } from '../src/services/geminiClient';

function makeBall(overrides: Partial<BallRecord> & { seq: number }): BallRecord {
  return {
    id: `ball-${overrides.seq}`,
    match_id: 'demo',
    cycle_number: 1,
    innings: 1,
    over_number: 2,
    ball_number: 3,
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
    created_at: '2026-12-26T10:00:00.000Z',
    ...overrides,
  };
}

describe('Fix 05E — Commentary quality, validation, and failure isolation', () => {
  afterEach(() => {
    setGeminiClientForTesting(null);
    resetCommentaryThrottleForTesting();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('produces varied, accurate deterministic fallback templates across all 11 delivery types', () => {
    const outcomes: Array<{ label: string; overrides: Partial<BallRecord>; mustMatch: RegExp }> = [
      { label: 'dot', overrides: { runs: 0, batter_runs: 0, event_label: '0' }, mustMatch: /dot|no run|beats|fielder|away/i },
      { label: 'single', overrides: { runs: 1, batter_runs: 1, event_label: '1' }, mustMatch: /single|1/i },
      { label: 'double', overrides: { runs: 2, batter_runs: 2, event_label: '2' }, mustMatch: /two|pair|brace/i },
      { label: 'triple', overrides: { runs: 3, batter_runs: 3, event_label: '3' }, mustMatch: /three/i },
      { label: 'four', overrides: { runs: 4, batter_runs: 4, event_label: '4' }, mustMatch: /four|boundary/i },
      { label: 'six', overrides: { runs: 6, batter_runs: 6, event_label: '6' }, mustMatch: /six|maximum|stands/i },
      {
        label: 'wicket',
        overrides: { runs: 0, batter_runs: 0, is_wicket: true, wicket_type: 'bowled', dismissed_batter: 'R. Sharma', event_label: 'W' },
        mustMatch: /wicket|gone|breakthrough|strike/i,
      },
      {
        label: 'wide',
        overrides: { runs: 1, batter_runs: 0, extra_runs: 1, extra_type: 'wide', is_legal: false, event_label: 'WD' },
        mustMatch: /wide/i,
      },
      {
        label: 'noball',
        overrides: { runs: 5, batter_runs: 4, extra_runs: 1, extra_type: 'noball', is_legal: false, event_label: 'Nb+4' },
        mustMatch: /no-ball|overstep|free hit/i,
      },
      {
        label: 'bye',
        overrides: { runs: 2, batter_runs: 0, extra_runs: 2, extra_type: 'bye', event_label: '2B' },
        mustMatch: /bye/i,
      },
      {
        label: 'legbye',
        overrides: { runs: 1, batter_runs: 0, extra_runs: 1, extra_type: 'legbye', event_label: '1LB' },
        mustMatch: /leg-bye/i,
      },
    ];

    for (const outcome of outcomes) {
      const sampleSet = new Set<string>();
      for (let seq = 1; seq <= 6; seq += 1) {
        const ball = makeBall({ seq, ...outcome.overrides });
        const line = buildFallbackCommentary(ball, { seed: seq });
        expect(line, `missing accuracy for ${outcome.label}`).toMatch(outcome.mustMatch);
        expect(line).not.toMatch(/^\d+\.\d+\s*:/);
        sampleSet.add(line);
      }
      // Every delivery outcome has >= 3 distinct varied templates
      expect(sampleSet.size, `insufficient variety for ${outcome.label}`).toBeGreaterThanOrEqual(3);
    }

    // Reproducibility for the same seed
    const b = makeBall({ seq: 42, runs: 1, batter_runs: 1 });
    expect(buildFallbackCommentary(b, { seed: 7 })).toBe(buildFallbackCommentary(b, { seed: 7 }));
  });

  it('validates Gemini commentary strictly and rejects invalid, ungrounded, markdown, multi-line, or contradictory lines', () => {
    const fourBall = makeBall({ seq: 10, runs: 4, batter_runs: 4, event_label: '4' });
    const structured = {
      over: '1.3',
      battingTeam: fourBall.batting_team,
      bowlingTeam: fourBall.bowling_team,
      striker: fourBall.striker_name,
      bowler: fourBall.bowler_name,
      totalRuns: fourBall.runs,
      batterRuns: fourBall.batter_runs,
      extraRuns: fourBall.extra_runs,
      extraType: fourBall.extra_type,
      isWicket: fourBall.is_wicket,
      wicketType: fourBall.wicket_type,
      dismissedBatter: fourBall.dismissed_batter,
      eventLabel: fourBall.event_label,
    };

    expect(validateCommentaryOutput('Crisp drive from R. Sharma races for 4 off M. Siraj.', fourBall, structured).valid).toBe(true);
    expect(validateCommentaryOutput('', fourBall, structured).valid).toBe(false);
    expect(validateCommentaryOutput('Line 1\nLine 2', fourBall, structured).valid).toBe(false);
    expect(validateCommentaryOutput('**FOUR!** Great shot by R. Sharma.', fourBall, structured).valid).toBe(false);
    expect(validateCommentaryOutput('R. Sharma reaches 145 runs with that four!', fourBall, structured).valid).toBe(false);
    expect(validateCommentaryOutput('V. Kohli cracks a four off M. Siraj.', fourBall, structured).valid).toBe(false);
    expect(validateCommentaryOutput('Chennai Super Kings cheer that four!', fourBall, structured).valid).toBe(false);
    expect(validateCommentaryOutput('Clean bowled by M. Siraj!', fourBall, structured).valid).toBe(false);
    expect(validateCommentaryOutput('SIX! Launched high over the ropes!', fourBall, structured).valid).toBe(false);
    expect(validateCommentaryOutput('Dot ball, no run off M. Siraj.', fourBall, structured).valid).toBe(false);
  });

  it('returns provider gemini only for valid Gemini output and falls back on invalid/hallucinated output', async () => {
    const ball = makeBall({ seq: 21, runs: 6, batter_runs: 6, event_label: '6' });

    // Valid Gemini output (and prompt contains ONLY structured delivery JSON)
    let seenPrompt = '';
    setGeminiClientForTesting(
      createGeminiClient({
        getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
        logger: () => {},
        transport: async (req) => {
          seenPrompt = req.prompt;
          return 'Massive strike by R. Sharma launches M. Siraj over the ropes!';
        },
      })
    );
    const validRes = await generateBallCommentary(ball);
    expect(validRes.provider).toBe('gemini');
    expect(seenPrompt).toContain('"striker":"R. Sharma"');
    expect(seenPrompt).not.toContain('runRate');
    expect(seenPrompt).not.toContain('topScorer');

    // Invalid Gemini output (invented number) -> MUST fall back, never persisted as 'gemini'
    resetCommentaryThrottleForTesting();
    setGeminiClientForTesting(
      createGeminiClient({
        getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
        logger: () => {},
        transport: async () => 'R. Sharma moves to 88 with that huge six!',
      })
    );
    const rejectedRes = await generateBallCommentary(ball);
    expect(rejectedRes.provider).toBe('fallback');
    expect(rejectedRes.text).toContain('R. Sharma');
  });

  it('keeps ball broadcasting unblocked and deduplicates commentary persistence on Gemini failure', async () => {
    const events: string[] = [];
    const persistedByBallId = new Map<string, CommentaryRecord>();

    vi.spyOn(repo, 'saveCommentary').mockImplementation(async (input) => {
      // Mirror Supabase UNIQUE(ball_id) upsert semantics
      const rec: CommentaryRecord = {
        id: persistedByBallId.get(input.ballId)?.id ?? `c-${input.seq}`,
        match_id: input.matchId,
        ball_id: input.ballId,
        seq: input.seq,
        text: input.text,
        provider: input.provider,
        created_at: new Date().toISOString(),
      };
      persistedByBallId.set(input.ballId, rec);
      return rec;
    });

    vi.useFakeTimers();
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      failureThreshold: 1,
      logger: () => {},
      operationConfig: { commentary: { timeoutMs: 100 } },
      transport: async () => {
        throw new GoogleGenerativeAIFetchError('Down', 503, 'Service Unavailable');
      },
    });
    setGeminiClientForTesting(client);

    const ball1 = makeBall({ seq: 30, runs: 4, batter_runs: 4, event_label: '4' });
    const ball2 = makeBall({ seq: 31, runs: 6, batter_runs: 6, event_label: '6' });

    // Ball 1: broadcast immediately before async commentary completes
    events.push(`ball:${ball1.seq}`);
    const c1Promise = generateBallCommentary(ball1).then(async (c) => {
      await repo.saveCommentary({ matchId: 'demo', ballId: ball1.id, seq: ball1.seq, text: c.text, provider: c.provider });
      events.push(`commentary:${ball1.seq}:${c.provider}`);
    });
    // Ball 2 proceeds normally without waiting for ball 1 commentary
    events.push(`ball:${ball2.seq}`);
    await c1Promise;

    // Duplicate retry for ball 1 overwrites same ball_id slot (zero duplicate rows)
    const c1Retry = await generateBallCommentary(ball1);
    await repo.saveCommentary({ matchId: 'demo', ballId: ball1.id, seq: ball1.seq, text: c1Retry.text, provider: c1Retry.provider });

    expect(events).toEqual(['ball:30', 'ball:31', 'commentary:30:fallback']);
    expect(persistedByBallId.size).toBe(1);
    expect(persistedByBallId.get(ball1.id)?.provider).toBe('fallback');
    expect(client.getCircuitState().state).toBe('OPEN');
  });
});

describe('Selective Gemini commentary optimization', () => {
  afterEach(() => {
    setGeminiClientForTesting(null);
    resetCommentaryThrottleForTesting();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function installMockGemini(reply = (ball?: BallRecord) =>
    ball?.is_wicket
      ? 'WICKET! R. Sharma is bowled by M. Siraj.'
      : ball?.extra_type === 'noball'
        ? 'No-ball by M. Siraj, 1 extra run conceded.'
        : ball?.batter_runs === 6
          ? 'SIX! R. Sharma launches M. Siraj high over the ropes.'
          : ball?.batter_runs === 4
            ? 'FOUR! Crisp drive from R. Sharma off M. Siraj.'
            : 'Tidy delivery by M. Siraj to R. Sharma.'
  ) {
    const calls: string[] = [];
    let currentBall: BallRecord | undefined;
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-3.1-flash-lite' }),
      logger: () => {},
      transport: async (req) => {
        calls.push(req.prompt);
        return reply(currentBall);
      },
    });
    setGeminiClientForTesting(client);
    return {
      calls,
      client,
      setCurrentBall: (b: BallRecord) => {
        currentBall = b;
      },
    };
  }

  it('marks wickets, sixes, fours, and no-balls as Gemini-eligible', async () => {
    const eligible: BallRecord[] = [
      makeBall({ seq: 1, runs: 0, batter_runs: 0, is_wicket: true, wicket_type: 'bowled', dismissed_batter: 'R. Sharma', event_label: 'W' }),
      makeBall({ seq: 2, runs: 6, batter_runs: 6, event_label: '6' }),
      makeBall({ seq: 3, runs: 4, batter_runs: 4, event_label: '4' }),
      makeBall({ seq: 4, runs: 1, batter_runs: 0, extra_runs: 1, extra_type: 'noball', is_legal: false, event_label: 'NB' }),
    ];

    const mock = installMockGemini();
    for (const ball of eligible) {
      resetCommentaryThrottleForTesting();
      expect(isGeminiEligibleBall(ball)).toBe(true);
      mock.setCurrentBall(ball);
      const res = await generateBallCommentary(ball, { hasActiveViewers: true, now: 100_000 });
      expect(res.provider).toBe('gemini');
    }
    expect(mock.calls).toHaveLength(4);
  });

  it('uses deterministic fallback immediately for dots, singles, doubles, triples, wides, byes, and leg-byes', async () => {
    const ineligible: BallRecord[] = [
      makeBall({ seq: 10, runs: 0, batter_runs: 0, event_label: '0' }),
      makeBall({ seq: 11, runs: 1, batter_runs: 1, event_label: '1' }),
      makeBall({ seq: 12, runs: 2, batter_runs: 2, event_label: '2' }),
      makeBall({ seq: 13, runs: 3, batter_runs: 3, event_label: '3' }),
      makeBall({ seq: 14, runs: 1, batter_runs: 0, extra_runs: 1, extra_type: 'wide', is_legal: false, event_label: 'WD' }),
      makeBall({ seq: 15, runs: 1, batter_runs: 0, extra_runs: 1, extra_type: 'bye', event_label: '1B' }),
      makeBall({ seq: 16, runs: 2, batter_runs: 0, extra_runs: 2, extra_type: 'legbye', event_label: '2LB' }),
    ];

    const mock = installMockGemini();
    for (const ball of ineligible) {
      expect(isGeminiEligibleBall(ball)).toBe(false);
      expect(evaluateCommentaryEligibility(ball, { hasActiveViewers: true, now: 100_000 })).toEqual({
        useGemini: false,
        reason: 'ineligible_event',
      });
      const res = await generateBallCommentary(ball, { hasActiveViewers: true, now: 100_000 });
      expect(res.provider).toBe('fallback');
    }
    expect(mock.calls).toHaveLength(0);
    expect(mock.client.getCircuitState().consecutiveFailures).toBe(0);
  });

  it('enforces the 12-second per-match cooldown for non-wicket eligible events', async () => {
    const four1 = makeBall({ seq: 20, runs: 4, batter_runs: 4, event_label: '4' });
    const six1 = makeBall({ seq: 21, runs: 6, batter_runs: 6, event_label: '6' });
    const four2 = makeBall({ seq: 22, runs: 4, batter_runs: 4, event_label: '4' });
    const otherMatchFour = makeBall({ seq: 23, match_id: 'match-b', runs: 4, batter_runs: 4, event_label: '4' });

    const mock = installMockGemini();
    mock.setCurrentBall(four1);
    const r1 = await generateBallCommentary(four1, { hasActiveViewers: true, now: 1_000_000 });
    expect(r1.provider).toBe('gemini');

    // Inside 12s window on same match -> fallback without calling Gemini
    mock.setCurrentBall(six1);
    expect(evaluateCommentaryEligibility(six1, { hasActiveViewers: true, now: 1_011_999 })).toEqual({
      useGemini: false,
      reason: 'cooldown',
    });
    const r2 = await generateBallCommentary(six1, { hasActiveViewers: true, now: 1_011_999 });
    expect(r2.provider).toBe('fallback');

    // Independent match is not blocked by match 'demo' cooldown
    mock.setCurrentBall(otherMatchFour);
    const rOther = await generateBallCommentary(otherMatchFour, { hasActiveViewers: true, now: 1_002_000 });
    expect(rOther.provider).toBe('gemini');

    // At exactly 12,000 ms on same match -> eligible again
    mock.setCurrentBall(four2);
    const r3 = await generateBallCommentary(four2, { hasActiveViewers: true, now: 1_012_000 });
    expect(r3.provider).toBe('gemini');

    expect(mock.calls).toHaveLength(3);
  });

  it('allows wicket priority bypass while strictly enforcing the 4-second minimum', async () => {
    expect(WICKET_COMMENTARY_MIN_INTERVAL_MS).toBe(4000);
    const four = makeBall({ seq: 30, runs: 4, batter_runs: 4, event_label: '4' });
    const wicket = makeBall({
      seq: 31,
      runs: 0,
      batter_runs: 0,
      is_wicket: true,
      wicket_type: 'bowled',
      dismissed_batter: 'R. Sharma',
      event_label: 'W',
    });

    const mock = installMockGemini();
    mock.setCurrentBall(four);
    expect((await generateBallCommentary(four, { hasActiveViewers: true, now: 2_000_000 })).provider).toBe('gemini');

    // 3,999 ms later -> wicket blocked by hard 4s floor
    mock.setCurrentBall(wicket);
    expect(evaluateCommentaryEligibility(wicket, { hasActiveViewers: true, now: 2_003_999 })).toEqual({
      useGemini: false,
      reason: 'wicket_cooldown',
    });
    expect((await generateBallCommentary(wicket, { hasActiveViewers: true, now: 2_003_999 })).provider).toBe('fallback');

    // 4,000 ms later -> wicket bypasses the 12s normal cooldown
    expect((await generateBallCommentary(wicket, { hasActiveViewers: true, now: 2_004_000 })).provider).toBe('gemini');

    // Another wicket 3,999 ms after the previous wicket -> blocked again
    expect((await generateBallCommentary(wicket, { hasActiveViewers: true, now: 2_007_999 })).provider).toBe('fallback');

    // Another wicket 4,000 ms later -> allowed
    expect((await generateBallCommentary(wicket, { hasActiveViewers: true, now: 2_008_000 })).provider).toBe('gemini');

    expect(mock.calls).toHaveLength(3);
  });

  it('skips Gemini immediately when there are no active viewers without consuming cooldown', async () => {
    const wicket = makeBall({
      seq: 40,
      runs: 0,
      batter_runs: 0,
      is_wicket: true,
      wicket_type: 'bowled',
      dismissed_batter: 'R. Sharma',
      event_label: 'W',
    });

    const mock = installMockGemini();
    mock.setCurrentBall(wicket);

    expect(evaluateCommentaryEligibility(wicket, { hasActiveViewers: false, now: 3_000_000 })).toEqual({
      useGemini: false,
      reason: 'no_viewers',
    });
    const noViewerRes = await generateBallCommentary(wicket, { hasActiveViewers: false, now: 3_000_000 });
    expect(noViewerRes.provider).toBe('fallback');
    expect(mock.calls).toHaveLength(0);

    // Viewer connects immediately after -> slot was NOT consumed
    const withViewerRes = await generateBallCommentary(wicket, { hasActiveViewers: true, now: 3_000_100 });
    expect(withViewerRes.provider).toBe('gemini');
    expect(mock.calls).toHaveLength(1);
  });

  it('reserves the cooldown slot synchronously so concurrent deliveries cannot bypass throttling', async () => {
    let releaseFirst!: () => void;
    let transportCalls = 0;

    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-3.1-flash-lite' }),
      logger: () => {},
      transport: async () => {
        transportCalls += 1;
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
        return 'SIX! R. Sharma launches M. Siraj over the ropes.';
      },
    });
    setGeminiClientForTesting(client);

    const six1 = makeBall({ seq: 50, runs: 6, batter_runs: 6, event_label: '6' });
    const six2 = makeBall({ seq: 51, runs: 6, batter_runs: 6, event_label: '6' });
    const wicket = makeBall({
      seq: 52,
      runs: 0,
      batter_runs: 0,
      is_wicket: true,
      wicket_type: 'bowled',
      dismissed_batter: 'R. Sharma',
      event_label: 'W',
    });

    const p1 = generateBallCommentary(six1, { hasActiveViewers: true, now: 4_000_000 });
    const p2 = generateBallCommentary(six2, { hasActiveViewers: true, now: 4_000_000 });
    const p3 = generateBallCommentary(wicket, { hasActiveViewers: true, now: 4_000_000 });

    releaseFirst();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

    expect(transportCalls).toBe(1);
    expect(r1.provider).toBe('gemini');
    expect(r2.provider).toBe('fallback');
    expect(r3.provider).toBe('fallback');
  });

  it('supports all and off commentary modes', async () => {
    const dot = makeBall({ seq: 60, runs: 0, batter_runs: 0, event_label: '0' });
    const wicket = makeBall({
      seq: 61,
      runs: 0,
      batter_runs: 0,
      is_wicket: true,
      wicket_type: 'bowled',
      dismissed_batter: 'R. Sharma',
      event_label: 'W',
    });

    const mock = installMockGemini();

    // 'off' skips even wickets
    mock.setCurrentBall(wicket);
    expect(evaluateCommentaryEligibility(wicket, { mode: 'off', hasActiveViewers: true, now: 5_000_000 })).toEqual({
      useGemini: false,
      reason: 'mode_off',
    });
    expect((await generateBallCommentary(wicket, { mode: 'off', hasActiveViewers: true, now: 5_000_000 })).provider).toBe('fallback');
    expect(mock.calls).toHaveLength(0);

    // 'all' allows routine dots through to Gemini (still respects cooldown unless interval is 0)
    mock.setCurrentBall(dot);
    expect((await generateBallCommentary(dot, { mode: 'all', hasActiveViewers: true, now: 5_000_000 })).provider).toBe('gemini');
    expect((await generateBallCommentary(dot, { mode: 'all', hasActiveViewers: true, now: 5_001_000 })).provider).toBe('fallback');
    expect((await generateBallCommentary(dot, { mode: 'all', hasActiveViewers: true, minIntervalMs: 0, now: 5_001_500 })).provider).toBe('gemini');
    expect(mock.calls).toHaveLength(2);
  });

  it('still falls back cleanly and updates circuit breaker when Gemini fails on an eligible delivery', async () => {
    const six = makeBall({ seq: 70, runs: 6, batter_runs: 6, event_label: '6' });
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-3.1-flash-lite' }),
      failureThreshold: 1,
      logger: () => {},
      transport: async () => {
        throw new GoogleGenerativeAIFetchError('Quota exceeded', 429, 'Too Many Requests');
      },
    });
    setGeminiClientForTesting(client);

    const res = await generateBallCommentary(six, { hasActiveViewers: true, now: 6_000_000 });
    expect(res.provider).toBe('fallback');
    expect(res.text).toContain('R. Sharma');
    expect(client.getCircuitState().state).toBe('OPEN');
  });
});
