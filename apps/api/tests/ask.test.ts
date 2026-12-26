import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleGenerativeAIFetchError } from '@google/generative-ai';
import {
  buildMatchScoreboard,
  type BallRecord,
  type MatchRecord,
} from '@krikbuzz/shared';
import { createApp } from '../src/app';
import * as repo from '../src/db/repository';
import { signAuthToken } from '../src/middleware/auth';
import {
  areNumbersGrounded,
  phraseGroundedAnswer,
  setGeminiClientForTesting,
  validateAnswerGrounding,
} from '../src/services/aiService';
import {
  ASK_RATE_LIMIT_MAX,
  askRateLimiter,
  buildAnswerPlan,
  buildAskRateLimitKey,
  checkAskRateLimit,
  pluralize,
  resolveMentionedPlayer,
  UNSUPPORTED_MESSAGE,
} from '../src/services/askService';
import { createGeminiClient } from '../src/services/geminiClient';

function makeMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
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
    last_seq: 6,
    winner_text: null,
    simulator_enabled: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeBall(overrides: Partial<BallRecord> & Pick<BallRecord, 'seq' | 'over_number' | 'ball_number'>): BallRecord {
  return {
    id: `b-${overrides.seq}`,
    match_id: 'demo',
    cycle_number: 1,
    innings: 1,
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

const sampleBalls: BallRecord[] = [
  makeBall({ seq: 1, over_number: 1, ball_number: 1, runs: 4, batter_runs: 4, event_label: '4' }),
  makeBall({ seq: 2, over_number: 1, ball_number: 2, runs: 6, batter_runs: 6, event_label: '6' }),
  makeBall({ seq: 3, over_number: 1, ball_number: 3, runs: 1, batter_runs: 1, event_label: '1' }),
  makeBall({
    seq: 4,
    over_number: 1,
    ball_number: 4,
    runs: 0,
    batter_runs: 0,
    is_wicket: true,
    wicket_type: 'bowled',
    dismissed_batter: 'I. Kishan',
    striker_name: 'I. Kishan',
    non_striker_name: 'R. Sharma',
    event_label: 'W',
  }),
  makeBall({
    seq: 5,
    over_number: 1,
    ball_number: 5,
    runs: 2,
    batter_runs: 2,
    striker_name: 'S. Yadav',
    non_striker_name: 'R. Sharma',
    event_label: '2',
  }),
  makeBall({
    seq: 6,
    over_number: 1,
    ball_number: 6,
    runs: 0,
    batter_runs: 0,
    striker_name: 'S. Yadav',
    non_striker_name: 'R. Sharma',
    event_label: '0',
  }),
];

describe('Ask the Match — grammar, intents, entity resolution, grounding, rate limit', () => {
  beforeEach(() => {
    askRateLimiter.reset();
    setGeminiClientForTesting(
      createGeminiClient({
        getConfig: () => ({ apiKey: '', model: 'gemini-2.0-flash' }),
        logger: () => {},
      })
    );
  });

  afterEach(() => {
    setGeminiClientForTesting(null);
    vi.restoreAllMocks();
    vi.useRealTimers();
    askRateLimiter.reset();
  });

  it('formats singular and plural counts cleanly without fragile replacements', () => {
    expect(pluralize(1, 'six', 'sixes')).toBe('1 six');
    expect(pluralize(2, 'six', 'sixes')).toBe('2 sixes');
    expect(pluralize(1, 'four')).toBe('1 four');
    expect(pluralize(3, 'four')).toBe('3 fours');
    expect(pluralize(1, 'wicket')).toBe('1 wicket');
    expect(pluralize(0, 'wicket')).toBe('0 wickets');

    const scoreboard = buildMatchScoreboard(makeMatch(), [], sampleBalls);
    const batterAnswer = buildAnswerPlan('How many runs has R. Sharma scored?', scoreboard).deterministicAnswer;
    expect(batterAnswer).toContain('1 four, 1 six');
    expect(batterAnswer).not.toContain('1 fours');
    expect(batterAnswer).not.toContain('1 sixes');

    const bowlerAnswer = buildAnswerPlan('How many wickets has M. Siraj taken?', scoreboard).deterministicAnswer;
    expect(bowlerAnswer).toContain('1 wicket');
    expect(bowlerAnswer).not.toContain('1 wickets');

    const multiBalls = [
      ...sampleBalls,
      makeBall({ seq: 7, over_number: 2, ball_number: 1, runs: 4, batter_runs: 4, event_label: '4' }),
      makeBall({ seq: 8, over_number: 2, ball_number: 2, runs: 6, batter_runs: 6, event_label: '6' }),
      makeBall({
        seq: 9,
        over_number: 2,
        ball_number: 3,
        runs: 0,
        is_wicket: true,
        wicket_type: 'caught',
        dismissed_batter: 'S. Yadav',
        striker_name: 'S. Yadav',
        event_label: 'W',
      }),
    ];
    const multiBoard = buildMatchScoreboard(makeMatch({ last_seq: 9 }), [], multiBalls);
    const multiBatter = buildAnswerPlan('How many runs has R. Sharma scored?', multiBoard).deterministicAnswer;
    expect(multiBatter).toContain('2 fours, 2 sixes');
    const multiBowler = buildAnswerPlan('How many wickets has M. Siraj taken?', multiBoard).deterministicAnswer;
    expect(multiBowler).toContain('2 wickets');
  });

  it('answers match-result questions accurately across live, chase, defence, tie, and missing winner', () => {
    const chaseBalls = [
      ...sampleBalls,
      makeBall({
        seq: 7,
        innings: 2,
        over_number: 1,
        ball_number: 1,
        runs: 14,
        batter_runs: 6,
        batting_team: 'Bengaluru Strikers',
        bowling_team: 'Mumbai Mavericks',
        striker_name: 'V. Kohli',
        bowler_name: 'J. Bumrah',
        event_label: '6',
      }),
    ];

    // Live match
    const liveBoard = buildMatchScoreboard(makeMatch({ status: 'live' }), [], sampleBalls);
    expect(buildAnswerPlan('Who won?', liveBoard).deterministicAnswer).toContain('still in progress');

    // Innings break
    const breakBoard = buildMatchScoreboard(makeMatch({ status: 'innings_break' }), [], sampleBalls);
    expect(buildAnswerPlan('What was the final result?', breakBoard).deterministicAnswer).toContain('innings break');

    // Successful chase
    const chaseWin = buildMatchScoreboard(
      makeMatch({
        status: 'completed',
        current_innings: 2,
        last_seq: 7,
        winner_text: 'Bengaluru Strikers won by 10 wickets',
      }),
      [],
      chaseBalls
    );
    const chasePlan = buildAnswerPlan('Who won the match?', chaseWin);
    expect(chasePlan.useLlm).toBe(false);
    expect(chasePlan.deterministicAnswer).toContain('Bengaluru Strikers won by 10 wickets');
    expect(chasePlan.deterministicAnswer).toContain('13/1');
    expect(chasePlan.deterministicAnswer).toContain('14/0');

    // Successful defence
    const defenceWin = buildMatchScoreboard(
      makeMatch({
        status: 'completed',
        current_innings: 2,
        last_seq: 7,
        winner_text: 'Mumbai Mavericks won by 5 runs',
      }),
      [],
      [
        ...sampleBalls,
        makeBall({
          seq: 7,
          innings: 2,
          over_number: 1,
          ball_number: 1,
          runs: 8,
          batter_runs: 4,
          batting_team: 'Bengaluru Strikers',
          bowling_team: 'Mumbai Mavericks',
          striker_name: 'V. Kohli',
          bowler_name: 'J. Bumrah',
        }),
      ]
    );
    expect(buildAnswerPlan('Which team won?', defenceWin).deterministicAnswer).toContain(
      'Mumbai Mavericks won by 5 runs'
    );

    // Tied match
    const tiedBoard = buildMatchScoreboard(
      makeMatch({
        status: 'completed',
        current_innings: 2,
        last_seq: 7,
        winner_text: 'Match tied',
      }),
      [],
      [
        ...sampleBalls,
        makeBall({
          seq: 7,
          innings: 2,
          over_number: 1,
          ball_number: 1,
          runs: 13,
          batter_runs: 6,
          batting_team: 'Bengaluru Strikers',
          bowling_team: 'Mumbai Mavericks',
          striker_name: 'V. Kohli',
          bowler_name: 'J. Bumrah',
        }),
      ]
    );
    expect(buildAnswerPlan('Was the match tied?', tiedBoard).deterministicAnswer).toContain(
      'ended in a tie'
    );

    // Missing winner_text on completed match -> refuse cleanly
    const missingWinner = buildMatchScoreboard(
      makeMatch({ status: 'completed', winner_text: null }),
      [],
      sampleBalls
    );
    expect(buildAnswerPlan('Who won?', missingWinner).deterministicAnswer).toBe(UNSUPPORTED_MESSAGE);

    // External/historical "who won" questions must be refused instead of answering about the live match
    expect(buildAnswerPlan('Who won the 2011 Cricket World Cup?', chaseWin).deterministicAnswer).toBe(
      UNSUPPORTED_MESSAGE
    );
    expect(buildAnswerPlan('Who won IPL 2024?', chaseWin).deterministicAnswer).toBe(
      UNSUPPORTED_MESSAGE
    );
    expect(buildAnswerPlan('What is the toss result?', chaseWin).deterministicAnswer).toBe(
      UNSUPPORTED_MESSAGE
    );
    expect(buildAnswerPlan('What is the win probability?', chaseWin).deterministicAnswer).toBe(
      UNSUPPORTED_MESSAGE
    );
  });

  it('resolves exact full names, unique surnames, flags ambiguous surnames, and ignores unknown players', () => {
    const players = [
      { name: 'R. Sharma' },
      { name: 'J. Sharma' },
      { name: 'V. Kohli' },
    ];

    expect(resolveMentionedPlayer('How many runs has R. Sharma scored?', players)).toEqual({
      status: 'matched',
      player: { name: 'R. Sharma' },
    });

    expect(resolveMentionedPlayer('How many runs has Kohli scored?', players)).toEqual({
      status: 'matched',
      player: { name: 'V. Kohli' },
    });

    expect(resolveMentionedPlayer('How many runs has Sharma scored?', players)).toEqual({
      status: 'ambiguous',
      query: 'sharma',
      candidates: ['J. Sharma', 'R. Sharma'],
    });

    expect(resolveMentionedPlayer('How many runs has Stokes scored?', players)).toEqual({
      status: 'none',
    });

    const ambiguousBalls = [
      ...sampleBalls,
      makeBall({
        seq: 7,
        over_number: 2,
        ball_number: 1,
        runs: 1,
        batter_runs: 1,
        striker_name: 'J. Sharma',
        non_striker_name: 'R. Sharma',
        event_label: '1',
      }),
    ];
    const board = buildMatchScoreboard(makeMatch({ last_seq: 7 }), [], ambiguousBalls);
    const plan = buildAnswerPlan('How many runs has Sharma scored?', board);
    expect(plan.useLlm).toBe(false);
    expect(plan.deterministicAnswer).toContain('Multiple players match');
    expect(plan.deterministicAnswer).toContain('R. Sharma');
    expect(plan.deterministicAnswer).toContain('J. Sharma');

    // Unknown player does not invent stats
    expect(buildAnswerPlan('How many runs has Stokes scored?', board).deterministicAnswer).toBe(
      UNSUPPORTED_MESSAGE
    );
  });

  it('enforces exact decimal precision (no Math.trunc loophole) and validates entities, teams, results, and events', () => {
    const facts = {
      matchId: 'demo',
      matchStatus: 'live',
      teamA: 'Mumbai Mavericks',
      teamB: 'Bengaluru Strikers',
      topScorer: 'R. Sharma',
      runs: 11,
      balls: 3,
      runRate: 8.75,
      isWicket: false,
    };
    const context = {
      knownPlayers: ['R. Sharma', 'V. Kohli', 'M. Siraj'],
      knownTeams: ['Mumbai Mavericks', 'Bengaluru Strikers', 'MUM', 'BLR'],
      matchStatus: 'live',
      winnerText: null,
    };

    // Exact decimal preservation (no Math.trunc loophole!)
    expect(areNumbersGrounded('Run rate is 8.75.', facts)).toBe(true);
    expect(areNumbersGrounded('Run rate is 8.', facts)).toBe(false);
    expect(areNumbersGrounded('Run rate is 8.7.', facts)).toBe(false);
    expect(areNumbersGrounded('Run rate is 8.8.', facts)).toBe(false);
    expect(areNumbersGrounded('R. Sharma scored 11 runs off 3 balls.', facts)).toBe(true);
    expect(areNumbersGrounded('R. Sharma scored 12 runs off 3 balls.', facts)).toBe(false);

    // Valid grounded answer
    expect(
      validateAnswerGrounding('R. Sharma leads with 11 runs off 3 balls.', facts, context).grounded
    ).toBe(true);

    // Invented / wrong player name
    expect(
      validateAnswerGrounding('V. Kohli leads with 11 runs off 3 balls.', facts, context).grounded
    ).toBe(false);
    expect(
      validateAnswerGrounding('B. Stokes leads with 11 runs off 3 balls.', facts, context).grounded
    ).toBe(false);

    // Invented team name
    expect(
      validateAnswerGrounding('Chennai Super Kings scored 11 runs.', facts, context).grounded
    ).toBe(false);

    // Wrong match result while match is still live
    expect(
      validateAnswerGrounding('Mumbai Mavericks won by 11 runs.', facts, context).grounded
    ).toBe(false);

    // Unsupported dismissal / wicket claim on non-wicket delivery
    expect(
      validateAnswerGrounding('R. Sharma was caught out after 11 runs.', facts, context).grounded
    ).toBe(false);
    expect(
      validateAnswerGrounding('A huge wicket fell after 11 runs.', facts, context).grounded
    ).toBe(false);
  });

  it('discards ungrounded Gemini responses and falls back to deterministic answers on hallucination, timeout, or open circuit', async () => {
    const facts = {
      matchId: 'demo',
      matchStatus: 'live',
      teamA: 'Mumbai Mavericks',
      teamB: 'Bengaluru Strikers',
      topScorer: 'R. Sharma',
      runs: 11,
      balls: 3,
    };
    const context = {
      knownPlayers: ['R. Sharma', 'V. Kohli'],
      knownTeams: ['Mumbai Mavericks', 'Bengaluru Strikers'],
      matchStatus: 'live',
      winnerText: null,
    };
    const deterministic = 'The top scorer so far is R. Sharma with 11 runs off 3 balls.';

    // 1. Hallucinated player/number discarded
    setGeminiClientForTesting(
      createGeminiClient({
        getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
        transport: async () => 'V. Kohli leads with 55 runs off 10 balls.',
        logger: () => {},
      })
    );
    expect(await phraseGroundedAnswer('Who is top scorer?', facts, deterministic, context)).toBe(
      deterministic
    );

    // 2. Timeout & circuit-open fall back cleanly
    vi.useFakeTimers();
    const client = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      failureThreshold: 1,
      cooldownMs: 30_000,
      logger: () => {},
      operationConfig: { ask: { timeoutMs: 100 } },
      transport: (req) =>
        new Promise<string>((_resolve, reject) => {
          req.signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
          );
        }),
    });
    setGeminiClientForTesting(client);

    const pTimeout = phraseGroundedAnswer('Who is top scorer?', facts, deterministic, context);
    await vi.advanceTimersByTimeAsync(100);
    expect(await pTimeout).toBe(deterministic);
    expect(client.getCircuitState().state).toBe('OPEN');

    // Subsequent call while circuit is OPEN also falls back cleanly
    expect(await phraseGroundedAnswer('Who is top scorer?', facts, deterministic, context)).toBe(
      deterministic
    );
  });

  it('enforces per-user and per-IP rate limiting, cleans up expired entries, and blocks before calling Gemini', async () => {
    expect(buildAskRateLimitKey({ userId: 'u1', ip: '1.2.3.4' })).toBe('user:u1');
    expect(buildAskRateLimitKey({ ip: '1.2.3.4' })).toBe('ip:1.2.3.4');

    // Expired entry cleanup
    const t0 = 1_000_000;
    expect(checkAskRateLimit('ip:old', t0).allowed).toBe(true);
    expect(checkAskRateLimit('ip:fresh', t0 + 61_000).allowed).toBe(true);
    // After pruning expired entries, ip:old can send immediately again
    for (let i = 0; i < ASK_RATE_LIMIT_MAX; i += 1) {
      expect(checkAskRateLimit('ip:old', t0 + 61_000).allowed).toBe(true);
    }
    expect(checkAskRateLimit('ip:old', t0 + 61_000).allowed).toBe(false);

    // Supertest integration check: per-user separation, Retry-After header, and 429 before Gemini
    askRateLimiter.reset();
    const match = makeMatch();
    vi.spyOn(repo, 'getMatchById').mockResolvedValue(match);
    vi.spyOn(repo, 'getInningsForCycle').mockResolvedValue([]);
    vi.spyOn(repo, 'getBallsForCycle').mockResolvedValue(sampleBalls);

    const transportSpy = vi.fn(async () => 'R. Sharma leads with 11 runs off 3 balls.');
    setGeminiClientForTesting(
      createGeminiClient({
        getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
        transport: transportSpy,
        logger: () => {},
      })
    );

    const app = createApp();
    const user1 = signAuthToken({ id: 'ask-u1', email: 'u1@test.com', name: 'U1', role: 'fan' });
    const user2 = signAuthToken({ id: 'ask-u2', email: 'u2@test.com', name: 'U2', role: 'fan' });

    for (let i = 0; i < ASK_RATE_LIMIT_MAX; i += 1) {
      const res = await request(app)
        .post('/api/matches/demo/ask')
        .set('Authorization', `Bearer ${user1}`)
        .set('X-Forwarded-For', `10.0.0.${i}`) // Spoofed header cannot bypass per-user limit
        .send({ question: 'Who is the top scorer?' });
      expect(res.status).toBe(200);
      expect(typeof res.body.answer).toBe('string');
    }
    const callsBeforeBlock = transportSpy.mock.calls.length;
    expect(callsBeforeBlock).toBe(ASK_RATE_LIMIT_MAX);

    const blocked = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${user1}`)
      .send({ question: 'Who is the top scorer?' });
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(transportSpy.mock.calls.length).toBe(callsBeforeBlock);

    // Different authenticated user still has their own bucket
    const user2Res = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${user2}`)
      .send({ question: 'Who is the top scorer?' });
    expect(user2Res.status).toBe(200);

    // Ensure 503/errors don't leak internals on valid Ask
    const errClient = createGeminiClient({
      getConfig: () => ({ apiKey: 'test-key', model: 'gemini-2.0-flash' }),
      transport: async () => {
        throw new GoogleGenerativeAIFetchError('Down', 503, 'Service Unavailable');
      },
      logger: () => {},
    });
    setGeminiClientForTesting(errClient);
    const fallbackRes = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${user2}`)
      .send({ question: 'Who is the top scorer?' });
    expect(fallbackRes.status).toBe(200);
    expect(fallbackRes.body.answer).toContain('R. Sharma');
  });
});
