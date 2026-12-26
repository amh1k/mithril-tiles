# Mithril Tiles Architecture

Mithril Tiles is a real-time, multiplayer drawing-and-guessing game. It uses a Next.js application for the product experience and a Go API for authentication, durable game data, and authoritative live rooms.

The central rule is simple: the server owns game state. Browsers can request an action, but only the Go room server decides whether it is valid and what every participant should see next.

## System Overview

```text
Browser
  |
  | HTTPS: pages, session actions, room setup, administration
  v
Next.js 16 application
  |- React 19 UI and client state
  |- route handlers that proxy authenticated HTTP requests
  `- HttpOnly cookie storage for backend bearer tokens
  |
  | HTTP requests and a scoped WebSocket ticket request
  v
Go API
  |- authentication, roles, validation, rate limiting, and CORS
  |- PostgreSQL models and game-result persistence
  `- in-memory RoomManager and authoritative room actors
  |                                   |
  |                                   `- direct WebSocket room connections
  v
PostgreSQL                              Browser WebSocket clients
```

The frontend obtains a short-lived, single-use WebSocket ticket through its authenticated HTTP path. It then opens a direct WebSocket connection to the Go API. This keeps long-lived backend bearer tokens out of browser JavaScript while preserving a low-latency gameplay channel.

## Responsibilities

### Next.js frontend

The frontend owns rendering and local interaction state:

- landing, authentication, room selection, lobby, game, results, and admin pages;
- Canvas 2D drawing with normalized pointer coordinates;
- WebSocket connection lifecycle and realtime event rendering;
- browser-facing API routes that forward authenticated requests to the Go API;
- HttpOnly session-cookie storage and session restoration.

It does not decide the drawer, validate guesses, expose the secret word, calculate scores, or transition rounds.

### Go API

The Go API provides HTTP endpoints for identities, guest sessions, word packs, persistent bot profiles, game records, final scores, and WebSocket ticket issuance. Middleware authenticates user and guest principals, enforces administrator-only catalog management, validates trusted origins, and applies request rate limits. Requests from visitors who are not signed in are limited by address, expensive signed-in requests by person, and sign-in attempts by account and address together, with a looser limit per account.

During gameplay it is the authoritative gatekeeper. It verifies principal identity, drawer authorization, round state, game identity, and score transitions before sending realtime updates.

### Room manager and room actors

`RoomManager` holds active rooms in memory, keyed by room code. A room is created when the first player connects and runs its own event loop. The number of open rooms is limited, for the whole server and per person. Typed commands and events are delivered through channels so joins, leaves, bot membership changes, game start, drawing, guesses, and bot actions are serialized in one place.

Each `Room` owns transient match state:

- connected human and bot players;
- host, room code, and active game metadata;
- round and game state;
- current drawer and private word;
- scores, correct-guess tracking, and bounded chat history;
- canvas revision and the strokes of the active round (at most 4000);
- timer cancellation and lifecycle transitions;
- round-scoped bot runtimes.

The room broadcasts public snapshots and events, while private messages are used for information such as the drawer's word. Player identity is represented by stable UUIDs rather than display names.

### Game lifecycle and persistence

The realtime layer calls a `GameLifecycle` implementation at game boundaries. It creates durable games and participants when play begins, records rounds and round scores, and writes final rankings when the game completes. Players with equal points share a rank. Everybody with the most points wins, unless nobody scored. PostgreSQL therefore preserves the outcome, while the active room keeps only the state needed to run the match.

A save that fails for a temporary reason is repeated a few times. Every save can be repeated safely, because a lost reply does not show whether the save happened. The room therefore chooses the ID of its game before the first save. If a start fails without a clear answer, the next start of the same room replaces the game that nobody has seen, and a room that closes instead abandons it. A game that cannot continue, for example because a save keeps failing or no human player is left, becomes `abandoned`. This state is final, and the room closes. If humans remain but there are too few players for the next round, the game ends early and its scores are kept. A graceful shutdown abandons the server's own running games. Games that a crash left behind are abandoned at startup and in the hourly maintenance. They must be more than 15 minutes old, because another server may still be running during a deployment.

## Realtime Protocol

WebSockets carry the live room experience:

- room snapshots, membership changes, and chat;
- game start and round transitions;
- timer updates, score updates, and final score results;
- authorized drawing strokes and canvas resets;
- typed guess submissions and correct-guess outcomes.

Each WebSocket ticket is bound to a room and principal, has a short lifetime, and is consumed once. Origin validation applies to the socket upgrade as well as HTTP requests.

### Seats and reconnecting

A person has one seat per room, whatever the number of tabs or devices. A new connection takes over the seat, and the server closes the old one. When a connection drops, the seat is held for 20 seconds. During that time the player appears in snapshots with `is_connected: false`. Host role, drawer role and scores stay with the seat.

A player who joins or returns during a round receives:

- a `room_snapshot`, in which each player has the score of the current round (`score`) and of the whole game (`total_score`);
- a `canvas_state` message with the strokes of the round so far, which replaces the client's canvas;
- the secret word if they are the drawer, otherwise the latest masked word.

```json
{
  "type": "canvas_state",
  "data": {
    "round_number": 1,
    "strokes": [
      { "from_x": 0.1, "from_y": 0.2, "to_x": 0.3, "to_y": 0.4, "color": "#1a2b3c", "brush_size": 0.01 }
    ]
  }
}
```

### Close codes

| Code | Reason | What the client does |
| ---: | --- | --- |
| 4001 | session replaced | Stops. The player can reconnect by hand. |
| 4002 | room full | Stops. The player can reconnect by hand. |
| 4003 | player quit | Stops. |
| 4004 | room closed | Stops. |
| 4008 | connection too slow | Reconnects automatically and restores the canvas. |
| 1012 | service restart | Reconnects automatically. |

After any other code, the client also reconnects automatically, waiting longer after each attempt.

### Input rules and limits

| Input | Rule |
| --- | --- |
| Room code | 4 to 12 characters, `A-Z` and `0-9` |
| Players in a room | At most 5, bots included |
| Chat and commands | At most 500 characters; 5 per second per connection, with bursts of 10 |
| Strokes | 120 per second per connection, with bursts of 240 |
| Stroke values | Coordinates from 0 to 1, brush size above 0 and at most 0.2, colour as `#rrggbb` |

