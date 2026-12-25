import {
  act,
  renderHook,
  waitFor,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { DrawStroke } from "@/features/realtime/protocol";
import {
  createDrawStrokeMessage,
  useRoomSocket,
} from "@/features/realtime/use-room-socket";
import type { RoomCode } from "@/features/rooms/room-code";

vi.mock("@/lib/env/client", () => ({
  clientEnv: {
    NEXT_PUBLIC_BACKEND_WS_URL: "ws://localhost:4000",
  },
}));

const stroke: DrawStroke = {
  brush_size: 0.01,
  color: "#111827",
  from_x: 0,
  from_y: 0,
  to_x: 1,
  to_y: 1,
};

const hostId = "550e8400-e29b-41d4-a716-446655440000";

function snapshotMessage(roundNumber: number | null = null) {
  const active = roundNumber !== null;
  return {
    data: JSON.stringify({
      type: "room_snapshot",
      data: {
        version: 1,
        room_code: "ROOM01",
        game_state: active ? "started" : "idle",
        round_state: active ? "started" : "idle",
        host_id: hostId,
        players: [],
        game: active
          ? {
              id: "550e8400-e29b-41d4-a716-446655440002",
              word_pack_id: "550e8400-e29b-41d4-a716-446655440003",
              round_number: roundNumber,
              total_rounds: 3,
              drawer_id: hostId,
              round_started_at: `2026-07-09T10:0${roundNumber}:00Z`,
              round_ends_at: `2026-07-09T10:0${roundNumber}:20Z`,
            }
          : null,
        canvas: { revision: 0 },
        server_time: "2026-07-09T10:00:05Z",
      },
    }),
  };
}

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;

  readyState = MockWebSocket.OPEN;
  sentMessages: string[] = [];
  private listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }

  static instances: MockWebSocket[] = [];

  addEventListener(event: string, listener: (event: unknown) => void) {
    const listeners = this.listeners.get(event) ?? [];
    listeners.push(listener);
    this.listeners.set(event, listeners);
  }

  close() {
    this.readyState = WebSocket.CLOSED;
  }

  send(message: string) {
    this.sentMessages.push(message);
  }

  emit(event: string, payload: unknown = {}) {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(payload);
    }
  }
}

