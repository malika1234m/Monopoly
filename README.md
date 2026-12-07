# Monopoly

**Roll the dice. Build your portfolio. Make every deal count.**

Monopoly is a browser-based property-trading game for **2–8 players**. Join the public queue for a live match, queue with friends, or learn the board against AI opponents.

![Monopoly gameplay showing the country-themed properties, 3D dice, and player balances](docs/images/monopoly-board.webp)

*An in-game view of a local match against AI opponents.*

## Take your seat

| Mode | How it plays |
| --- | --- |
| **Play Online** | Enter the public queue for a classic match. |
| **Quick Match** | Play with 2–4 players and shorter timers. |
| **Play With Friends** | Form a party and join the public queue together. |
| **Play Against AI** | Choose opponents and a difficulty level to practice at your own pace. |

Flags and country-inspired colors help you spot the eight property groups. Open a property’s deed to see its group, ownership, and rent.

Buy properties, bid in live auctions, and assemble color groups to build houses and hotels. Trade deeds, mortgage properties when cash runs short, and work through Detention, Fortune, and Civic Fund events. Tap or click the 3D dice on your turn, or focus them and press Enter or Space. The server determines the result and shares it with everyone at the table.

## Run it locally

Use **Node.js 20+** and **npm 10+**.

```bash
git clone https://github.com/malika1234m/Monopoly.git
cd Monopoly
npm ci
npm run build
```

Run the two services in separate terminals.

```bash
npm run dev:server
```

```bash
npm run dev:client
```

Open [localhost:5174](http://localhost:5174), select **Play Now**, then choose a mode in the lobby. For a local online match, open the app in two independent browser profiles and select **Quick Match** in both. Local development uses an embedded SQLite database and in-memory presence by default.

## How the project fits together

| Directory | Responsibility |
| --- | --- |
| [`client/`](client/) | React and Vite app with the board, lobby, auctions, trades, and player profiles. |
| [`server/`](server/) | Fastify API and Socket.IO server for authentication, matchmaking, persistence, and authoritative matches. |
| [`packages/engine/`](packages/engine/) | TypeScript rules, original board and card data, and AI decisions. |
| [`e2e/`](e2e/) | Playwright coverage for gameplay, live synchronization, reconnect, and responsive layouts. |

## Test and build

```bash
npm run build
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
```

## Self-host

The [Compose configuration](docker-compose.yml) starts the Nginx frontend, API, PostgreSQL, and Redis on one host. Copy [`.env.example`](.env.example) to `.env` and set `JWT_SECRET`, `POSTGRES_PASSWORD`, and `CORS_ORIGINS` for your installation. Compose builds the database URL from the PostgreSQL settings.

```bash
docker compose up -d --build
```

The frontend is available at [localhost:3001](http://localhost:3001) and the API health check at [localhost:4000/health](http://localhost:4000/health).

Run a single API instance. The matchmaking queue and live match ownership are held in that process, while Redis provides presence and Socket.IO event delivery.

See the [contributing guide](CONTRIBUTING.md), [security policy](SECURITY.md), and [MIT license](LICENSE).

This independent project uses its own board, property names, tokens, and card text. Hasbro has no affiliation with the project.
