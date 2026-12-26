// These tests share the files in /contract with the Go tests, so that server and
// website cannot drift apart. The Go tests write what the server sends. What the
// website sends is written here, with: npx vitest run contract -u
import { readFileSync } from "node:fs";

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseRoomSocketMessage } from "@/features/realtime/protocol";
import { useRoomSocket } from "@/features/realtime/use-room-socket";
import type { RoomCode } from "@/features/rooms/room-code";
import { startGameResponseSchema } from "@/features/rooms/start-game";

vi.mock("@/lib/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_BACKEND_WS_URL: "ws://localhost:4000" },
}));

function contractPath(name: string): string {
  return `${process.cwd()}/../contract/${name}`;
}

function readContract(name: string): unknown {
  return JSON.parse(readFileSync(contractPath(name), "utf8"));
}

const views = readContract("server_messages.json") as Record<
  string,
  unknown[]
>;

/** Messages are stored as the values they contain, and text as a string. */
function asSent(message: unknown): string {
  return typeof message === "string" ? message : JSON.stringify(message);
}

class FakeSocket extends EventTarget {
  static OPEN = 1;
  static CLOSED = 3;
  static latest: FakeSocket | undefined;
  readyState = FakeSocket.OPEN;
  sent: string[] = [];

  constructor() {
    super();
    FakeSocket.latest = this;
  }

  close() {
    this.readyState = FakeSocket.CLOSED;
  }

  send(message: string) {
    this.sent.push(message);
  }
}

async function connect() {
  const rendered = renderHook(() =>
    useRoomSocket({ roomCode: "CONTRACT" as RoomCode }),
  );
  await waitFor(() => expect(FakeSocket.latest).toBeDefined());
  const socket = FakeSocket.latest!;
  act(() => {
    socket.dispatchEvent(new Event("open"));
  });
  const receive = (messages: unknown[]) =>
    act(() => {
      for (const message of messages) {
        socket.dispatchEvent(
          new MessageEvent("message", { data: asSent(message) }),
        );
      }
    });
  return { ...rendered, receive, socket };
}

describe("contract with the server", () => {
  beforeEach(() => {
    FakeSocket.latest = undefined;
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            websocket_ticket: {
              ticket: "ticket",
              room_code: "CONTRACT",
              expires_at: "2026-01-01T00:00:30Z",
              created_at: "2026-01-01T00:00:00Z",
            },
          },
          { status: 201 },
        ),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(Object.keys(views))("understands all that a %s receives", (view) => {
    for (const message of views[view]) {
      const event = parseRoomSocketMessage(asSent(message));
      expect(event, asSent(message)).not.toHaveProperty("reason");
      if (typeof message === "object" && message !== null) {
        expect(event.type).toBe((message as { type: string }).type);
      }
    }
  });

  it("covers every kind of message", () => {
    const kinds = Object.values(views)
      .flat()
      .map((message) => parseRoomSocketMessage(asSent(message)).type);

    expect([...new Set(kinds)].sort()).toEqual([
      "canvas_state",
      "draw_stroke",
      "drawer_word",
      "game_ended",
      "guess_result",
      "guesser_word",
      "legacy_text",
      "room_snapshot",
    ]);
  });

  it("follows a whole game", async () => {
    const { receive, result } = await connect();
    const messages = views.late_joiner;
    // The snapshot that ends the round comes just before this text.
    const end = messages.indexOf("Round1 has ended") - 1;

    receive(messages.slice(0, end));
    expect(result.current.strokeStore.getStrokes()).toHaveLength(2);
    expect(result.current.guesserWord?.word).toBe("o_");
    expect(result.current.guessResults).toHaveLength(1);

    receive(messages.slice(end));
    expect(result.current.strokeStore.getStrokes()).toHaveLength(0);
    expect(result.current.drawerWord).toBeNull();
    expect(result.current.gameEndedAt).not.toBeNull();
    expect(result.current.roomSnapshot?.game_state).toBe("completed");
    expect(
      result.current.roomSnapshot?.players.map((player) => player.total_score),
    ).toEqual([2, 2, 0, 0]);
    expect(result.current.status).toBe("connected");
  });

  it("understands the answer to starting a game", () => {
    const response = readContract("start_game_response.json");

    // Equal, not only valid: nothing that the server sends is ignored.
    expect(startGameResponseSchema.parse(response)).toEqual(response);
    expect(JSON.stringify(response)).not.toContain("castle");
  });

  it("sends what the server's tests expect", async () => {
    const { receive, result, socket } = await connect();
    receive(views.first_drawer.slice(0, 3));

    act(() => {
      result.current.sendChatMessage(" hello ");
      result.current.sendDrawStroke({
        from_x: 0.25,
        from_y: 0.5,
        to_x: 0.75,
        to_y: 1,
        color: "#111827",
        brush_size: 0.01,
      });
      result.current.leave();
    });

    const [chat, stroke, leave, ...others] = socket.sent.map((message) =>
      JSON.parse(message),
    );
    expect(others).toEqual([]);
    await expect(
      `${JSON.stringify({ chat, draw_stroke: stroke, leave }, null, 2)}\n`,
    ).toMatchFileSnapshot(contractPath("client_messages.json"));
  });
});
