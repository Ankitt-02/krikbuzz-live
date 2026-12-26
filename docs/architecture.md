# Krikbuzz Live — Architecture Overview

## Stack
- **Frontend (`apps/web`)**: React 19 + Vite + TypeScript + Tailwind CSS + Lucide React (deployed on Vercel)
- **Backend (`apps/api`)**: Node.js + Express + TypeScript + Zod + `ws` (deployed on Render)
- **Shared (`packages/shared`)**: Shared TypeScript types, Zod schemas, scoreboard calculations, and prediction helpers
- **Database (`supabase/migrations`)**: Supabase PostgreSQL with Row Level Security and atomic PL/pgSQL RPCs
- **AI**: Google Gemini API (`@google/generative-ai`), strictly server-side

## Realtime Replay-to-Live Synchronization
When a client connects to `/ws?matchId=<id>&since=<lastSeq>`:
1. Server validates `matchId` and `since`, optionally verifies JWT `token`, and immediately attaches the client to the match room in `syncing` mode with an in-memory `pendingBalls` map.
2. Any delivery committed while the DB replay query is running is buffered in `pendingBalls` instead of being sent out of order.
3. Server queries PostgreSQL for all balls with `seq > since` in ascending order and sends them, updating `client.lastSentSeq`.
4. Server drains `pendingBalls` in ascending order, skipping any `seq <= client.lastSentSeq`, then transitions the client to `live` mode.
5. In `live` mode, broadcasts only send when `ball.seq > client.lastSentSeq`.

This prevents both missed deliveries and duplicates during reconnection.

## Prediction Locking & Atomic Scoring
- `submit_prediction(...)` executes inside a PostgreSQL transaction with `SELECT ... FROM matches WHERE id = p_match_id FOR UPDATE`.
- It computes whether the target over has started by checking persisted rows in `balls`.
- Combined with `UNIQUE (match_id, cycle_number, user_id, innings, over_number)`, duplicate submissions and late submissions are impossible even under concurrent requests.
- `commit_ball(...)` atomically increments `last_seq`, inserts the delivery, updates `innings`, and when the 6th legal delivery completes an over (or the innings ends), scores all pending predictions for that over into `prediction_results` (10 exact, 3 adjacent, 0 non-adjacent).

## Non-Blocking Selective AI Commentary
Delivery execution sequence:
1. Commit ball atomically to PostgreSQL (`commit_ball` RPC).
2. Broadcast `{ type: "ball", seq, data }` immediately over WebSockets (and publish over Redis pub/sub when `REDIS_URL` is configured).
3. Trigger `generateBallCommentary(ball, { hasActiveViewers })` asynchronously with a 6s `AbortController` timeout and only structured delivery fields.
4. By default (`GEMINI_COMMENTARY_MODE=selective`), only wickets, sixes, fours, and no-balls invoke Gemini with a `12s` per-match cooldown (`4s` wicket bypass floor) and an active-viewer gate (`wsHub.getClientCount > 0`); cooldown slots are reserved synchronously before async calls. Routine or throttled deliveries persist varied deterministic templates (`provider: 'fallback'`) immediately without touching the Gemini circuit breaker.
5. Persist commentary and broadcast `{ type: "commentary", seq, data }` separately.

Gemini outages, quota exhaustion (`429`), or latency never block the live match feed.

## Multi-Instance WebSocket Scaling (G1)
`apps/api/src/ws/pubsub.ts` abstracts pub/sub behind `MatchPubSubAdapter`:
- When `REDIS_URL` is set, `createRedisPubSubAdapter()` uses `ioredis` pub/sub connections so balls and events committed on one backend instance fan out to clients connected to every peer instance. Each envelope carries `originId` to avoid self-duplication, and local delivery still enforces `ball.seq > client.lastSentSeq`.
- When `REDIS_URL` is unset, `MatchWebSocketHub` runs cleanly in single-instance mode.
- Replay requests with `since=0` scope to the active `cycle_number` so long-running looping demo matches never stall scanning older cycles; `since > 0` replays strictly in ascending `seq` order.

## Grounded Ask the Match
1. Identify supported query intent (top scorer, batter stats, bowler stats, CRR/RRR, wickets, last over, previous ball, current score, match result).
2. Compute verified facts directly from PostgreSQL match state.
3. Rate-limit requests (`15/60s` per user/IP) before calling Gemini.
4. Use deterministic answers for exact arithmetic questions; when Gemini phrases a response, validate every numeric token, entity, team, dismissal, and match-result claim against the verified facts JSON (`validateAnswerGrounding`).
5. If an LLM response fails validation or the question is out of scope, return the deterministic answer or explicitly refuse with `"The current match data cannot answer that question."`

## Scaling to 100,000 Concurrent Fans
To scale beyond a single Node.js instance:
1. **Horizontal WS Gateway Fleet**: Run stateless WebSocket edge nodes behind an L4/L7 load balancer with sticky routing or connection pooling.
2. **Pub/Sub Fan-out**: Introduce Redis Pub/Sub (or NATS/Kafka) between the single-leader simulator writer and all WS gateway nodes so balls are committed once and fanned out across nodes.
3. **Leader Election for Simulator**: Use a Postgres advisory lock or lease table so exactly one worker emits deliveries for `demo`.
4. **CDN/Read Replicas**: Serve `GET /api/matches/:id` and `GET /api/matches/:id/balls?since=` via short-TTL HTTP caching and Supabase read replicas, using cursor pagination or compact snapshots for very old `since` values.
5. **Distributed Rate Limiting**: Move the chat sliding-window limiter from in-memory to Redis Lua scripts so the 5-msg/10s cap holds globally across API replicas.
6. **Batching & Backpressure**: Coalesce JSON serialization once per tick per match room, enforce `ws.bufferedAmount` limits for slow clients, and tune OS `ulimit -n` and Node memory limits.
