# Krikbuzz Live

Real-time cricket match centre featuring an always-live T20 demo match, monotonic ball-by-ball WebSocket streaming with missed-ball replay, over-run predictions with atomic locking and scoring, AI-moderated fan chat, async AI ball commentary, and grounded **Ask the Match** Q&A.

## Live Production URL
- **Web App:** [https://kricbuzzlive.vercel.app/](https://kricbuzzlive.vercel.app/)

## Tech Stack
- **Frontend (`apps/web`)**: React 19, Vite, TypeScript, Tailwind CSS, Lucide React
- **Backend (`apps/api`)**: Node.js, Express, TypeScript, Zod, `ws`
- **Shared (`packages/shared`)**: Shared types, Zod schemas, scoreboard & prediction logic
- **Database (`supabase/migrations`)**: Supabase PostgreSQL (RLS + transactional RPCs)
- **AI**: Google Gemini API (server-side only)
- **Deployment**: Vercel (frontend), Render (backend + WebSocket), Supabase (PostgreSQL)

## Project Structure
```
krikbuzz-live/
├── apps/
│   ├── api/                 # Express REST API, WS hub, simulator, AI services, tests
│   └── web/                 # React + Vite mobile-first match centre
├── packages/
│   └── shared/              # Shared types, schemas, scoreboard & prediction calculators
├── supabase/
│   └── migrations/          # SQL schema, constraints, RPCs, RLS, demo match seed
├── docs/
│   └── architecture.md      # Technical architecture & 100k scaling notes
├── render.yaml              # Render Blueprint for backend + WebSocket server
├── PROJECT_PROGRESS.md      # Three-subtask delivery checklist
└── README.md
```

## API Contract
- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` → `{ token, user }` (always assigns `fan` role)
- `POST /api/auth/login` → `{ token, user }`
- `GET /api/matches` → list of matches with live scoreboards
- `GET /api/matches/:id` → detailed scoreboard for a match
- `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }` in ascending `seq` order
- `POST /api/matches/:id/predictions` → auth required; `{ innings, over, bucket: "0-5" | "6-10" | "11+" }`
- `GET /api/matches/:id/leaderboard` → ranked predictors
- `GET /api/matches/:id/chat` → recent approved messages
- `POST /api/matches/:id/chat` → auth required; 5 msgs / 10s rate limit; AI moderation (`422` when blocked)
- `POST /api/matches/:id/ask` → `{ answer }` strictly grounded in PostgreSQL match facts
- `POST /api/matches/:id/simulate` → admin-only (`start` | `stop` | `step` | `reset`)
- `WebSocket /ws?matchId=demo&since=<seq>` → emits `{ type: "ball", seq, data }` in monotonic order

## Local Setup

### 1. Prerequisites
- Node.js >= 20
- Supabase project with both migrations applied:
  1. `supabase/migrations/20261224000001_initial_schema.sql`
  2. `supabase/migrations/20261224000002_service_role_grants.sql`

### 2. Install dependencies
```bash
npm install
```

### 3. Configure environment variables
Copy `.env.example` files and fill in your credentials:
- `apps/api/.env` (from `apps/api/.env.example`)
- `apps/web/.env` (from `apps/web/.env.example`)

Never commit `.env` files or expose `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, or `GEMINI_API_KEY` to the frontend.

### 4. Run locally
```bash
npm run build:shared
npm run dev:api   # http://localhost:4000 (ws://localhost:4000/ws)
npm run dev:web   # http://localhost:5173
```

### 5. Run tests & production builds
```bash
npm test
npm run build
```

## Environment Variables

### Backend (`apps/api`)
| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | Server port (default `4000`) |
| `CORS_ORIGIN` | Yes | Comma-separated allowed frontend origins |
| `SUPABASE_URL` | Yes | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service role key (server-side only) |
| `JWT_SECRET` | Yes | Long random secret for signing JWTs |
| `JWT_EXPIRES_IN` | No | JWT expiry (default `7d`) |
| `ADMIN_EMAIL` | No | Server-side admin account email to bootstrap |
| `ADMIN_PASSWORD` | No | Server-side admin account password to bootstrap |
| `GEMINI_API_KEY` | No | Gemini API key (server-side only; safe fallback if omitted) |
| `GEMINI_MODEL` | No | Gemini model name (default `gemini-3.5-flash-lite`) |
| `GEMINI_COMMENTARY_MODE` | No | Commentary generation mode: `selective` \| `all` \| `off` (default `selective`) |
| `GEMINI_COMMENTARY_MIN_INTERVAL_MS` | No | Minimum ms between non-wicket Gemini commentary calls per match (default `12000`; wickets use a `4000` ms floor) |
| `REDIS_URL` | No | Optional Redis connection URL enabling multi-instance WebSocket pub/sub fan-out (G1) |
| `VAPID_PUBLIC_KEY` | No | Optional VAPID public key for persistent Web Push wicket notifications (auto-generated if omitted) |
| `VAPID_PRIVATE_KEY` | No | Optional VAPID private key for persistent Web Push wicket notifications (auto-generated if omitted) |
| `VAPID_SUBJECT` | No | VAPID contact URI (default `mailto:admin@krikbuzz.live`) |
| `SIMULATOR_ENABLED` | No | Start demo simulator on boot (default `true`) |
| `SIMULATOR_INTERVAL_MS` | No | Milliseconds between deliveries (default `2500`, max `3000`) |

