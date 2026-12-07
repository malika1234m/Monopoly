# Boulevard — Global Multiplayer Property Trading Platform

**Boulevard** is a complete, original, browser-based global multiplayer property-trading board game inspired by classic real-estate board-game economics. Designed as a commercial-grade online gaming platform, anyone worldwide (from Sri Lanka to Europe, Asia, and the Americas) can press **Play Online** and jump straight into real-time server-authoritative matches without private-room barriers.

> **Legal / IP Notice**: Boulevard is an original brand with original property names, board presentation, vector artwork, geometric tokens, and Fortune / Civic Fund cards. It is not affiliated with, endorsed by, or licensed by Hasbro.

---

## Key Features

### Complete Classic Rules Engine (`packages/engine`)
- **40-Space Original World-District Board**: 22 streets across 8 color groups, 4 Transit Hubs, 2 Utilities, 3 Fortune spaces, 3 Civic Fund spaces, Wealth Assessment & Luxury Levy taxes, Grand Start, Detention / Visiting, City Commons, and Go to Detention.
- **2–8 Players**: Unique custom SVG tokens (`compass`, `crown`, `anchor`, `falcon`, `zeppelin`, `keystone`, `diamond`, `locomotive`), `$1,500` starting cash, bank supply limits (**32 houses**, **12 hotels**), configurable `CLASSIC_RULESET` and `QUICK_RULESET`.
- **Full Rules Enforcement**:
  - Server-side CSPRNG dice (`crypto.randomInt`), doubles extra roll, 3 consecutive doubles to Detention, passing/landing on Grand Start (`$200`).
  - Property purchase with cash validation; declining automatically triggers a **real-time synchronized open auction** with countdown extension on late bids.
  - Exhaustive rent math: base rent, monopoly 2x rent (including unmortgaged siblings when another in the group is mortgaged), 1–4 houses, hotel, Transit Hubs (`$25/$50/$100/$200` + 2x Fortune), Utilities (`4x/10x` dice + 10x Fortune), `$0` on mortgaged deeds.
  - Strict even building & even selling, bank house/hotel shortage handling (including hotel-to-house breakdown under house scarcity), 50% building refunds, mortgages & `+10%` unmortgage interest, and 10% mortgaged deed transfer fee.
  - Atomic multi-asset **Trade Studio** (cash + deeds + Release Passes; forbids trading properties in groups with buildings).
  - Full **Detention** rules (roll doubles, `$50` bail, Release Pass returned to deck, mandatory 3rd-turn release; permitted property/trade/rent activity while detained).
  - **16 Fortune + 16 Civic Fund** original event cards.
  - **Debt Resolution & Bankruptcy**: liquidation window before bankruptcy, creditor transfer vs. Bank bankruptcy triggering sequential auctions of unmortgaged deeds, winner detection & full net-worth rankings.

### Global Public Matchmaking & Real-Time Multiplayer (`server`)
- **Play Online**: Region-aware (`ap-south`, `ap-east`, `eu-west`, `us-east`, `us-west`, `sa-east`) global matchmaking with progressive expansion (`Regional -> Adjacent -> Worldwide`) and ELO skill windowing.
- **Play With Friends (Public Party Queue)**: Friends create/join a party together and enter the **public global queue** as a unit to match with players worldwide.
- **Quick Match**: Brisk 2–4 player public queue with faster turn and auction timers.
- **Play Against AI**: 1–7 strategic AI opponents across Easy, Medium, and Hard difficulty.
- **Reconnection & Resilience**: Persistent match state, live connection indicators, 60-second reconnect grace period, seamless AI takeover after timeout, and instant human seat recovery on browser refresh or reconnect.
- **Security & Fair Play**: Authoritative server engine, JWT + bcrypt auth + instant guest sessions, WebSocket JWT auth, Zod validation, per-match serialized action queue, idempotency replay guard (`actionId`), HTTP + WebSocket rate limiting, chat moderation filter, and user block/report workflows.
- **Profiles, Progression & Real Leaderboards**: Weekly, Monthly, and All-Time global leaderboards backed strictly by persisted match records (zero fake counts or simulated humans), XP/Levels, Achievements, and unlockable non-pay-to-win cosmetic board themes.

---

## Architecture Overview

See [docs/RESEARCH_AND_DESIGN.md](docs/RESEARCH_AND_DESIGN.md) for the full Phase 1 research report, competitor analysis, IP notes, and architecture diagram.

```
boulevard/
├── packages/engine/   # Pure deterministic TypeScript rules & AI engine (Vitest)
├── server/            # Fastify + Socket.IO authoritative backend, PostgreSQL/SQLite, Redis
├── client/            # React 18 + TypeScript + Vite + Tailwind + Framer Motion SPA
├── e2e/               # Playwright end-to-end tests (desktop, tablet, mobile, 2-player)
├── docker-compose.yml # PostgreSQL 16 + Redis 7 + Server + Nginx Client
└── .env.example       # Complete environment variable reference
```

