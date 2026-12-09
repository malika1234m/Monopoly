# Contributing to Monopoly

Thank you for considering contributing to **Monopoly**! Below is everything you need to get started locally and submit clean pull requests.

## Prerequisites

- **Node.js 20+** and **npm 10+**
- **Go 1.27.4**
- **PostgreSQL 16** and **Redis 7**, available via Docker Compose

## Local Setup

```bash
npm ci
npm run build
cp .env.example .env
docker compose up -d postgres redis
```

Follow the [local setup guide](README.md#run-it-locally) to set `JWT_SECRET`, `DATABASE_URL`, and `REDIS_URL`. Start the Go API and Vite frontend in separate terminals.

```bash
npm run dev:server
npm run dev:client
```

## Monorepo Layout

| Workspace | Purpose |
| --- | --- |
| `packages/engine` | Pure deterministic TypeScript rules engine, board/card definitions, and AI (`Vitest`) |
| `backend` | Go API, authoritative rules, matchmaking, Socket.IO transport, PostgreSQL, and Redis |
| `client` | React 18 + Vite + Tailwind CSS + Framer Motion web application |
| `e2e` | End-to-end Playwright browser tests across desktop, tablet, mobile, and 2-player live flows |

`@monopoly/engine` builds to `packages/engine/dist`. After modifying it, run `npm --workspace=packages/engine run build` before running the client typecheck or browser tests.

## Verification Before Opening a Pull Request

Please make sure all relevant checks pass before opening your PR:

```bash
npm run build
npm run typecheck
npm run test
```

If your changes touch UI, navigation, or multiplayer client/server flows, also run the Playwright suite:

```bash
npx playwright install chromium   # first time only
npm run test:e2e
```

## Guidelines

- Enforce gameplay rules in `backend/internal/game`. The Go backend owns dice rolls, balances, turn ownership, and state mutations. The client package supplies board data and previews for UI controls.
- **Original IP only**: Keep all property names, card text, artwork, and UI branding original to Monopoly.
- **Focused PRs**: Keep pull requests scoped to a single feature or bug fix, and include unit or integration tests for rule changes or server endpoints.
- **No secrets**: Never commit `.env` files, private keys, or local `.db` files.