describe("useRoomSocket drawing support", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            websocket_ticket: {
              ticket: "ticket-123",
              room_code: "ROOM01",
              expires_at: "2026-07-07T10:00:30Z",
              created_at: "2026-07-07T10:00:00Z",
            },
          },
          {
            status: 201,
          },
        ),
      ),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("creates backend draw_stroke envelopes", () => {
    expect(JSON.parse(createDrawStrokeMessage(stroke))).toEqual({
      type: "draw_stroke",
      data: stroke,
    });
  });

  it("sends draw strokes over an open socket", async () => {
    const { result } = renderHook(() =>
      useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
    );

    await waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    act(() => {
      MockWebSocket.instances[0].emit("open");
    });

    await waitFor(() => {
      expect(result.current.status).toBe("connected");
    });

    expect(result.current.sendDrawStroke(stroke)).toBe(true);
    expect(MockWebSocket.instances[0].sentMessages).toEqual([
      createDrawStrokeMessage(stroke),
    ]);
  });

  it("stores incoming draw strokes separately from chat messages", async () => {
    const { result } = renderHook(() =>
      useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
    );

    await waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    act(() => {
      MockWebSocket.instances[0].emit("message", {
        data: createDrawStrokeMessage(stroke),
      });
    });

    await waitFor(() => {
      expect(result.current.strokeStore.getStrokes()).toEqual([stroke]);
    });
    expect(result.current.messages).toEqual([]);
  });

  it("stores the latest authoritative room snapshot", async () => {
    const { result } = renderHook(() =>
      useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
    );
    const snapshot = {
      version: 1,
      room_code: "ROOM01",
      game_state: "idle",
      round_state: "idle",
      host_id: "550e8400-e29b-41d4-a716-446655440000",
      players: [
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          type: "user",
          display_name: "Aragorn",
          score: 0,
          is_connected: true,
        },
      ],
      game: null,
      canvas: {
        revision: 0,
      },
      server_time: "2026-07-09T10:00:05Z",
    };

    await waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    act(() => {
      MockWebSocket.instances[0].emit("message", {
        data: JSON.stringify({
          type: "room_snapshot",
          data: snapshot,
        }),
      });
    });

    await waitFor(() => {
      expect(result.current.roomSnapshot).toEqual(snapshot);
    });
  });

  it("stores the private drawer word", async () => {
    const { result } = renderHook(() =>
      useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
    );

    await waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    act(() => {
      MockWebSocket.instances[0].emit("message", {
        data: JSON.stringify({
          type: "drawer_word",
          data: {
            word: "Gandalf",
            round_number: 1,
          },
        }),
      });
    });

    await waitFor(() => {
      expect(result.current.drawerWord).toEqual({
        word: "Gandalf",
        round_number: 1,
      });
    });
  });

  it("stores the masked word broadcast to guessers", async () => {
    const { result } = renderHook(() =>
      useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
    );

    await waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    act(() => {
      MockWebSocket.instances[0].emit("message", {
        data: JSON.stringify({
          type: "guesser_word",
          data: {
            word: "_ A _ _ A _ _",
            round_number: 1,
          },
        }),
      });
    });

    await waitFor(() => {
      expect(result.current.guesserWord).toEqual({
        word: "_ A _ _ A _ _",
        round_number: 1,
      });
    });
  });

  it("marks the game ended while preserving the announcement message", async () => {
    const { result } = renderHook(() =>
      useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
    );

    await waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    act(() => {
      MockWebSocket.instances[0].emit("message", {
        data: "Game has ended",
      });
    });

    await waitFor(() => {
      expect(result.current.gameEndedAt).not.toBeNull();
    });
    expect(result.current.messages).toEqual([
      {
        id: 1,
        text: "Game has ended",
      },
    ]);
  });

  it("ignores events emitted by a stale socket after reconnecting", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);

    const { result } = renderHook(() =>
      useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
    );

    await vi.waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    const firstSocket = MockWebSocket.instances[0];

    act(() => {
      firstSocket.emit("close");
      vi.advanceTimersByTime(1_000);
    });

    await vi.waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(2);
    });

    const currentSocket = MockWebSocket.instances[1];

    act(() => {
      currentSocket.emit("open");
      firstSocket.emit("message", {
        data: "Message from stale socket",
      });
      firstSocket.emit("close");
    });

    expect(result.current.status).toBe("connected");
    expect(result.current.messages).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it("resets the retry count after a replacement socket connects", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);

    const { result } = renderHook(() =>
      useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
    );

    await vi.waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    act(() => {
      MockWebSocket.instances[0].emit("close");
      vi.advanceTimersByTime(1_000);
    });

    await vi.waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(2);
    });

    act(() => {
      MockWebSocket.instances[1].emit("open");
    });

    expect(result.current.status).toBe("connected");
    expect(result.current.retryAttempt).toBe(1);

    act(() => {
      MockWebSocket.instances[1].emit("message", snapshotMessage());
    });

    expect(result.current.retryAttempt).toBe(0);
    expect(result.current.errorMessage).toBeUndefined();
  });

  it("does not reconnect after the hook unmounts", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);

    const { unmount } = renderHook(() =>
      useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
    );

    await vi.waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    act(() => {
      MockWebSocket.instances[0].emit("close");
    });

    unmount();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it("pauses retries while offline and reconnects when online", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    let online = true;
    vi.spyOn(window.navigator, "onLine", "get").mockImplementation(
      () => online,
    );

    const { result } = renderHook(() =>
      useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
    );

    await vi.waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    online = false;
    act(() => {
      window.dispatchEvent(new Event("offline"));
      MockWebSocket.instances[0].emit("close");
      vi.advanceTimersByTime(10_000);
    });

    expect(result.current.status).toBe("reconnecting");
    expect(result.current.retryAttempt).toBe(0);
    expect(MockWebSocket.instances).toHaveLength(1);

    online = true;
    act(() => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("online"));
    });

    await vi.waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(2);
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("useRoomSocket connection lifecycle", () => {
  let online = true;

  beforeEach(() => {
    online = true;
    MockWebSocket.instances = [];
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.spyOn(window.navigator, "onLine", "get").mockImplementation(
      () => online,
    );
    vi.stubGlobal("WebSocket", MockWebSocket);
    vi.stubGlobal("fetch", vi.fn(async () => ticketResponse()));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function ticketResponse() {
    return Response.json(
      {
        websocket_ticket: {
          ticket: "ticket-123",
          room_code: "ROOM01",
          expires_at: "2026-07-07T10:00:30Z",
          created_at: "2026-07-07T10:00:00Z",
        },
      },
      { status: 201 },
    );
  }

  async function advance(milliseconds: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(milliseconds);
    });
  }

  async function renderRoom({ principalId }: { principalId?: string } = {}) {
    const rendered = renderHook(
      ({ roomCode }) =>
        useRoomSocket({ principalId, roomCode: roomCode as RoomCode }),
      { initialProps: { roomCode: "ROOM01" } },
    );
    await advance(0);
    return rendered;
  }

  function latestSocket() {
    return MockWebSocket.instances[MockWebSocket.instances.length - 1];
  }

  function emit(event: string, payload?: unknown) {
    act(() => latestSocket().emit(event, payload));
  }

  function browserGoes(event: "offline" | "online") {
    online = event === "online";
    act(() => {
      window.dispatchEvent(new Event(event));
    });
  }

  it.each([
    [4001, "session_replaced", true],
    [4002, "room_full", true],
    [4003, "player_quit", false],
    [4004, "room_closed", false],
  ])(
    "does not reconnect by itself after close code %i",
    async (code, failureReason, canReconnect) => {
      const { result } = await renderRoom();

      emit("open");
      emit("close", { code });
      browserGoes("offline");
      browserGoes("online");
      await advance(60_000);

      expect(MockWebSocket.instances).toHaveLength(1);
      expect(result.current).toMatchObject({
        canReconnect,
        failureReason,
        status: "failed",
      });
      expect(result.current.errorMessage).toBeTruthy();
    },
  );

  it.each([1006, 1012, 4008])(
    "reconnects after close code %i",
    async (code) => {
      await renderRoom();

      emit("close", { code });
      await advance(1_000);

      expect(MockWebSocket.instances).toHaveLength(2);
    },
  );

  it("connects again when the player asks for it", async () => {
    const { result } = await renderRoom();
    emit("close", { code: 4001 });

    act(() => result.current.reconnect());
    await advance(0);
    act(() => result.current.reconnect());
    await advance(0);

    expect(MockWebSocket.instances).toHaveLength(2);
    emit("open");
    emit("message", snapshotMessage());
    expect(result.current).toMatchObject({
      canReconnect: false,
      errorMessage: undefined,
      failureReason: null,
      status: "connected",
    });
  });

  it("gives up when sockets open but never deliver a snapshot", async () => {
    const { result } = await renderRoom();

    for (const delay of [1_000, 2_000, 4_000]) {
      emit("open");
      emit("close", { code: 1006 });
      await advance(delay);
    }
    emit("open");
    emit("close", { code: 1006 });
    await advance(60_000);

    expect(MockWebSocket.instances).toHaveLength(4);
    expect(result.current).toMatchObject({
      canReconnect: true,
      failureReason: "connection_lost",
      status: "failed",
    });
  });

  it("replaces a socket that sends no valid snapshot within 10 seconds", async () => {
    const { result } = await renderRoom();
    emit("open");
    emit("message", { data: '{"type":"room_snapshot","data":{}}' });

    await advance(9_999);
    expect(result.current.status).toBe("connected");
    await advance(1);
    expect(result.current.status).toBe("reconnecting");
    expect(MockWebSocket.instances[0].readyState).toBe(WebSocket.CLOSED);

    await advance(1_000);
    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it("keeps a socket that delivered its snapshot", async () => {
    const { result } = await renderRoom();
    emit("open");
    emit("message", snapshotMessage());

    await advance(60_000);

    expect(MockWebSocket.instances).toHaveLength(1);
    expect(result.current.status).toBe("connected");
  });

  it("shows a surviving socket as connected once the browser is online", async () => {
    const { result } = await renderRoom();
    emit("open");
    emit("message", snapshotMessage());

    browserGoes("offline");
    expect(result.current.status).toBe("reconnecting");
    browserGoes("online");

    expect(result.current.status).toBe("connected");
    expect(result.current.errorMessage).toBeUndefined();
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it("replaces a socket that did not survive being offline", async () => {
    await renderRoom();
    emit("open");
    emit("message", snapshotMessage());

    browserGoes("offline");
    latestSocket().readyState = 2;
    browserGoes("online");
    await advance(0);

    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it.each([
    [401, "unauthorized"],
    [403, "forbidden"],
    [409, "room_unavailable"],
  ])(
    "stops when the ticket is refused with %i",
    async (status, failureReason) => {
      vi.mocked(fetch).mockResolvedValue(new Response(null, { status }));

      const { result } = await renderRoom();
      await advance(60_000);

      expect(fetch).toHaveBeenCalledOnce();
      expect(result.current).toMatchObject({
        canReconnect: false,
        failureReason,
        status: "failed",
      });
    },
  );

  it.each([429, 502])("retries when the ticket fails with %i", async (status) => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status }));

    await renderRoom();
    await advance(1_000);

    expect(MockWebSocket.instances).toHaveLength(1);
  });

  const refuseTicket = (
    status: number,
    body: Record<string, unknown> = {},
  ) =>
    vi
      .mocked(fetch)
      .mockImplementation(async () =>
        Response.json({ message: "the reason", status, ...body }, { status }),
      );

  it.each([
    [429, { code: "room_limit" }],
    [503, { code: "server_full" }],
    [429, { code: "rate_limited", retryAfterSeconds: 90 }],
  ])("leaves it to the player to try again after %i %j", async (status, body) => {
    refuseTicket(status, body);

    const { result } = await renderRoom();
    await advance(120_000);

    expect(fetch).toHaveBeenCalledOnce();
    expect(result.current).toMatchObject({
      canReconnect: true,
      errorMessage: "the reason",
      failureReason: "try_later",
      status: "failed",
    });
  });

  it("waits as long as the rate limit asks for", async () => {
    refuseTicket(429, { code: "rate_limited", retryAfterSeconds: 5 });

    const { result } = await renderRoom();
    expect(result.current).toMatchObject({
      errorMessage: "the reason",
      status: "reconnecting",
    });
    await advance(4_999);
    expect(fetch).toHaveBeenCalledOnce();
    await advance(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  describe("while the server restarts", () => {
    async function restartServer(roundNumber: number | null = null) {
      const rendered = await renderRoom();
      emit("open");
      emit("message", snapshotMessage(roundNumber));
      vi.mocked(fetch).mockClear();
      emit("close", { code: 1012 });
      return rendered;
    }

    it.each([502, 503, 504])(
      "keeps trying for over a minute when tickets fail with %i",
      async (status) => {
        const { result } = await restartServer();
        refuseTicket(status, { code: "server_error" });

        await advance(60_000);
        expect(result.current).toMatchObject({
          errorMessage: expect.stringContaining("restarting"),
          status: "reconnecting",
        });
        expect(vi.mocked(fetch).mock.calls.length).toBeLessThan(12);

        vi.mocked(fetch).mockImplementation(async () => ticketResponse());
        await advance(8_000);
        expect(MockWebSocket.instances).toHaveLength(2);
        emit("open");
        emit("message", snapshotMessage());
        expect(result.current).toMatchObject({
          errorMessage: undefined,
          retryAttempt: 0,
          status: "connected",
        });
      },
    );

    it("falls back to the button in the end", async () => {
      const { result } = await restartServer();
      refuseTicket(502, { code: "server_error" });

      await advance(90_000);
      expect(result.current).toMatchObject({
        canReconnect: true,
        errorMessage: expect.stringContaining("not back yet"),
        failureReason: "connection_lost",
        status: "failed",
      });

      const requests = vi.mocked(fetch).mock.calls.length;
      await advance(120_000);
      expect(fetch).toHaveBeenCalledTimes(requests);
    });

    it("also waits when only the ticket tells about the restart", async () => {
      refuseTicket(503, { code: "server_restarting" });

      const { result } = await renderRoom();
      await advance(60_000);

      expect(result.current.status).toBe("reconnecting");
    });

    it("gives up early on an ordinary outage after the restart", async () => {
      const { result } = await restartServer();
      await advance(1_000);
      emit("open");
      emit("message", snapshotMessage());

      refuseTicket(502, { code: "server_error" });
      emit("close", { code: 1006 });
      await advance(10_000);

      expect(result.current.status).toBe("failed");
    });

    it.each([
      ["a running game", 1, "game_interrupted"],
      ["the lobby", null, "room_unavailable"],
    ])(
      "knows whether it interrupted %s",
      async (_name, roundNumber, failureReason) => {
        const { result } = await restartServer(roundNumber);
        refuseTicket(502, { code: "server_error" });
        await advance(20_000);

        refuseTicket(409, { code: "conflict" });
        await advance(8_000);

        expect(result.current).toMatchObject({
          canReconnect: false,
          failureReason,
          status: "failed",
        });
      },
    );

    it("forgets the interrupted game once the room is back", async () => {
      const { result } = await restartServer(1);
      await advance(1_000);
      emit("open");
      emit("message", snapshotMessage(1));

      refuseTicket(409, { code: "conflict" });
      emit("close", { code: 1006 });
      await advance(1_000);

      expect(result.current.failureReason).toBe("room_unavailable");
    });
  });

  it("ignores unknown messages and warns only in development", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { result } = await renderRoom();
    emit("open");

    emit("message", { data: '{"type":"from_the_future","data":"castle"}' });
    expect(warn).not.toHaveBeenCalled();

    vi.stubEnv("NODE_ENV", "development");
    emit("message", { data: '{"type":"from_the_future","data":"castle"}' });
    emit("message", { data: "{" });
    emit("message", { data: new ArrayBuffer(1) });

    expect(warn).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls.flat().join()).not.toContain("castle");
    expect(result.current.status).toBe("connected");
  });

  it("forgets everything from the previous room", async () => {
    const { rerender, result } = await renderRoom();
    emit("open");
    emit("message", snapshotMessage());
    emit("message", { data: "hello from the first room" });

    rerender({ roomCode: "ROOM02" });
    await advance(0);

    expect(result.current.messages).toEqual([]);
    expect(result.current.roomSnapshot).toBeNull();
    expect(result.current.hasReceivedSnapshot).toBe(false);
    expect(latestSocket().url).toContain("ROOM02");
  });

  describe("leaving", () => {
    const quit = JSON.stringify({ type: "chat_message", data: "/quit" });

    it("gives up the seat without showing an error or reconnecting", async () => {
      const { result } = await renderRoom();
      const socket = latestSocket();
      emit("open");
      emit("message", snapshotMessage());

      act(() => result.current.leave());
      expect(socket.sentMessages).toEqual([quit]);
      act(() => socket.emit("close", { code: 4003 }));
      browserGoes("offline");
      browserGoes("online");
      await advance(60_000);

      expect(result.current).toMatchObject({
        errorMessage: undefined,
        failureReason: null,
        status: "closed",
      });
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    it("does not connect after leaving while waiting for a ticket", async () => {
      const { result } = renderHook(() =>
        useRoomSocket({ roomCode: "ROOM01" as RoomCode }),
      );
      act(() => result.current.leave());
      await advance(60_000);

      expect(MockWebSocket.instances).toHaveLength(0);
      expect(result.current.status).toBe("closed");
    });

    it("keeps the seat when the page goes away or the connection drops", async () => {
      const { unmount } = await renderRoom();
      const first = latestSocket();
      emit("open");
      emit("message", snapshotMessage());
      emit("close", { code: 1006 });
      await advance(2_000);
      const second = latestSocket();
      expect(second).not.toBe(first);
      emit("open");
      window.dispatchEvent(new Event("pagehide"));
      unmount();

      expect([...first.sentMessages, ...second.sentMessages]).toEqual([]);
    });
  });

  describe("canvas_state", () => {
    function canvasMessage(roundNumber: number, strokes: DrawStroke[]) {
      return {
        data: JSON.stringify({
          type: "canvas_state",
          data: { round_number: roundNumber, strokes },
        }),
      };
    }
    const redStroke = { ...stroke, color: "#ef4444" };

    it("replaces the strokes", async () => {
      const { result } = await renderRoom();
      emit("message", snapshotMessage(1));
      emit("message", { data: createDrawStrokeMessage(stroke) });
      const before = result.current;
      expect(before.strokeStore.getStrokes()).toEqual([stroke]);

      emit("message", canvasMessage(1, [redStroke, redStroke]));

      expect(result.current).toBe(before);
      expect(result.current.strokeStore.getStrokes()).toEqual([
        redStroke,
        redStroke,
      ]);
    });

    it("takes a full drawing in one step, with room to spare", async () => {
      const { result } = await renderRoom();
      emit("message", snapshotMessage(1));
      const onChange = vi.fn();
      result.current.strokeStore.subscribe(onChange);
      // The server keeps up to 4000 strokes per round.
      const drawing = Array.from({ length: 8_000 }, (_, index) => ({
        ...stroke,
        from_x: index / 8_000,
      }));

      emit("message", canvasMessage(1, drawing));

      expect(result.current.strokeStore.getStrokes()).toEqual(drawing);
      expect(onChange).toHaveBeenCalledExactlyOnceWith({ type: "replace" });
    });

    it("survives a snapshot of the same round that arrives later", async () => {
      const { result } = await renderRoom();

      emit("message", canvasMessage(2, [redStroke]));
      emit("message", snapshotMessage(2));
      expect(result.current.strokeStore.getStrokes()).toHaveLength(1);

      emit("message", snapshotMessage(3));
      expect(result.current.strokeStore.getStrokes()).toEqual([]);
    });

    it("clears lobby practice when the first round starts", async () => {
      const { result } = await renderRoom({ principalId: hostId });
      emit("message", snapshotMessage());
      result.current.strokeStore.append(stroke);
      emit("message", snapshotMessage());
      expect(result.current.strokeStore.getStrokes()).toEqual([stroke]);

      emit("message", snapshotMessage(1));
      expect(result.current.strokeStore.getStrokes()).toEqual([]);
    });

    it("ignores the canvas of an earlier round", async () => {
      const { result } = await renderRoom();
      emit("message", snapshotMessage(2));

      emit("message", canvasMessage(1, [redStroke]));

      expect(result.current.strokeStore.getStrokes()).toEqual([]);
    });

    it("ignores the drawer's own strokes when the server echoes them", async () => {
      const { result } = await renderRoom({ principalId: hostId });
      emit("message", snapshotMessage(1));
      emit("message", { data: createDrawStrokeMessage(stroke) });

      expect(result.current.strokeStore.getStrokes()).toEqual([]);
    });
  });
});