---

## Local Installation & Running

### Prerequisites
- **Node.js 20+** and **npm 10+**
- Optional for full production stack locally: **Docker** & **Docker Compose** (or local PostgreSQL 16 + Redis 7).
  - Without PostgreSQL/Redis configured, the backend automatically runs with an embedded SQLite file (`server/data/boulevard.db`) and in-memory presence adapter so local development works immediately with zero extra services!

### 1. Install Dependencies & Build
```bash
cd boulevard
npm install
npm run build
```

### 2. Configure Environment Variables
```bash
cp .env.example .env
```
Key variables:
- `PORT` (default `4000`)
- `JWT_SECRET` (set a 32+ char random secret in production)
- `DATABASE_URL` (`postgresql://...` for PostgreSQL, or omit for local SQLite `sqlite://./data/boulevard.db`)
- `REDIS_URL` (`redis://...` for multi-instance Socket.IO pub/sub; omit for single-node dev)
- `CORS_ORIGINS` (comma-separated allowed browser origins)

### 3. Start Backend & Frontend Locally

Terminal 1 (Authoritative Backend on `http://localhost:4000`):
```bash
npm run dev:server
```

Terminal 2 (Frontend SPA on `http://localhost:5174`, proxying `/api` & `/socket.io` to `:4000`):
```bash
npm run dev:client
```

Open **http://localhost:5174** in two browser windows (or incognito + regular window) to experience live two-player global matchmaking!

---

## Running the Automated Test Suites

```bash
# 1. Deterministic game rules engine unit tests (23 tests)
npm run test:engine

# 2. Authoritative multiplayer server, matchmaking, reconnect & moderation integration tests
npm run test:server

# 3. Full TypeScript type-check & production bundle build
npm run typecheck && npm run build

# 4. Playwright end-to-end browser tests (desktop, mobile, tablet, live 2-player sync & refresh reconnect)
# First time only: install Playwright Chromium
npx playwright install chromium
npm run test:e2e
```

---

## Production Deployment Guide

### Option A: Docker Compose (Single Host / VPS)
```bash
cp .env.example .env
# Edit .env and set a strong JWT_SECRET, POSTGRES_PASSWORD, and CORS_ORIGINS
docker compose up -d --build
```
- **Frontend (Nginx + static assets + API/WS proxy)**: `http://localhost:3001`
- **Backend Health Endpoint**: `http://localhost:4000/health`
- **PostgreSQL 16**: automatically executes `server/migrations/001_initial_schema.sql`
- **Redis 7**: automatically powers Socket.IO horizontal pub/sub adapter

### Option B: Cloud Multi-Instance Global Deployment
1. **Static Frontend (`client/dist`)**: Deploy behind Cloudflare Pages, Vercel, or S3 + CloudFront CDN. Hashed assets under `/assets/` are served with `Cache-Control: public, immutable, max-age=31536000`.
2. **Backend Instances (`server/Dockerfile`)**: Deploy 2+ Node.js containers on Fly.io, Railway, Render, AWS ECS, or Kubernetes with sticky sessions enabled for Socket.IO and `REDIS_URL` pointing to managed Redis (Upstash / ElastiCache / Redis Cloud).
3. **Database**: Provision managed PostgreSQL 16 (Neon, Supabase, RDS, or Cloud SQL) with automated daily snapshots and run `npm --workspace=server run migrate`.
4. **TLS & Domain**: Terminate HTTPS/WSS at your load balancer or Cloudflare proxy, and set `CORS_ORIGINS=https://your-domain.com` and `VITE_API_URL=https://api.your-domain.com`.

### Monitoring & Operations
- **Liveness / Telemetry Probe**: `GET /health` returns JSON with `status`, `onlinePlayers`, `queuedPlayers`, `activeMatches`, and `uptimeSec`.
- **Graceful Shutdown**: The server handles `SIGINT` and `SIGTERM`, draining Socket.IO connections and flushing DB state cleanly so active matches recover automatically via `restoreActiveMatches()` on restart.
- **Database Backups**: Schedule daily `pg_dump` backups (or managed provider point-in-time recovery) on your PostgreSQL instance.
- **Load Testing**: Before announcing global high-concurrency launches, run multi-node WebSocket load tests (e.g., Artillery or k6 with Socket.IO) against your target Redis + PostgreSQL topology to size horizontal replicas.

---

## Contributing & Security

- Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidelines and pull request checks.
- To report a security vulnerability responsibly, see [SECURITY.md](SECURITY.md).

## License

This project is licensed under the [MIT License](LICENSE).
