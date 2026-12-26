<p align="center">
  <img src="frontend/public/images/logo-gold.png" alt="Mithril Tiles" width="430" />
</p>

<h1 align="center">Gather. Draw. Guess.</h1>

<p align="center">
  <strong>A realtime drawing-and-guessing adventure for fellowships, friends, and rival wizards.</strong>
</p>

<p align="center">
  Realtime rooms &nbsp;&bull;&nbsp; Shared canvas &nbsp;&bull;&nbsp; Persisted scores &nbsp;&bull;&nbsp; AI rivals
</p>

<p align="center">
  <a href="#the-experience">Experience</a> &middot;
  <a href="#what-makes-it-special">Features</a> &middot;
  <a href="#bots-enter-the-fellowship">Bots</a> &middot;
  <a href="#architecture">Architecture</a> &middot;
  <a href="#run-it-locally">Run locally</a>
</p>

---

Mithril Tiles transforms the familiar draw-and-guess party game into a complete Middle-earth-inspired multiplayer experience. Create a private room, gather a company, choose a word pack, race against the round clock, and discover whose score will be carved into the final standings.

This is not a static frontend demonstration. It is a full game system with authenticated identities, guest access, realtime WebSockets, authoritative room state, cross-device canvas input, round rotation, bot participants, and PostgreSQL-backed results.

<p align="center">
  <a href="https://raw.githubusercontent.com/amh1k/mithril-tiles/main/mithril-tiles-demo.mp4"><strong>Watch the full gameplay showcase</strong></a>
</p>

## The Experience

<p align="center">
  <strong>Enter the Drawing Halls</strong><br />
  <sub>A manuscript-inspired landing experience calls every fellowship to the game.</sub>
</p>

<p align="center">
  <a href="https://raw.githubusercontent.com/amh1k/mithril-tiles/main/mithril-tiles-demo.mp4">
    <img src="docs/images/mithril-tiles-hero-preview.gif" alt="Mithril Tiles animated hero page with a Middle-earth map and Call of Mithril action" width="800" />
  </a>
</p>

<p align="center">
  <strong>Then take command of the canvas</strong><br />
  <sub>Draw, decipher, score, and survive every round together in realtime.</sub>
</p>

<p align="center">
  <a href="https://raw.githubusercontent.com/amh1k/mithril-tiles/main/mithril-tiles-demo.mp4">
    <img src="docs/images/mithril-tiles-gameplay-preview.gif" alt="Mithril Tiles realtime room with players, drawing canvas, chat, guesses, and round timer" width="800" />
  </a>
</p>

## One Room. A Complete Game.

1. **Enter quickly.** Create an account or choose a guest identity and reach the game without unnecessary friction.
2. **Gather the fellowship.** Create a private room or join friends with a shareable room code.
3. **Shape the match.** The host selects a word pack and can invite active bot profiles before starting.
4. **Draw and decipher.** One participant receives the secret word while everyone else watches the shared canvas and submits guesses.
5. **Rotate and compete.** The drawer changes between rounds, correct guesses earn authoritative points, and the game advances on the server.
6. **Reveal the victor.** Completed rounds and final rankings are persisted and presented on the closing scoreboard.

## What Makes It Special

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Realtime by design</h3>
      Each room coordinates chat, drawing strokes, guesses, timers, participants, and lifecycle events through a dedicated in-memory room actor.
    </td>
    <td width="50%" valign="top">
      <h3>An authoritative game loop</h3>
      The server assigns drawers, protects secret words, verifies drawing identity, evaluates guesses, calculates scores, and controls round transitions.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>A canvas for every device</h3>
      Mouse, touch, and pen input become normalized Canvas 2D strokes, keeping the drawing consistent across different viewport sizes.
    </td>
    <td width="50%" valign="top">
      <h3>Identity without friction</h3>
      Registered users and temporary guests share the same room model, while the frontend keeps backend credentials inside secure HttpOnly cookies.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Results that outlive the room</h3>
      Games, participants, rounds, round scores, and final rankings are persisted in PostgreSQL instead of disappearing with the socket connection.
    </td>
    <td width="50%" valign="top">
      <h3>A world, not a template</h3>
      The interface carries one visual language from the hero page to authentication, room selection, live gameplay, administration, and final scores.
    </td>
  </tr>
</table>

## More Than a Pretty Canvas

- **Private drawer knowledge:** the selected word is delivered only to the active drawer and never included in shared room snapshots.
- **Stable participant identity:** drawing authorization and scoring use principal UUIDs rather than display names.
- **Authoritative snapshots:** newly connected and reconnecting clients receive current membership, phase, drawer, timing, and score state.
- **Secure browser sessions:** Next.js BFF routes keep backend bearer tokens away from client-side JavaScript.
- **Purpose-built WebSocket access:** clients connect using short-lived, single-use tickets with explicit origin validation.
- **Admin control:** administrators can manage word packs, words, and the persistent catalog of bot profiles.
- **Bounded room history:** chat history is intentionally capped to keep long-lived rooms from growing without limit.

