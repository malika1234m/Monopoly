# Monopoly — Research Report & Technical Architecture

This report describes the original TypeScript implementation. See the [Go migration guide](GO_MIGRATION.md) for the current architecture and deployment instructions.

## 1. Project Scope & Monorepo Structure

**Monopoly** is a TypeScript monorepo (`packages/engine`, `server`, `client`, and `e2e`) delivering a server-authoritative, browser-based global multiplayer property-trading platform with embedded SQLite for local development and PostgreSQL and Redis support for self-hosting.

---

## 2. Competitive & Rules Research Summary

### 2.1 Official Classic Property-Trading Rules Reference (Hasbro Classic Ruleset)

Core mechanics verified against official classic rules:
1. **40-Space Loop**: 22 streets across 8 color groups, 4 transit hubs (railroads), 2 utilities, 3 Fortune (Chance) spaces, 3 Civic Fund (Community Chest) spaces, 2 Tax spaces ($200 Income / $100 Luxury), and 4 corner spaces (Start, Detention/Visiting, City Commons, Go to Detention).
2. **Setup**: 2–8 players, $1,500 starting cash each, bank supply of **32 houses** and **12 hotels**, two 16-card shuffled decks.
3. **Movement & Doubles**: Two 6-sided dice; doubles grant an extra roll; 3 consecutive doubles send the player directly to Detention (no Start salary, turn ends). Passing or landing on Start awards $200.
4. **Property Acquisition & Mandatory Auctions**: Landing on an unowned property gives the option to buy at list price. Declining triggers an **immediate open auction** among all active players (including the decliner), starting at $1. If nobody bids, the deed stays with the Bank.
5. **Rent Schedule**:
   - Base street rent doubles when a player owns all streets in a color group (applies to unimproved, unmortgaged streets in the group).
   - 1–4 Houses and Hotel follow the exact classic economic curve (from $2 base on Spice Alley up to $2,000 hotel on Imperial Summit).
   - Transit hubs: $25 / $50 / $100 / $200 for 1 / 2 / 3 / 4 owned (non-mortgaged hubs count; card-directed transit moves pay 2x).
   - Utilities: 4x dice roll (1 owned) or 10x dice roll (2 owned); card-directed utility move rolls dice and pays 10x.
   - Mortgaged properties collect $0 rent.
6. **Building Rules & Scarcity**:
   - Must own complete color group with zero mortgaged deeds in that group.
   - Strict **even building** and **even selling** across the group.
   - Bank limits strictly enforced: 32 houses, 12 hotels. Upgrading to a hotel returns 4 houses; downgrading a hotel requires 4 available houses in the bank (otherwise must downgrade further evenly to match bank house supply).
   - Buildings sell back at 50% cost. No trading of any deed in a color group that has buildings.
7. **Mortgages**:
   - Pays 50% of purchase price; unmortgaging costs mortgage value + 10% interest.
   - Transferring a mortgaged deed (via trade or bankruptcy) incurs a 10% transfer fee from the recipient (or immediate full unmortgage).
8. **Detention (Jail)**:
   - Exit by rolling doubles (up to 3 attempts; on 3rd failed attempt, mandatory $50 fine and move by rolled sum), paying $50 before rolling, or using a Get Out of Detention Free card.
   - Players in Detention can still collect rent, trade, build, and mortgage/unmortgage.
9. **Bankruptcy**:
   - Players who owe more than current cash enter a debt-resolution state allowing them to sell buildings, mortgage deeds, or trade before declaring bankruptcy.
   - Creditor = Player: buildings liquidated at 50% to bank, all cash, deeds, and jail cards transfer to creditor.
   - Creditor = Bank: deeds are unmortgaged and sequentially auctioned off to remaining active players.

### 2.2 Competitor Analysis

| Platform / Reference | Strengths | Weaknesses We Will Solve |
|---|---|---|
| **web-monopoly.org (Webopoly)** | Zero-friction instant browser play, built-in chat. | Dated minimalist UI, capped at 4 players, weak reconnection, no global skill matchmaking, no progression or moderation. |
| **opolyx.com** | Multiple rulesets (Classic/Speed/Blitz), PWA support, bot backfill, XP/leaderboard, anti-stalling timers. | Private-room/invite-link centric lobby rather than true global region/skill matchmaking; busy visual hierarchy. |
| **diceydeal.com** | Strong mobile portrait layout, rich multi-asset trading with counteroffers, automatic auctions, bot bargaining. | Room-code-first flow rather than global public queue; limited persistent ranking/profiles. |
| **Open-source GitHub clones** | Simple React + Node + Socket.IO patterns. | Often client-trusted or incomplete rules (missing house shortages, hotel downgrade rules, bank bankruptcy auctions, mortgage transfer fees, reconnect grace periods, or security hardening). |

