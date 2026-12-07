# Contributing to Boulevard

Thank you for considering contributing to **Boulevard**! Below is everything you need to get started locally and submit clean pull requests.

## Prerequisites

- **Node.js 20+** and **npm 10+**
- Optional: **Docker** & **Docker Compose** (only needed if testing PostgreSQL 16 + Redis 7 + Nginx production containers; local development works out of the box with embedded SQLite and in-memory presence)

## Local Setup

```bash
npm install
npm run build
cp .env.example .env
```

Start the authoritative backend (`http://localhost:4000`) and Vite frontend (`http://localhost:5174`) in separate terminals:

```bash
npm run dev:server
npm run dev:client
```

## Monorepo Layout

| Workspace | Purpose |
| --- | --- |
| `packages/engine` | Pure deterministic TypeScript rules engine, board/card definitions, and AI (`Vitest`) |
| `server` | Fastify + Socket.IO authoritative multiplayer server, matchmaking, PostgreSQL/SQLite & Redis adapters (`Vitest`) |
| `client` | React 18 + Vite + Tailwind CSS + Framer Motion web application |
| `e2e` | End-to-end Playwright browser tests across desktop, tablet, mobile, and 2-player live flows |

> **Important**: `@boulevard/engine` builds to `packages/engine/dist`. After modifying engine code, run `npm --workspace=packages/engine run build` (or `npm run build`) before running server/client typechecks or integration tests.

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

- **Server-authoritative invariant**: Never trust client-supplied dice rolls, balances, turn ownership, or state mutations; validate all gameplay rules in `packages/engine` and enforce them in `server`.
- **Original IP only**: Keep all property names, card text, artwork, and UI branding original to Boulevard.
- **Focused PRs**: Keep pull requests scoped to a single feature or bug fix, and include unit or integration tests for rule changes or server endpoints.
- **No secrets**: Never commit `.env` files, private keys, or local `.db` files.