## Bots Enter the Fellowship

Bots are integrated participants, not decorative chat responses. Administrators create persistent bot profiles; hosts choose from active profiles before the match; and the room can assign a bot as either drawer or guesser.

| As the drawer | As a guesser |
| --- | --- |
| Receives the private word through its round-scoped runtime | Receives only public masked-word and drawing information |
| Produces validated, normalized drawing strokes | Submits guesses through the same typed command path as humans |
| Must pass the room's stable-ID drawer authorization | Must pass the same round, identity, and scoring checks |

Optional Groq, xAI Grok, and Gemini adapters can power bot drawing and guessing. Without an AI key, Mithril Tiles retains deterministic guessing and template-drawing fallbacks.

> **Experimental frontier:** the bot architecture and complete gameplay path are working, while the quality of AI-generated line art and raw-stroke visual inference remains an active area of exploration. Human multiplayer is the heart of the experience; bots extend it when another challenger is needed.

## Architecture

```text
Browser
  |
  | HTTPS: pages, authentication, and BFF requests
  v
Next.js 16 + React 19
  |- themed product interface
  |- HttpOnly session-cookie management
  |- authenticated API forwarding
  `- short-lived WebSocket ticket acquisition
  |
  | direct WebSocket connection
  v
Go API + realtime room server
  |- authentication and authorization middleware
  |- room actors and authoritative game lifecycle
  |- chat, drawing, guessing, scoring, and snapshots
  `- round-scoped bot runtimes and provider adapters
  |
  | pgx
  v
PostgreSQL
  |- users, guests, tokens, and bot profiles
  |- word packs and words
  `- games, participants, rounds, and scores
```

The browser never receives the long-lived backend bearer token. Next.js stores it in an HttpOnly cookie and forwards authenticated HTTP requests from server-side route handlers. Realtime clients request a scoped ticket and then connect directly to the Go WebSocket server.

Detailed engineering references:

- [System architecture](ARCHITECTURE.md)
- [Database design](database_design.md)
- [Bot architecture](ARCHITECTURE.md#bot-architecture)

## Built With

| Area | Technology |
| --- | --- |
| Realtime backend | Go 1.26, `net/http`, `httprouter`, `coder/websocket` |
| Persistence | PostgreSQL, `pgx`, `golang-migrate` |
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS |
| State and validation | TanStack Query, React Hook Form, Zod |
| Drawing | Native Canvas 2D, Pointer Events, normalized strokes |
| Verification | Go testing, Testcontainers, Vitest, React Testing Library |

## Run It Locally

<details>
<summary><strong>Prerequisites and complete setup</strong></summary>

### Prerequisites

- Go 1.26.3 or the version declared in [go.mod](go.mod)
- Node.js 22.12 or later and npm
- PostgreSQL
- Docker when running Testcontainers-backed API tests

### 1. Clone and install

```bash
git clone https://github.com/amh1k/mithril-tiles.git
cd mithril-tiles
cd frontend && npm ci && cd ..
```

### 2. Start the API

```bash
cp .env.example .env   # then set DATABASE_URL
go run ./cmd/api
```

Only `DATABASE_URL` is required. [`.env.example`](.env.example) lists every variable with a short explanation. Optional features stay off while their variables are empty.

The API listens on `http://localhost:4000` by default and applies database migrations during startup. If the database has no word pack yet, a migration adds a small Starter Pack, so a game can be played at once.

### 3. Start the frontend

```bash
cp frontend/.env.local.example frontend/.env.local
cd frontend
npm run dev
```

The local frontend environment uses:

```dotenv
BACKEND_API_URL=http://localhost:4000
NEXT_PUBLIC_BACKEND_WS_URL=ws://localhost:4000
APP_ORIGIN=http://localhost:3000
```

Open `http://localhost:3000` and answer the Call of Mithril.

### 4. Create the first administrator

Administrators manage word packs and bot profiles. Register an account in the app, then give it the admin role:

```bash
go run ./cmd/make-admin user@example.com
```

The command uses the same `DATABASE_URL`. The Docker image contains it as `./make-admin`.

</details>

### Optional bot providers

Only one provider is selected at startup. Precedence follows the order below.

| Priority | Environment variable | Provider |
| ---: | --- | --- |
| 1 | `GROQ_API_KEY` | Groq-hosted models |
| 2 | `GROK_API_KEY` | xAI Grok models |
| 3 | `GEMINI_API_KEY` | Google Gemini models |
| Fallback | No key | Guesses from the word pack and template drawings |

