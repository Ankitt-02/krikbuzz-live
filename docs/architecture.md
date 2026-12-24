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

## Non-Blocking AI Commentary
Delivery execution sequence:
1. Commit ball atomically to PostgreSQL (`commit_ball` RPC).
2. Broadcast `{ type: "ball", seq, data }` immediately over WebSockets.
3. Trigger `generateBallCommentary(ball)` asynchronously with a 6s timeout and only structured delivery fields.
4. Persist commentary and broadcast `{ type: "commentary", seq, data }` separately.

Gemini outages or latency never block the live match feed.

## Grounded Ask the Match
1. Identify supported query intent (top scorer, batter stats, bowler stats, CRR/RRR, wickets, last over, previous ball, current score).
2. Compute verified facts directly from PostgreSQL match state.
3. Use deterministic answers for exact arithmetic questions; when Gemini phrases a response, validate every numeric token against the verified facts JSON (`areNumbersGrounded`).
4. If an LLM response introduces an unsupported number or the question is out of scope, return the deterministic answer or explicitly refuse with `"The current match data cannot answer that question."`

## Scaling to 100,000 Concurrent Fans
To scale beyond a single Node.js instance:
1. **Horizontal WS Gateway Fleet**: Run stateless WebSocket edge nodes behind an L4/L7 load balancer with sticky routing or connection pooling.
2. **Pub/Sub Fan-out**: Introduce Redis Pub/Sub (or NATS/Kafka) between the single-leader simulator writer and all WS gateway nodes so balls are committed once and fanned out across nodes.
3. **Leader Election for Simulator**: Use a Postgres advisory lock or lease table so exactly one worker emits deliveries for `demo`.
4. **CDN/Read Replicas**: Serve `GET /api/matches/:id` and `GET /api/matches/:id/balls?since=` via short-TTL HTTP caching and Supabase read replicas, using cursor pagination or compact snapshots for very old `since` values.
5. **Distributed Rate Limiting**: Move the chat sliding-window limiter from in-memory to Redis Lua scripts so the 5-msg/10s cap holds globally across API replicas.
6. **Batching & Backpressure**: Coalesce JSON serialization once per tick per match room, enforce `ws.bufferedAmount` limits for slow clients, and tune OS `ulimit -n` and Node memory limits.
