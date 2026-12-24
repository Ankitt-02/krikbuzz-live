# Krikbuzz Live

Real-time cricket match centre featuring an always-live T20 demo match, monotonic ball-by-ball WebSocket streaming with missed-ball replay, over-run predictions with atomic locking and scoring, AI-moderated fan chat, async AI ball commentary, and grounded **Ask the Match** Q&A.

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
- Supabase project with `supabase/migrations/20261224000001_initial_schema.sql` applied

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
| `GEMINI_MODEL` | No | Gemini model name (default `gemini-2.0-flash`) |
| `SIMULATOR_ENABLED` | No | Start demo simulator on boot (default `true`) |
| `SIMULATOR_INTERVAL_MS` | No | Milliseconds between deliveries (default `2500`, max `3000`) |

### Frontend (`apps/web`)
| Variable | Required | Description |
| --- | --- | --- |
| `VITE_API_URL` | Yes (prod) | Public backend HTTPS URL |
| `VITE_WS_URL` | No | Optional explicit WSS URL (derived from `VITE_API_URL` if unset) |

## Deployment
- **Database**: Apply `supabase/migrations/20261224000001_initial_schema.sql` to Supabase PostgreSQL.
- **Backend (Render)**: Deploy using the root `render.yaml` Blueprint (builds `apps/api/Dockerfile`, exposes `/api/health` and `/ws`). Configure secret env vars in Render Dashboard.
- **Frontend (Vercel)**: Deploy `apps/web` with `VITE_API_URL` and `VITE_WS_URL` pointing to the Render service.

## Known Limitations
- Chat rate limiting is stored in memory per backend instance; multi-instance horizontal scaling requires a shared store (e.g., Redis).
- When `GEMINI_API_KEY` is omitted, commentary uses varied deterministic cricket templates, moderation enforces strict abuse/slur heuristics, and Ask the Match uses deterministic DB-grounded answers.
- Render's free tier may sleep after inactivity; ping `/api/health` or use a paid always-on instance for uninterrupted 24/7 demo simulation.
