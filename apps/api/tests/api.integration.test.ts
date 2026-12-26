import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { getEnv } from '../src/config/env';
import { getSupabase } from '../src/config/supabase';
import { setGeminiClientForTesting } from '../src/services/aiService';
import { chatRateLimiter } from '../src/services/chatService';
import { bootstrapAdminIfConfigured } from '../src/services/authService';
import { createGeminiClient } from '../src/services/geminiClient';

const env = getEnv();
const hasSupabase = Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);

describe.skipIf(!hasSupabase)('API contract & Supabase integration', () => {
  const testRunId = Date.now();
  const fanEmail = `test-fan-${testRunId}@example.com`;
  const fanPassword = 'TestPassword123!';
  let fanToken = '';
  let fanUserId = '';
  let adminToken = '';

  const app = createApp();

  beforeAll(async () => {
    chatRateLimiter.reset();
    await bootstrapAdminIfConfigured();
    if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD });
      if (res.status === 200) {
        adminToken = res.body.token as string;
      }
    }
  });

  afterAll(async () => {
    if (!hasSupabase || !fanUserId) return;
    // Clean up test user (cascades predictions, prediction_results, chat_messages)
    await getSupabase().from('users').delete().eq('id', fanUserId);
  });

  it('GET /api/health returns exact { status: "ok" }', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('POST /api/auth/signup creates a fan account and ignores spoofed admin role', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: fanEmail,
      password: fanPassword,
      name: 'QA Fan',
      role: 'admin', // Must be ignored server-side
    });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeTypeOf('string');
    expect(res.body.user.email).toBe(fanEmail);
    expect(res.body.user.role).toBe('fan');
    fanToken = res.body.token;
    fanUserId = res.body.user.id;
  });

  it('POST /api/auth/login returns JWT and user profile', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: fanEmail,
      password: fanPassword,
    });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTypeOf('string');
    expect(res.body.user.id).toBe(fanUserId);
    expect(res.body.user.role).toBe('fan');
  });

  it('enforces admin-only authorization on POST /api/matches/demo/simulate', async () => {
    const unauth = await request(app).post('/api/matches/demo/simulate').send({ action: 'step' });
    expect(unauth.status).toBe(401);

    const asFan = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ action: 'step' });
    expect(asFan.status).toBe(403);

    if (adminToken) {
      // Missing simulator instance returns 503 (never 401/403) confirming auth passed
      const asAdmin = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'step' });
      expect([200, 503]).toContain(asAdmin.status);
    }
  });

  it('GET /api/matches and GET /api/matches/demo/balls?since=<seq> return expected contract', async () => {
    const matchesRes = await request(app).get('/api/matches');
    expect(matchesRes.status).toBe(200);
    expect(Array.isArray(matchesRes.body.matches)).toBe(true);
    const demo = matchesRes.body.matches.find((m: { match: { id: string; last_seq: number } }) => m.match.id === 'demo');
    expect(demo).toBeDefined();

    // Verify recent slice contract without pulling 30k+ multi-day demo rows on every test run
    const since = Math.max(0, (demo.match.last_seq as number) - 25);
    const ballsRes = await request(app).get(`/api/matches/demo/balls?since=${since}`);
    expect(ballsRes.status).toBe(200);
    expect(Array.isArray(ballsRes.body.balls)).toBe(true);
    const returned = ballsRes.body.balls as Array<{ seq: number }>;
    for (let i = 0; i < returned.length; i++) {
      expect(returned[i].seq).toBeGreaterThan(since);
      if (i > 0) expect(returned[i].seq).toBeGreaterThan(returned[i - 1].seq);
    }
  });

  it('handles prediction submission, duplicate rejection, and concurrent requests atomically', async () => {
    const matchRes = await request(app).get('/api/matches/demo');
    const innings = matchRes.body.match.current_innings as number;
    const rawOpen = (matchRes.body.nextOpenOver ?? 20) as number;
    // Pick one over ahead when possible so the live 2.5s simulator cannot lock the target mid-request
    const openOver = rawOpen < 20 ? rawOpen + 1 : rawOpen;

    // Fire 3 concurrent identical requests; exactly ONE must succeed (201), others must fail (409)
    const results = await Promise.all([
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ innings, over: openOver, bucket: '6-10' }),
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ innings, over: openOver, bucket: '0-5' }),
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ innings, over: openOver, bucket: '11+' }),
    ]);

    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409]);

    const lbRes = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(Array.isArray(lbRes.body.leaderboard)).toBe(true);
  });

  it('enforces chat auth, AI moderation (422), and 5 msgs / 10s rate limit (429)', async () => {
    chatRateLimiter.reset();

    // Isolate from live Gemini latency/quota so the 10s sliding-window rate-limit test is deterministic
    const moderationTransport = vi.fn(async () =>
      JSON.stringify({ allowed: true, category: 'safe', reason: 'Normal cricket discussion' })
    );
    setGeminiClientForTesting(
      createGeminiClient({
        getConfig: () => ({ apiKey: 'test-key', model: 'gemini-3.1-flash-lite' }),
        transport: moderationTransport,
        logger: () => {},
      })
    );

    try {
      const unauth = await request(app).post('/api/matches/demo/chat').send({ text: 'Hello!' });
      expect(unauth.status).toBe(401);
      expect(moderationTransport).not.toHaveBeenCalled();

      // 1st message: abusive -> deterministic hard-block 422 before calling Gemini
      const blocked = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: 'Go die you idiot' });
      expect(blocked.status).toBe(422);
      expect(moderationTransport).not.toHaveBeenCalled();

      // Reset limiter to test exact 5 allowed / 6th rate-limited before moderation provider call
      chatRateLimiter.reset();
      for (let i = 1; i <= 5; i++) {
        const ok = await request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${fanToken}`)
          .send({ text: `Great shot number ${i}!` });
        expect(ok.status).toBe(201);
      }
      expect(moderationTransport).toHaveBeenCalledTimes(5);

      const limited = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: 'One too many!' });
      expect(limited.status).toBe(429);
      // Rate-limit rejection must happen BEFORE any moderation provider call
      expect(moderationTransport).toHaveBeenCalledTimes(5);
    } finally {
      setGeminiClientForTesting(null);
    }
  });

  it('POST /api/matches/demo/ask returns grounded refusal for unsupported questions', async () => {
    const res = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who will win the World Cup in 2099?' });
    expect(res.status).toBe(200);
    expect(res.body.answer).toBe('The current match data cannot answer that question.');
  });

  it('returns HTTP 400 on malformed JSON bodies instead of 500', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": invalid}');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_JSON');
  });

  it('rejects late predictions for an already started over', async () => {
    const matchRes = await request(app).get('/api/matches/demo');
    const innings = matchRes.body.match.current_innings as number;
    const nextOpen = matchRes.body.nextOpenOver as number | null;
    if (nextOpen !== null && nextOpen > 1) {
      const late = await request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ innings, over: nextOpen - 1, bucket: '6-10' });
      expect(late.status).toBe(409);
      expect(late.body.code).toBe('PREDICTION_LOCKED');
    }
  });
});
