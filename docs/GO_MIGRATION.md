# Go backend migration

## Existing system and repository

The GitHub repository search found one matching project, [malika1234m/Monopoly](https://github.com/malika1234m/Monopoly). The default branch is `master`. The migration branch starts from `malika1234m/colorful-board` at `6835c3e`, which includes the open board redesign and the same Node backend as `master`.

The [pre-migration release](https://github.com/malika1234m/Monopoly/tree/6835c3e) used Fastify for REST and Socket.IO for session authentication and game broadcasts. The React app consumes these contracts in `client/src/lib/api.ts`, `AppContext.tsx`, `LobbyPage.tsx`, and `GamePage.tsx`. The TypeScript engine still supplies board metadata and action previews to the browser.

`server/src/db/repository.ts` implements the same repository twice for PostgreSQL and SQL.js. The schema stores users, match snapshots, individual match participants, chat, blocks, and reports. Matches refer to winning users when applicable. Match participants include AI identities, which are not user accounts. The two stores use the same table and column names. HTTP responses exclude password hashes. Existing JWTs use HS256 and issuer `boulevard`, and account passwords use bcrypt. Logout currently clears the client token. There are no payment, password-reset, or refresh-token endpoints.

`matchmaker.ts` maintains public queues, friend parties, and region and skill expansion in process memory. `matchManager.ts` serializes commands per match, uses cryptographic dice, and schedules turn timeouts, auctions, AI moves, and delayed takeover. It restores active snapshots on startup. Redis is optional, and the Node Redis adapter shares Socket.IO events while matchmaking, presence, replay protection, and match ownership are local to a process. Running multiple API instances therefore does not provide safe shared matchmaking or command ordering.

The Node security review found that public profile responses include the stored email and that snapshot and chat subscription paths need explicit match membership checks. Command idempotency lives in memory, and match completion updates are separate from writing the final snapshot. The old test suite used SQLite. It covers auth, matchmaking, reconnect, moderation, and the TypeScript engine, with browser scenarios for live synchronization and the responsive board. It does not establish workload capacity or multi-instance correctness.

## Migration design

Use one Go process type with a native rules package, a PostgreSQL repository, and a Socket.IO-compatible edge. Retaining the Socket.IO protocol keeps client connection and acknowledgement semantics. Snapshot fields use the existing JSON names so active PostgreSQL games can be decoded without rewriting their board layout or balances.

PostgreSQL transactions should serialize accepted commands against a locked match row and record a request ID with each accepted command. Snapshot, event journal, and results should commit together before broadcasting. Shared matchmaking should reserve human seats with a unique database constraint. Redis should carry transient presence and broadcasts. A Redis delivery failure must not roll back a committed game action. The authenticated REST snapshot remains the recovery point after reconnect.

Keep existing tables and bcrypt credentials. Use additive migrations and rehearse against a copy of customer data before changing the service routing. SQLite installs require an explicit copy and reconciliation into PostgreSQL. Keep the TypeScript package as long as browser metadata and board controls depend on it.

## Compatibility inventory

| Surface | Existing contract |
| --- | --- |
| Health, board, and stats | `GET /health`, `GET /api/v1/meta/board`, `GET /api/v1/stats/overview` |
| Authentication | `POST /api/v1/auth/register`, `/login`, `/guest`, `GET /api/v1/auth/me` |
| Profiles | `PATCH /api/v1/profile`, `GET /api/v1/profile/:userId` |
| Rankings and matches | `GET /api/v1/leaderboard`, `GET /api/v1/matches/recent`, `GET /api/v1/matches/:matchId`, `POST /api/v1/matches/ai` |
| Moderation | `POST /api/v1/moderation/block`, `DELETE /api/v1/moderation/block/:blockedId`, `POST /api/v1/moderation/report` |
| Queue and parties | `queue:join`, `queue:cancel`, `queue:launch_with_ai`, `party:create`, `party:join`, `party:leave`, `party:queue` |
| Gameplay | `match:join`, `match:action`, `match:reaction`, `match:state`, `match:player_status`, `match:found`, `notification` |
| Chat and lobby | `chat:send`, `chat:history`, `chat:message`, `lobby:stats`, `queue:status`, `party:update` |

## Implemented Go layout

| Package | Responsibility |
| --- | --- |
| `backend/cmd/api` | Configuration, migrations, SQLite import, HTTP lifecycle, and shutdown |
| `internal/game` | Board and card definitions, authoritative rules, game commands, and automated decisions |
| `internal/store` | Typed pgx queries, account and moderation records, transactional command application, event journal, and results |
| `internal/auth` | Existing bcrypt and HS256 session compatibility, session issuance, and revocation |
| `internal/matchmaking` | Queue and party rules, skill and regional expansion, and group matching |
| `internal/realtime` | Redis presence and Socket.IO event fan-out |
| `internal/server` | HTTP and Socket.IO handlers, match authorization, and automation |

Go is the sole API in Compose, local startup, repository builds, and Playwright. The Node implementation was retired from the working tree after the staging rehearsal. Its source remains available in the pre-migration revision for rollback. Go uses the existing 40 spaces and 32 cards, checked in as `backend/internal/game/board.json`. Update the TypeScript and Go data together when changing spaces or cards.

## HTTP and Socket.IO

The [OpenAPI contract](openapi.yaml) describes HTTP routes. A game snapshot now requires the caller's bearer token and only a member can read the full table. Public profile responses return a null email. Logout revokes the token and disconnects sockets using that token. `/health` reports liveness and `/ready` checks PostgreSQL and Redis.

The Socket.IO endpoint remains `/socket.io/` with Engine.IO v4. A connection supplies `auth: { token }` and waits for `session:ready` before sending events. The readiness event supplies `activeMatchId` when the server can look up the current seat, with `null` meaning there is no active match. It covers initial connect and reconnect. A temporary session lookup failure returns HTTP 503 so the browser can retry with the existing token.

Client events use a JSON payload and an optional Socket.IO acknowledgement callback. A success includes `ok: true`, plus endpoint-specific fields. An error includes `ok: false` and an error message. The browser submits:

```json
{
  "matchId": "m_example",
  "actionId": "client-generated-id",
  "action": { "type": "ROLL_DICE" }
}
```

The server resolves the acting player from the session and match, applies the command, persists it, and broadcasts `match:state` with `{ state, newEvents }`. Each state carries its version. The browser receives empty card deck arrays, and the database keeps the shuffled decks. Each event is identified by its ID and includes a server timestamp, type, and message. Duplicate accepted action IDs return success without applying a second mutation. A reconnect calls `match:join` for the current snapshot and chat history. The snapshot and durable journal are authoritative if a realtime notification is missed. The Redis channel is an ephemeral fan-out path.

Party commands and private notification rooms use the same names listed above. `chat:history`, `chat:send`, and `match:reaction` verify membership for match channels. Chat retains the legacy text filter and rate limits. Interest, rent, property purchases, auction payments, and trades are computed inside the Go engine. The database lock covers validation, balance and deed changes, the durable idempotency key, and any result update.

## Data migration and service cutover

1. Stop writes during a cutover rehearsal and take a PostgreSQL backup with `pg_dump` or a provider snapshot. Preserve the existing database and Redis volume names when upgrading a Compose installation. Keep the existing JWT secret if existing sessions should remain valid.
2. Start the Go migration command against a restored PostgreSQL copy using `DATABASE_URL` and `go run ./cmd/api migrate` from `backend/`. Additive migrations preserve the six existing application tables. They add command IDs, an event journal, a unique active seat per user, shared queue state, and revocation records. The latest legacy snapshot seeds the event journal. If the legacy database had several active matches for the same account, the active seat points to the most recent one.
3. For a legacy SQLite installation, stop the Node process so SQL.js exports its last snapshot. Run the following from the repository root against a **staging** PostgreSQL database.

   ```bash
   set -o pipefail
   python3 backend/scripts/export-sqlite.py /path/to/legacy.db |
     (cd backend && go run ./cmd/api import-sqlite)
   ```

   The exporter opens SQLite read-only. The PostgreSQL import verifies per-table row counts before committing and rolls back on a record conflict or incomplete stream. Verify users, results, match state, and chat counts before routing the client to Go. The script preserves stored password hashes.
4. Start the Go API and check `/ready`. Exercise registration, an existing login, a public match, live updates, and reconnect. Place HTTP and WebSocket traffic behind TLS. Set `TRUSTED_PROXY_CIDRS` to the addresses of the reverse proxies that append `X-Forwarded-For`. Authentication rate limits use the peer address by default and honor forwarding only from those configured peers. For multiple API instances, use shared PostgreSQL and Redis services and sticky routing for Socket.IO HTTP polling.
5. Keep a database backup from before cutover and ensure that traffic reaches only one implementation. For rollback, restore the backup and deploy both the frontend and Node server from the pre-migration revision or the corresponding release artifacts. To recover the source, run `git worktree add --detach ../Monopoly-before-go 6835c3e`. Reconcile Go writes accepted after the backup before restoring production service.

The shared matchmaking row serializes assignment, and the unique seat key prevents overlapping active assignments. A test exercised two live Go instances sharing PostgreSQL and Redis. This does not measure production capacity or failover behavior under sustained traffic. The current worker scans active matches and holds each match lock briefly while evaluating automation. Large-scale rollout should be gated on a load and recovery test using the intended topology.

## Verification and remaining work

| Area | Exercised in the migration rehearsal |
| --- | --- |
| Accounts | Browser registration, sign-out, sign-in, guest access, and server-side session revocation. |
| Multiplayer | Two independent browser sessions found the same public match and saw the same dice roll. Two Go instances shared a match over PostgreSQL and Redis. |
| Rules | Go tests exercised purchases, rent, auctions, trades, building, mortgages, detention, cards, and bankruptcy. Concurrent bids and duplicate trade accepts exercised the database transaction through settlement and result persistence. |
| Persistence | A built Compose stack recovered both clients into the same match after a Go container restart. The stored dice, turn, player balances, and token positions matched the pre-restart state. |
| Legacy data | A SQLite file created by the Node server imported into PostgreSQL. A bcrypt login, a pre-migration JWT, the active seat, chat, dice, and event backfill all survived. |
| Browser and controls | Playwright exercised desktop and touch layouts, keyboard and touch dice, deed inspection, refresh reconnect, and the roster. The initial build and tests also passed against the old service for comparison. |

Go tests ran with PostgreSQL, Redis, and the race detector enabled. The rent lookup microbenchmark measured about 309 ns/op with race instrumentation. Match throughput, sustained load, and Redis outage recovery still require measurement on the intended deployment topology.

The audit identified public email exposure, missing match access checks, and command deduplication that was lost on process restart. Go redacts public email, checks table membership for snapshots and play, and persists command IDs with their mutations. Compose readiness probes use a direct loopback request. Deployments behind a proxy can apply rate limits per client through the trusted proxy settings.

The rehearsal used fixtures. Production deployment and live-data reconciliation are pending. Automated browser tests cover the main journeys. Building, detention, rent, and final settlement have rule or service coverage, with detailed browser coverage still pending.
