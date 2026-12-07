# Go backend migration

## Existing system and repository

The GitHub repository search found one matching project, [malika1234m/Monopoly](https://github.com/malika1234m/Monopoly). The default branch is `master`. The migration branch starts from `malika1234m/colorful-board` at `6835c3e`, which includes the open board redesign and the same Node backend as `master`.

Fastify exposes the REST API in `server/src/app.ts`. Socket.IO handles authentication during connection setup and broadcasts authoritative snapshots and events. The React app consumes these contracts in `client/src/lib/api.ts`, `AppContext.tsx`, `LobbyPage.tsx`, and `GamePage.tsx`. The TypeScript engine is also imported by the browser for board metadata and previews of available actions. It does not decide the outcome of requests.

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

Go is the default API for Compose, local startup, the repository build and tests, and Playwright. The legacy server is available only through its explicit development and test commands for comparison during cutover. The TypeScript engine still supplies client-side board data and action previews. Go uses the same 40 spaces and 32 cards, checked in as `backend/internal/game/board.json`. A board or card content update needs to update both copies until they share a single data source.

## HTTP and Socket.IO

The [OpenAPI contract](openapi.yaml) describes HTTP routes. A game snapshot now requires the caller's bearer token and only a member can read the full table. Public profile responses return a null email. Logout revokes the token and disconnects sockets using that token. `/health` reports liveness and `/ready` checks PostgreSQL and Redis.

The Socket.IO endpoint remains `/socket.io/` with Engine.IO v4. A connection supplies `auth: { token }` and waits for `session:ready` before sending events. Connection setup on Go may deliver the transport acknowledgement before the namespace can receive commands. The readiness event covers both initial connect and reconnect. During rollback, the browser recognizes the Node API by its existing health response.

Client events use a JSON payload and an optional Socket.IO acknowledgement callback. A success includes `ok: true`, plus endpoint-specific fields. An error includes `ok: false` and an error message. The browser submits:

```json
{
  "matchId": "m_example",
  "actionId": "client-generated-id",
  "action": { "type": "ROLL_DICE" }
}
```

The server resolves the acting player from the session and match, applies the command, persists it, and broadcasts `match:state` with `{ state, newEvents }`. Each state carries its version. Each event is identified by its ID and includes a server timestamp, type, and message. Duplicate accepted action IDs return success without applying a second mutation. A reconnect calls `match:join` for the current snapshot and chat history. The snapshot and durable journal are authoritative if a realtime notification is missed. The Redis channel is an ephemeral fan-out path.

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
4. Start the Go API and check `/ready`. Exercise registration, an existing login, a public match, live updates and reconnect. Place production HTTP and WebSocket traffic behind TLS. For multiple API instances, use the same PostgreSQL and Redis services and sticky routing for Socket.IO HTTP polling. WebSocket-only connections do not depend on polling affinity.
5. Keep a database backup from before cutover. A rollback after Go has accepted writes needs a reconciliation decision about those writes before restoring the pre-cutover backup. Do not run the legacy and Go match workers simultaneously against the same database. Remove the legacy Node server after a deployment rehearsal and full scenario and data acceptance. Use independent staging infrastructure for this verification.

The shared matchmaking row serializes assignment, and the unique seat key prevents overlapping active assignments. A test exercised two live Go instances sharing PostgreSQL and Redis. This does not measure production capacity or failover behavior under sustained traffic. The current worker scans active matches and holds each match lock briefly while evaluating automation. Large-scale rollout should be gated on a load and recovery test using the intended topology.

## Verification scope

- Implemented native game setup, movement, turns, detention, cards, rent, property purchases, auctions, improvements, mortgages, trading, debts, bankruptcy, and rankings. Go unit tests exercise representative rule and balance transitions.
- Verified two API instances can authenticate users, create and join the same public game, share a dice result, persist command IDs, and reject a revoked session. Concurrent equal bids and repeat trade accepts exercised the PostgreSQL row lock through settlement and result persistence. The old browser suite passed against Go. It covers touch and keyboard roll, independent browser sessions, purchase or auction, and reconnect.
- Rehearsed the SQLite export and PostgreSQL import with a database produced by the old server. Verified a bcrypt login, verification of an old signed token, active seat, chat row, preserved dice state, and event backfill.
- This branch has no production deployment or live user database cutover. Full-game browser coverage of every trade, building, bank and card edge, and long-running multi-instance load and fault injection remain unverified. Risk areas include Redis Pub/Sub recovery after an interruption, restoring late game deadlines, and operational rollback with post-cutover writes. The former Node source remains available for that acceptance gate.

- Go tests passed with PostgreSQL, Redis, and the race detector enabled. The rent lookup microbenchmark measured about 309 ns/op on the Cloud runner with race instrumentation. This measures one rent lookup. Measure match throughput separately during load testing.
- The existing TypeScript rule and Node integration suites also passed. They provide comparison coverage during migration and do not run in the deployed Go service.
