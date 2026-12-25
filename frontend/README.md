# Mithril Tiles frontend

The web client of Mithril Tiles, a multiplayer drawing and guessing game. It is
a Next.js app. The browser calls the route handlers of this app (the BFF), which
keep the session token in an HTTP-only cookie and talk to the Go backend. Only
the room WebSocket goes from the browser to the backend directly, authorised by
a short-lived ticket.

## Setup

Requires Node.js 22.12 or newer and a running backend (see the README in the
repository root).

```bash
npm ci
cp .env.local.example .env.local
npm run dev
```

Open <http://localhost:3000>.

## Environment variables

| Name | Required | Purpose |
| --- | --- | --- |
| `BACKEND_API_URL` | yes | HTTP address of the Go backend, used by the server only |
| `NEXT_PUBLIC_BACKEND_WS_URL` | yes | `ws://` or `wss://` address of the backend, used by the browser and fixed at build time |
| `APP_ORIGIN` | yes | Public address of this app, used to refuse changes sent from other sites |
| `BFF_SHARED_SECRET` | no | Secret shared with the backend, at least 32 characters |
| `CLIENT_IP_HEADER` | no | Header in which the hosting platform puts the visitor's address |

Set the last two together to give every visitor their own backend rate limit.
`.env.local.example` explains when that is safe.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm test` | All tests once (Vitest and Testing Library) |
| `npm run test:watch` | Tests on every change |
| `npx tsc --noEmit` | Type check |

## Structure

| Path | Content |
| --- | --- |
| `src/app` | Pages, layouts and the BFF routes in `src/app/api` |
| `src/features/auth` | Sign-in forms, session lookup and their schemas |
| `src/features/rooms` | The room: lobby, players, chat, rounds and end screens |
| `src/features/drawing` | The canvas and the store for the current drawing |
| `src/features/realtime` | WebSocket hook and message schemas |
| `src/features/admin` | Dashboards for word packs and bots |
| `src/components` | The map behind every page, the site header and shared UI elements |
| `src/styles` | Colours, type and motion (`tokens.css`) and the styles of the pages and the room |
| `src/lib` | Backend requests, error messages, cookies and environment |
| `src/test` | Test setup and helpers |

Tests sit next to the code they cover. `room-shell.tsx` puts the room together:
the server's snapshots decide what is shown, and strokes go straight to the
canvas without a React render.