`GROQ_MODEL` replaces the default Groq model, `openai/gpt-oss-120b`. The models of the other providers are fixed in the code. `BOT_MAX_CONCURRENT_CALLS` (default 8) and `BOT_DAILY_CALL_LIMIT` (default 2000) limit AI calls. Beyond a limit, bots use the fallback. The daily count is kept in memory: it starts again at midnight UTC and at every restart, so set a spending limit with the provider as well. Never commit `.env` files, provider keys, database credentials, or WebSocket ticket URLs.

## Deployment

The [`Dockerfile`](Dockerfile) builds the API. The container runs as an unprivileged user and listens on `PORT` (default 4000). Pass the variables from [`.env.example`](.env.example) as environment variables. Run **one** instance only, because live rooms exist in the memory of one process.

### Deployment order

Deploy the frontend first, then the API. The new frontend works with the old API, but an old frontend has two problems with the new API:

- It does not accept the new response to starting a game. The host sees an error, although the game starts.
- It reconnects after every disconnection. If a player has the game open in two tabs, the tabs keep replacing each other.

Restarting the API ends all running games, so deploy it at a quiet time.

### Room limits

A server holds at most 1000 open rooms. To change that, override the container command and add the flag `-max-rooms`. One person can have at most 5 open rooms that they created. These limits protect the memory of the server. They do not guarantee that a room is always free. Rooms close by themselves: a lobby after 60 seconds without people, and a finished game after 60 seconds.

### Stopping and restarting

On `SIGTERM` or `SIGINT`, the server refuses new rooms, marks running games as abandoned, and asks the players to reconnect. This takes at most about 8 seconds, so give the container at least 10 seconds before it is killed. Running games do not continue after a restart.

If the server is killed or crashes, its games stay open in the database. They are abandoned at a later start or by the hourly maintenance, once they are more than 15 minutes old.

### Rate limits behind the website

The Next.js server calls the API for all visitors. Without further settings, the API therefore sees one address for everyone, and visitors who are not signed in share one rate limit. This has two effects:

- Many visitors who sign in at the same time can block each other.
- Somebody who keeps entering wrong passwords for an account can keep its owner from signing in through the website. The strict limit of 10 attempts, then 1 per minute, applies to an account and an address together, but here both people have the same address.

To give each visitor their own limits, set both of these:

| Variable | Where | Value |
| --- | --- | --- |
| `BFF_SHARED_SECRET` | API and frontend | The same random value of at least 32 characters, for example from `openssl rand -hex 32` |
| `CLIENT_IP_HEADER` | Frontend only | The request header in which the hosting platform puts the visitor's address, for example `x-real-ip` |

Choose a header that the platform always overwrites and that holds exactly one address. If there is no such header, leave `CLIENT_IP_HEADER` empty. The secret belongs to the server: never give it a `NEXT_PUBLIC_` name.

`RATE_LIMIT_TRUSTED_PROXIES` is separate. It lists the networks of reverse proxies directly in front of the API whose `X-Forwarded-For` header can be trusted.

### Health checks

| Endpoint | Meaning | Use it for |
| --- | --- | --- |
| `GET /v1/healthcheck` | The process answers. Does not contact the database. | Deciding whether to restart the server |
| `GET /v1/readiness` | The database answers too, otherwise 503. | Deciding whether to send traffic, and monitoring |

Do not restart the server when only readiness fails. A restart does not repair the database, and it ends all live games.

### Recovering from a failed migration

If a migration fails, the server stops and the database is marked as dirty. Every later start then fails with `migration N failed earlier and left the database marked dirty`.

1. Read the first error in the log and find the cause. Back up the database.
2. Check what migration `N` changed. PostgreSQL runs each of the current migration files as one transaction, so normally nothing was changed.
3. Fix the cause. Then record the last version that is really applied, normally `N - 1`:

   ```sql
   UPDATE schema_migrations SET version = <N - 1>, dirty = false;
   ```

   If `N` is 1, run `DELETE FROM schema_migrations;` instead.
4. Start the server again. It repeats migration `N`.

### Rolling back a release

At startup, the server looks for the file of the version that the database is at. An older image does not contain the newest migration files, so it refuses to start with `no migration found for version N`. Servers that are already running are not affected.

To go back from version 11 to a release that ends at version 8:

1. Back up the database and stop the server.
2. Run the down migrations of the **newer** release, highest number first, then record the version:

   ```bash
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction \
     -f migrations/000011_allow_tied_final_ranks.down.sql \
     -f migrations/000010_seed_starter_word_pack.down.sql \
     -f migrations/000009_case_insensitive_identity.down.sql \
     -c "UPDATE schema_migrations SET version = 8, dirty = false"
   ```

