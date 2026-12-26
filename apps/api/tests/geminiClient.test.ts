import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleGenerativeAIFetchError } from '@google/generative-ai';
import type { BallRecord } from '@krikbuzz/shared';
import {
  createGeminiClient,
  GEMINI_OPERATION_CONFIG,
  GeminiClientError,
  sanitizeGeminiMessage,
  type GeminiLogEntry,
  type GeminiTransport,
  type GeminiTransportRequest,
} from '../src/services/geminiClient';
import {
  generateBallCommentary,
  moderateChatMessage,
  resetCommentaryThrottleForTesting,
  setGeminiClientForTesting,
} from '../src/services/aiService';

const sampleBall: BallRecord = {
  id: 'b-1',
  match_id: 'demo',
  cycle_number: 1,
  seq: 12,
  innings: 1,
  over_number: 2,
  ball_number: 6,
  runs: 4,
  batter_runs: 4,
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
  event_label: '4',
  created_at: new Date().toISOString(),
};

function makeClock(start = 1_700_000_000_000) {
  let current = start;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

describe('Gemini client resilience (mocked transport)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    setGeminiClientForTesting(null);
    resetCommentaryThrottleForTesting();
    vi.useRealTimers();
  });

  it('returns text on a successful Gemini response and keeps circuit CLOSED', async () => {
    const logs: GeminiLogEntry[] = [];
    const seenRequests: GeminiTransportRequest[] = [];
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key-123', model: 'gemini-2.0-flash' }),
      logger: (entry) => logs.push(entry),
      transport: async (req) => {
        seenRequests.push(req);
        return '  Crisp drive through extra cover for four!  ';
      },
    });

    const text = await client.generateText({
      operation: 'commentary',
      prompt: 'Describe delivery',
    });

    expect(text).toBe('Crisp drive through extra cover for four!');
    expect(seenRequests[0].model).toBe('gemini-2.0-flash');
    expect(seenRequests[0].signal.aborted).toBe(false);
    expect(client.getCircuitState().state).toBe('CLOSED');
    expect(logs).toHaveLength(0);
  });

  it('fails fast with MISSING_API_KEY without calling transport or tripping circuit', async () => {
    const transport = vi.fn<GeminiTransport>();
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: '   ', model: 'gemini-2.0-flash' }),
      transport,
      logger: () => {},
    });

    await expect(
      client.generateText({ operation: 'commentary', prompt: 'Hi' })
    ).rejects.toMatchObject({
      code: 'MISSING_API_KEY',
      operation: 'commentary',
      retryable: false,
    });

    expect(transport).not.toHaveBeenCalled();
    expect(client.getCircuitState().state).toBe('CLOSED');
    expect(client.getCircuitState().consecutiveFailures).toBe(0);
  });

  it('applies per-operation maxOutputTokens and responseMimeType config', async () => {
    const captured = new Map<string, GeminiTransportRequest['generationConfig']>();
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      logger: () => {},
      transport: async (req) => {
        if (req.prompt === 'commentary') {
          captured.set('commentary', req.generationConfig);
          return 'Four runs!';
        }
        if (req.prompt === 'moderation') {
          captured.set('moderation', req.generationConfig);
          return '{"allowed": true}';
        }
        if (req.prompt === 'ask') {
          captured.set('ask', req.generationConfig);
          return 'Run rate is 8.5.';
        }
        captured.set('summary', req.generationConfig);
        return '["Line 1","Line 2","Line 3"]';
      },
    });

    await client.generateText({ operation: 'commentary', prompt: 'commentary' });
    await client.generateJson(
      { operation: 'moderation', prompt: 'moderation' },
      (p) => p as { allowed: boolean }
    );
    await client.generateText({ operation: 'ask', prompt: 'ask' });
    await client.generateJson(
      { operation: 'summary', prompt: 'summary' },
      (p) => p as string[]
    );

    expect(captured.get('commentary')).toEqual({
      maxOutputTokens: GEMINI_OPERATION_CONFIG.commentary.maxOutputTokens,
      responseMimeType: 'text/plain',
      temperature: GEMINI_OPERATION_CONFIG.commentary.temperature,
    });
    expect(captured.get('moderation')).toEqual({
      maxOutputTokens: GEMINI_OPERATION_CONFIG.moderation.maxOutputTokens,
      responseMimeType: 'application/json',
      temperature: GEMINI_OPERATION_CONFIG.moderation.temperature,
    });
    expect(captured.get('ask')).toEqual({
      maxOutputTokens: GEMINI_OPERATION_CONFIG.ask.maxOutputTokens,
      responseMimeType: 'text/plain',
      temperature: GEMINI_OPERATION_CONFIG.ask.temperature,
    });
    expect(captured.get('summary')).toEqual({
      maxOutputTokens: GEMINI_OPERATION_CONFIG.summary.maxOutputTokens,
      responseMimeType: 'application/json',
      temperature: GEMINI_OPERATION_CONFIG.summary.temperature,
    });
  });

  it('aborts the underlying request AbortSignal on timeout and clears timer on success', async () => {
    let observedSignal: AbortSignal | undefined;
    let abortedDuringRequest = false;
    const clock = makeClock();

    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      now: clock.now,
      logger: () => {},
      operationConfig: { commentary: { timeoutMs: 200 } },
      transport: (req) =>
        new Promise<string>((_resolve, reject) => {
          observedSignal = req.signal;
          req.signal.addEventListener('abort', () => {
            abortedDuringRequest = true;
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        }),
    });

    const promise = client.generateText({ operation: 'commentary', prompt: 'slow' });
    const assertion = expect(promise).rejects.toMatchObject({
      code: 'TIMEOUT',
      retryable: true,
    });

    await vi.advanceTimersByTimeAsync(200);
    await assertion;

    expect(observedSignal?.aborted).toBe(true);
    expect(abortedDuringRequest).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('distinguishes caller cancellation from timeout without tripping the circuit', async () => {
    let abortedSignal = false;
    const caller = new AbortController();
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      logger: () => {},
      operationConfig: { commentary: { timeoutMs: 5000 } },
      transport: (req) =>
        new Promise<string>((_resolve, reject) => {
          req.signal.addEventListener('abort', () => {
            abortedSignal = true;
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        }),
    });

    const promise = client.generateText({
      operation: 'commentary',
      prompt: 'cancel me',
      signal: caller.signal,
    });
    const assertion = expect(promise).rejects.toMatchObject({
      code: 'CANCELLED',
      retryable: false,
    });

    caller.abort();
    await assertion;

    expect(abortedSignal).toBe(true);
    expect(client.getCircuitState().consecutiveFailures).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    {
      label: 'HTTP 429',
      err: new GoogleGenerativeAIFetchError('Too Many Requests', 429, 'Too Many Requests'),
      code: 'RATE_LIMITED',
      status: 429,
      retryable: true,
    },
    {
      label: 'HTTP 500',
      err: new GoogleGenerativeAIFetchError('Internal Server Error', 500, 'Internal Server Error'),
      code: 'PROVIDER_UNAVAILABLE',
      status: 500,
      retryable: true,
    },
    {
      label: 'HTTP 503',
      err: new GoogleGenerativeAIFetchError('Service Unavailable', 503, 'Service Unavailable'),
      code: 'PROVIDER_UNAVAILABLE',
      status: 503,
      retryable: true,
    },
    {
      label: 'HTTP 401 auth failure',
      err: new GoogleGenerativeAIFetchError('API_KEY_INVALID', 401, 'Unauthorized'),
      code: 'AUTH_FAILURE',
      status: 401,
      retryable: false,
    },
    {
      label: 'network failure',
      err: new TypeError('fetch failed: ECONNRESET'),
      code: 'PROVIDER_UNAVAILABLE',
      status: undefined,
      retryable: true,
    },
  ])('classifies $label correctly', async ({ err, code, status, retryable }) => {
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      logger: () => {},
      transport: async () => {
        throw err;
      },
    });

    await expect(
      client.generateText({ operation: 'commentary', prompt: 'test' })
    ).rejects.toMatchObject({
      code,
      status,
      retryable,
    });
  });

  it('rejects malformed structured JSON and never treats invalid moderation JSON as Gemini approval', async () => {
    let mode: 'malformed' | 'wrong-shape' = 'malformed';
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      logger: () => {},
      transport: async () => (mode === 'malformed' ? '{not valid json' : '{"allowed":"yes"}'),
    });

    await expect(
      client.generateJson({ operation: 'moderation', prompt: 'test' }, (p) => p)
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });

    mode = 'wrong-shape';
    setGeminiClientForTesting(client);
    const modResult = await moderateChatMessage('Great bowling!');
    expect(modResult.provider).toBe('heuristic');
    expect(client.getCircuitState().consecutiveFailures).toBe(2);
  });

  it('opens circuit after threshold, rejects while open, allows a single HALF_OPEN probe, and recovers', async () => {
    const clock = makeClock();
    const logs: GeminiLogEntry[] = [];
    let shouldFail = true;
    let calls = 0;

    let releaseProbe!: (value: string) => void;
    let holdProbe = false;

    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      failureThreshold: 3,
      cooldownMs: 30_000,
      now: clock.now,
      logger: (entry) => logs.push(entry),
      transport: async () => {
        calls += 1;
        if (holdProbe) {
          return new Promise<string>((resolve) => {
            releaseProbe = resolve;
          });
        }
        if (shouldFail) {
          throw new GoogleGenerativeAIFetchError('Service Unavailable', 503, 'Service Unavailable');
        }
        return 'Recovered response';
      },
    });

    // 3 consecutive failures open the circuit
    for (let i = 0; i < 3; i += 1) {
      await expect(
        client.generateText({ operation: 'commentary', prompt: 'p' })
      ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    }
    expect(calls).toBe(3);
    expect(client.getCircuitState().state).toBe('OPEN');

    // During cooldown, requests are rejected immediately without calling transport
    clock.advance(10_000);
    await expect(
      client.generateText({ operation: 'commentary', prompt: 'p' })
    ).rejects.toMatchObject({ code: 'CIRCUIT_OPEN' });
    expect(calls).toBe(3);

    // After cooldown, only ONE concurrent HALF_OPEN probe is allowed through
    clock.advance(20_000);
    shouldFail = false;
    holdProbe = true;
    const probePromise = client.generateText({ operation: 'commentary', prompt: 'probe' });
    await expect(
      client.generateText({ operation: 'ask', prompt: 'blocked concurrent' })
    ).rejects.toMatchObject({ code: 'CIRCUIT_OPEN' });
    expect(calls).toBe(4);
    expect(client.getCircuitState().state).toBe('HALF_OPEN');

    releaseProbe('Recovered response');
    await expect(probePromise).resolves.toBe('Recovered response');
    expect(client.getCircuitState().state).toBe('CLOSED');
    expect(client.getCircuitState().consecutiveFailures).toBe(0);
    expect(logs.some((e) => e.event === 'gemini_circuit_opened')).toBe(true);
    expect(logs.some((e) => e.event === 'gemini_circuit_half_open')).toBe(true);
    expect(logs.some((e) => e.event === 'gemini_circuit_recovered')).toBe(true);
  });

  it('re-opens circuit cleanly when a HALF_OPEN probe fails and handles concurrent failures', async () => {
    const clock = makeClock();
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      failureThreshold: 3,
      cooldownMs: 15_000,
      now: clock.now,
      logger: () => {},
      transport: async () => {
        throw new GoogleGenerativeAIFetchError('Rate limit', 429, 'Too Many Requests');
      },
    });

    // Fire 4 concurrent failures while CLOSED
    const results = await Promise.allSettled([
      client.generateText({ operation: 'commentary', prompt: '1' }),
      client.generateText({ operation: 'commentary', prompt: '2' }),
      client.generateText({ operation: 'commentary', prompt: '3' }),
      client.generateText({ operation: 'commentary', prompt: '4' }),
    ]);

    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(client.getCircuitState().state).toBe('OPEN');
    const openedAt = client.getCircuitState().openedAt;

    // Advance past cooldown and fail the recovery probe -> re-opens with fresh openedAt
    clock.advance(15_000);
    await expect(
      client.generateText({ operation: 'commentary', prompt: 'probe' })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(client.getCircuitState().state).toBe('OPEN');
    expect(client.getCircuitState().openedAt).toBe((openedAt ?? 0) + 15_000);
  });

  it('falls back cleanly for commentary and never blocks live ball broadcast when Gemini fails', async () => {
    const events: Array<{ type: string; seq: number }> = [];
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      failureThreshold: 1,
      logger: () => {},
      transport: async () => {
        throw new GoogleGenerativeAIFetchError('Unavailable', 503, 'Service Unavailable');
      },
    });
    setGeminiClientForTesting(client);

    // Mirror simulator order: broadcast ball first, run commentary asynchronously
    events.push({ type: 'ball', seq: sampleBall.seq });
    const commentaryPromise = generateBallCommentary(sampleBall).then((c) => {
      events.push({ type: `commentary:${c.provider}`, seq: sampleBall.seq });
      return c;
    });

    // Ball event is already delivered before commentary resolves
    expect(events[0]).toEqual({ type: 'ball', seq: sampleBall.seq });

    const commentary = await commentaryPromise;
    expect(commentary.provider).toBe('fallback');
    expect(commentary.text).toContain('R. Sharma');
    expect(events[1]).toEqual({ type: 'commentary:fallback', seq: sampleBall.seq });
    expect(client.getCircuitState().state).toBe('OPEN');
  });

  it('redacts API keys and bearer tokens from structured error messages', () => {
    const secret = 'AIzaSyFakeSecretValueForRedactionTest123';
    const raw = `Request failed https://generativelanguage.googleapis.com/v1?key=${secret} Authorization: Bearer tok_abc123`;
    const safe = sanitizeGeminiMessage(raw);

    expect(safe).not.toContain(secret);
    expect(safe).not.toContain('tok_abc123');
    expect(safe).toContain('[REDACTED');
    expect(new GeminiClientError({ code: 'AUTH_FAILURE', operation: 'ask', message: safe }).code).toBe(
      'AUTH_FAILURE'
    );
  });
});
