import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { getEnv } from '../src/config/env';
import { getSupabase } from '../src/config/supabase';
import { chatRateLimiter } from '../src/services/chatService';
import { bootstrapAdminIfConfigured } from '../src/services/authService';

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

  it('GET /api/matches and GET /api/matches/demo/balls?since=0 return expected contract', async () => {
    const matchesRes = await request(app).get('/api/matches');
    expect(matchesRes.status).toBe(200);
    expect(Array.isArray(matchesRes.body.matches)).toBe(true);
    expect(matchesRes.body.matches.some((m: { match: { id: string } }) => m.match.id === 'demo')).toBe(true);

    const ballsRes = await request(app).get('/api/matches/demo/balls?since=0');
    expect(ballsRes.status).toBe(200);
    expect(Array.isArray(ballsRes.body.balls)).toBe(true);
  });

  it('handles prediction submission, duplicate rejection, and concurrent requests atomically', async () => {
    const matchRes = await request(app).get('/api/matches/demo');
    const innings = matchRes.body.match.current_innings as number;
    const openOver = (matchRes.body.nextOpenOver ?? 20) as number;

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

    const unauth = await request(app).post('/api/matches/demo/chat').send({ text: 'Hello!' });
    expect(unauth.status).toBe(401);

    // 1st message: abusive -> 422
    const blocked = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Go die you idiot' });
    expect(blocked.status).toBe(422);

    // Reset limiter to test exact 5 allowed / 6th rate-limited
    chatRateLimiter.reset();
    for (let i = 1; i <= 5; i++) {
      const ok = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `Great shot number ${i}!` });
      expect(ok.status).toBe(201);
    }

    const limited = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'One too many!' });
    expect(limited.status).toBe(429);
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