### Frontend (`apps/web`)
| Variable | Required | Description |
| --- | --- | --- |
| `VITE_API_URL` | Yes (prod) | Public backend HTTPS URL |
| `VITE_WS_URL` | No | Optional explicit WSS URL (derived from `VITE_API_URL` if unset) |

## Optional & Bonus Features Implemented
- **G1 — Multi-instance WebSocket hub**: Set `REDIS_URL` to enable `ioredis` pub/sub fan-out across backend replicas (`apps/api/src/ws/pubsub.ts`). Runs cleanly in single-instance mode when omitted.
- **G2 — AI innings summary**: Automatically generates 3 grounded highlights when each innings finishes, persisted to PostgreSQL and pushed over WebSocket with `AI` / `Fallback` provider labeling.
- **Bonus — Offline PWA scorecard**: Web app manifest (`manifest.json`), service worker (`sw.js`), and cached latest scorecard snapshot in `localStorage` with an offline banner when disconnected.
- **Bonus — Wicket push notifications**: Opt-in bell toggle supporting both foreground browser `Notification` API and true background **Web Push** (`web-push` + VAPID keys + `sw.js` `push`/`notificationclick` handlers + `/api/matches/:id/push/{public-key,subscribe,unsubscribe}` with auto-pruning of expired `404`/`410` subscriptions).
- **Bonus — Voice "Ask the Match"**: Microphone button using the Web Speech API (`SpeechRecognition`) with graceful unsupported-browser fallback.

## Walkthrough Q&A Summary
1. **How does a reconnecting fan catch up without missing a ball?**
   The client reconnects to `/ws?matchId=<id>&since=<lastSeq>`. The hub attaches it in `syncing` mode *before* querying PostgreSQL, buffers live balls in `pendingBalls`, streams missed rows (`seq > since`) in ascending order, flushes buffered newer balls without duplicates (`ball.seq > client.lastSentSeq`), then flips to `live` mode.
2. **How do you stop the AI from inventing stats?**
   `Ask the Match` derives authoritative facts from PostgreSQL first; Gemini only rephrases JSON facts, and `validateAnswerGrounding()` rejects any number, player, team, dismissal, or match-result claim not present in those facts (falling back to deterministic text or refusing out-of-scope questions). Commentary passes only single-delivery JSON plus contradiction validation.
3. **What breaks first at 100,000 fans?**
   Single-process in-memory WS rooms, OS file-descriptor/RAM limits, per-process rate-limit/throttle/push maps, unbounded historical `balls` reads, shared Postgres read/write pressure, and Gemini free-tier RPM/RPD quotas. Scaling path: stateless WS gateway fleet behind L4/L7 LB with Redis pub/sub (`REDIS_URL` adapter built in), Redis-backed rate limits, Postgres advisory-lock leader election for the simulator, read replicas/CDN caching, and higher-quota LLM endpoints.

## Deployment
- **Database**: Apply `supabase/migrations/20261224000001_initial_schema.sql` and `supabase/migrations/20261224000002_service_role_grants.sql` to Supabase PostgreSQL.
- **Backend (Render)**: Deploy using the root `render.yaml` Blueprint (builds `apps/api/Dockerfile`, exposes `/api/health` and `/ws`). Configure secret env vars in Render Dashboard.
- **Frontend (Vercel)**: Deploy `apps/web` with `VITE_API_URL` and `VITE_WS_URL` pointing to the Render service.

## Known Limitations
- Chat and Ask rate limiting are stored in memory per backend instance; multi-instance horizontal scaling requires a shared store (e.g., Redis) in addition to `REDIS_URL` pub/sub.
- In default `GEMINI_COMMENTARY_MODE=selective`, Gemini commentary runs on wickets, sixes, fours, and no-balls with a `12s` per-match cooldown (`4s` wicket minimum) and an active-viewer gate (`wsHub.getClientCount > 0`) to preserve free-tier quota; routine balls use varied deterministic templates (`fallback`). Set `GEMINI_COMMENTARY_MODE=all` and `GEMINI_COMMENTARY_MIN_INTERVAL_MS=0` for every-ball LLM commentary on higher-quota keys.
- When `GEMINI_API_KEY` is omitted or quota-exhausted (`429`), the centralized circuit breaker opens cleanly and switches commentary to deterministic templates, moderation to deterministic abuse heuristics, and Ask the Match to deterministic DB-grounded answers.
- `GET /api/matches/:id/balls?since=0` and `/ws?since=0` scope to the current `cycle_number` so long-running looping demo matches return quickly instead of scanning tens of thousands of historical rows; `since > 0` replays missed balls strictly in ascending `seq` order.
- Render's free tier may sleep after inactivity; ping `/api/health` or use an always-on instance for uninterrupted 24/7 demo simulation.