3. Start the older release.

Read each down migration first, because it can delete data. Number 11 gives players who shared a final rank different ranks. Number 10 removes the Starter Pack, including words added to it, unless a game has used the pack.

### Accounts that differ only in letter case

Emails and handles are unique regardless of case. If an older database already holds such duplicates, migration 9 does not fail. It creates ordinary indexes, and the application alone refuses new duplicates. To get the unique indexes, first list the duplicates:

```sql
SELECT lower(email) AS email, array_agg(id ORDER BY created_at) AS user_ids
FROM users WHERE email IS NOT NULL
GROUP BY lower(email) HAVING count(*) > 1;

SELECT lower(handle) AS handle, array_agg(id ORDER BY created_at) AS user_ids
FROM users WHERE handle IS NOT NULL
GROUP BY lower(handle) HAVING count(*) > 1;
```

Decide with the owners which account keeps the value, and change the other one. Then replace the indexes:

```sql
BEGIN;
DROP INDEX IF EXISTS users_email_lower_idx;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));
DROP INDEX IF EXISTS users_handle_lower_idx;
CREATE UNIQUE INDEX IF NOT EXISTS users_handle_lower_key ON users (lower(handle));
COMMIT;
```

## Quality Gates

```bash
# Backend
go vet ./...
go test ./...
go test -race ./internal/...
go run golang.org/x/vuln/cmd/govulncheck@latest ./...

# Frontend
cd frontend
npx next typegen && npx tsc --noEmit
npm run lint
npm test
npm run build
npm audit --omit=dev --audit-level=high
```

[GitHub Actions](.github/workflows/ci.yml) runs the same checks on every pull request. The two vulnerability scans are advisory. Database-backed integration tests require Docker. The repository contains focused coverage for data persistence, room lifecycle behavior, provider parsing, realtime events, frontend routes, stores, and room presentation.

### Simulated games

`TestSimulatedGames` plays random games with the real room code on [virtual time](https://pkg.go.dev/testing/synctest), so a game of several minutes takes about 50 ms of processor time. People join, draw, guess, give the word away, stop reading, lose their connection, and leave. Meanwhile saves are refused, take too long, lose their reply after committing, or fail for a while. After each game the test compares the room, what every player was told, and the database: nobody but the drawer learns the word, final scores are the sum of the saved rounds, no game is left open unless a save failed or arrived too late, and every room closes.

```bash
go test ./internal/realtime -run TestSimulatedGames -sim.games=10000 -v
go test ./internal/realtime -run TestSimulatedGames -sim.seed=42 -count=20 -v   # repeat one game
```

CI plays 5,000 games on every pull request. In a run of 10,000 games, which covered 4,117 hours of play and 8,488 failed saves in 87 seconds on a laptop, all rules held. To check the test itself, 11 bugs were put into the room code one at a time, such as giving up a start after one lost reply, sending the word to late joiners, or forgetting saved games at shutdown. 400 games were enough to catch each of them.

The seed fixes what people do and which saves fail. It does not fix the order in which goroutines run, so repeating a rare failure can take several attempts.

### Message contract

[`contract/`](contract) holds the messages of a whole recorded game, the response to starting one, and what the website sends. The Go tests and the website's tests read the same files, so a change on one side alone fails. After an intended change, write them again and run both test suites:

```bash
go test ./internal/realtime -run TestServerMessagesContract -update-contract
go test ./cmd/api -run TestHostCanStartAgainAfterALostReply -update-contract
(cd frontend && npx vitest run contract -u)
```

## Project Stage

Mithril Tiles already delivers its end-to-end multiplayer loop, from identity and room entry through realtime rounds and persisted final scores. Next steps are observability, browser-level end-to-end coverage, and continued bot-quality improvements.

Known limitations:

- Email addresses are not verified, and there is no password reset.
- The API runs as a single instance.

## Repository Guide

```text
cmd/api/                 HTTP API, middleware, startup, and handlers
cmd/make-admin/          gives an existing user the admin role
cmd/player-test/         development WebSocket client
internal/data/           PostgreSQL models and persistence
internal/realtime/       rooms, game lifecycle, WebSockets, and bots
internal/validator/      backend input validation
migrations/              versioned database migrations
contract/                recorded messages that both test suites check
frontend/                Next.js product UI and BFF routes
docs/                    architecture and game-flow diagrams
```

## Contributing

Keep contributions focused, document intentional behavior changes, and add tests when behavior changes. Before opening a pull request, run the relevant quality gates and verify that no credentials, provider keys, ticket URLs, database URLs, or unsanitized logs are included.

<p align="center">
  <strong>May the sharpest eye claim the Mithril.</strong>
</p>