### 2.3 Intellectual Property & Licensing Compliance

Under copyright and trademark law, game mechanics are not copyrightable, but Hasbro's **MONOPOLY** trademark, Mr. Monopoly character, board artwork, Atlantic City / London street names, and proprietary Chance/Community Chest card wording are strictly protected.

The original project was developed under the Boulevard name:
- **Name**: **Boulevard** (*Global Property Trading*)
- **Original 40-Space World-District Board**: Spice Alley, Lantern Lane, Harbor Promenade, Coral Quay, Lighthouse Row, Velvet Square, Conservatory Walk, Opera Terrace, Artisan Quarter, Foundry Plaza, Clocktower Avenue, Embassy Row, Botanical Crescent, Meridian Plaza, Sunstone Drive, Golden Gate Walk, Pavilion Heights, Emerald Boulevard, Sovereign Park, Grand Exchange, Crown Spire, Imperial Summit; 4 Transit Hubs (Northern Line, Eastern Express, Southern Rail, Western Metro); 2 Utilities (Solar Grid, Aqua Works); original corners (Grand Start, Detention/Visiting, City Commons, Go to Detention).
- **Original Decks**: 16 **Fortune** cards and 16 **Civic Fund** cards with completely original prose and artwork.
- **Original Tokens**: 8 custom geometric vector tokens (Compass, Crown, Anchor, Falcon, Zeppelin, Keystone, Diamond, Locomotive).

---

## 3. Target System Architecture

```
Monopoly/
├── packages/
│   └── engine/          # Pure, deterministic TypeScript game rules + AI engine (Vitest)
├── server/              # Authoritative Fastify + Socket.IO server
│   ├── migrations/      # Versioned PostgreSQL SQL migrations
│   └── src/
│       ├── app.ts       # Fastify REST routes, Socket.IO handlers, rate limits & replay guard
│       ├── config.ts    # Environment configuration loader
│       ├── security.ts  # CSPRNG, JWT/bcrypt auth, chat moderation, rate limiter & idempotency
│       ├── db/          # PostgreSQL + SQLite dual adapter (same repository API)
│       ├── cache/       # Redis + in-memory adapter (presence & Socket.IO pub/sub)
│       ├── matchmaking/ # Global region+skill queue, party queue, quick match
│       └── game/        # Match orchestrator, timers, reconnect grace + AI takeover
├── client/              # React 18 + TypeScript + Vite + Tailwind + Framer Motion SPA
│   └── src/
│       ├── board/       # Interactive responsive 40-space board + animated tokens & 3D-style dice
│       ├── components/  # Trade studio, live auction room, deed inspector, chat & reactions
│       ├── pages/       # Landing, Global Lobby, Matchmaking, Gameplay, Leaderboard, Profile
│       └── audio/       # Web Audio API tactile sound synthesizer
├── e2e/                 # Playwright end-to-end tests (desktop, tablet, mobile, multiplayer)
├── docker-compose.yml   # Production-ready Postgres 16 + Redis 7 + Server + Nginx Client
└── README.md            # Complete setup, architecture, test, deployment & monitoring guide
```

### Key Architectural Guarantees
- **Server-Authoritative**: All dice rolls use `crypto.randomInt(1, 7)` on the server. All transactions validate balances, turn ownership, phase, and idempotency keys inside per-match serialized execution.
- **Public Global Matchmaking First**: Four first-class modes (`PLAY ONLINE`, `PLAY WITH FRIENDS` in public queue, `PLAY AGAINST AI`, `QUICK MATCH`), region-aware with progressive expansion, ELO skill windowing, zero fake online counts or simulated humans.
- **Resilience**: Full match snapshots persisted to the database; browser refresh or disconnect triggers a 60s reconnection grace window followed by AI takeover with instant human seat reclaim upon return.