Invalid strokes are ignored. Strokes are not sent back to the connection that drew them.

During a round, the drawer cannot chat. A guesser's short chat message that contains the word counts as a correct guess and is not shown. A longer one does not count, and only its author sees it. Players who have already guessed cannot send messages that contain the word.

## Bot Architecture

Bots are first-class room participants backed by reusable `bot_profiles` records. Hosts can add active profiles before a game starts. The room creates a runtime for each bot and sends it round-scoped perceptions:

- a drawer bot receives its private word and returns normalized strokes;
- a guesser bot receives public masked-word and stroke information and returns a guess;
- bot guesses pass through the same typed submission and scoring path as human guesses;
- bot strokes pass through the same drawer authorization path as human strokes.

The provider interfaces keep gameplay independent of a particular AI vendor. The application selects Groq when `GROQ_API_KEY` is set, otherwise xAI Grok when `GROK_API_KEY` is set, otherwise Gemini when `GEMINI_API_KEY` is set. Deterministic guessing and template drawing remain the fallback when no provider is configured, when a provider fails, and when a call limit is reached. `BOT_MAX_CONCURRENT_CALLS` limits simultaneous calls and `BOT_DAILY_CALL_LIMIT` limits calls per UTC day. Both are counted in the memory of the process.

## Persistence Boundary

| In-memory room state | PostgreSQL state |
| --- | --- |
| connections, timers, current word, current drawer | users, guest sessions, and authentication tokens |
| live strokes, chat ring buffer, temporary correct guesses | word packs, words, and bot profiles |
| active scores and bot runtime scheduling | games, participants, rounds, round scores, and final scores |

The application deliberately does not persist raw canvas strokes, chat messages, or guess timelines. A completed match retains its game outcome rather than a replay stream.

Final scores can be read by any signed-in person who knows the game's random ID. This is intended, so that spectators who joined late can see the result.

Expired tokens and tickets, and guest sessions that never played, are removed in the background every hour.

## Operational Constraint

Active rooms are local to one Go process. The API must currently run as a single instance: horizontal replicas would maintain different room maps and would split a live room across servers. A future multi-instance design needs shared room coordination, such as sticky routing plus a distributed event and state layer.

The [README](README.md#deployment) covers deployment, health checks, failed migrations, and rollbacks.

## Related Documents

- [Database design](database_design.md)
- [README](README.md)
