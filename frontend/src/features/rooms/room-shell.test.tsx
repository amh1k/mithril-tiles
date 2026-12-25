import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { Principal } from "@/features/auth/schemas";
import type { RealtimeRoomSnapshot } from "@/features/realtime/protocol";
import { createStrokeStore } from "@/features/drawing/stroke-store";
import type {
  RoomSocketFailureReason,
  RoomSocketStatus,
} from "@/features/realtime/use-room-socket";
import type { RoomCode } from "@/features/rooms/room-code";
import { renderWithQueryClient } from "@/test/render-with-query-client";
import { RoomShell } from "./room-shell";

const useRoomSocketMock = vi.hoisted(() => vi.fn());
const fetchMock = vi.hoisted(() => vi.fn());
const drawingCanvasMock = vi.hoisted(() => vi.fn());

vi.mock("@/features/realtime/use-room-socket", () => ({
  useRoomSocket: useRoomSocketMock,
}));

vi.mock("@/features/drawing/drawing-canvas", () => ({
  CANVAS_PARCHMENT_COLOR: "#f7edd2",
  DrawingCanvas: drawingCanvasMock,
  paintStrokes: vi.fn(),
}));

vi.stubGlobal("fetch", fetchMock);

const principal: Principal = {
  type: "guest",
  id: "550e8400-e29b-41d4-a716-446655440000",
  display_name: "Player One",
};

function renderRoomShell({
  canReconnect = false,
  drawerWord = null,
  errorMessage,
  failureReason = null,
  finalScoresResponse = { json: async () => ({}), ok: false },
  gameEndedAt = null,
  guessResults = [],
  hasReceivedSnapshot,
  leave = vi.fn(),
  messages = [],
  participantPrincipalResponses = [],
  reconnect = vi.fn(),
  roomSnapshot = null,
  sendChatMessage = vi.fn(),
  sendDrawStroke = vi.fn(),
  startGameResponse,
  status = "connected",
  wordPacksResponse = () => ({
    json: async () => ({ word_packs: wordPacks }),
    ok: true,
  }),
}: {
  canReconnect?: boolean;
  drawerWord?: {
    word: string;
    round_number: number;
  } | null;
  errorMessage?: string;
  failureReason?: RoomSocketFailureReason | null;
  finalScoresResponse?: unknown;
  gameEndedAt?: number | null;
  guessResults?: Array<{
    id: number;
    result: {
      display_name: string;
      participant_id: string;
      points_awarded: number;
    };
  }>;
  hasReceivedSnapshot?: boolean;
  leave?: () => void;
  messages?: Array<{ id: number; text: string }>;
  participantPrincipalResponses?: unknown[];
  reconnect?: () => void;
  roomSnapshot?: RealtimeRoomSnapshot | null;
  sendChatMessage?: ReturnType<typeof vi.fn>;
  sendDrawStroke?: ReturnType<typeof vi.fn>;
  startGameResponse?: unknown;
  status?: RoomSocketStatus;
  wordPacksResponse?: () => unknown;
} = {}) {
  routeFetch({
    finalScoresResponse,
    participantPrincipalResponses,
    startGameResponse,
    wordPacksResponse,
  });

  useRoomSocketMock.mockReturnValue({
    canReconnect,
    drawerWord,
    errorMessage,
    failureReason,
    gameEndedAt,
    guessResults,
    guesserWord: null,
    hasReceivedSnapshot,
    leave,
    messages,
    reconnect,
    retryAttempt: 0,
    roomSnapshot,
    sendChatMessage,
    sendDrawStroke,
    status,
    strokeStore: createStrokeStore(),
  });
  drawingCanvasMock.mockImplementation(() => (
    <div data-testid="drawing-canvas" />
  ));

  const view = renderWithQueryClient(
    <RoomShell principal={principal} roomCode={"ROOM01" as RoomCode} />,
  );

  return {
    rerender: view.rerender,
    sendChatMessage,
    sendDrawStroke,
  };
}

describe("RoomShell", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("renders room context and received chat messages", async () => {
    renderRoomShell({
      messages: [
        {
          id: 1,
          text: "Welcome, Player One!\n",
        },
        {
          id: 2,
          text: "[Player Two]: hello\n",
        },
      ],
      status: "connected",
    });

    await waitForWordPacks();

    expect(screen.getByText("ROOM01")).toBeInTheDocument();
    expect(screen.getByText("Game lobby")).toBeInTheDocument();
    expect(
      screen.getByText("Welcome, Player One!"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Player Two:").closest("p"),
    ).toHaveTextContent("Player Two: hello");
  });

  it("renders authoritative room state received through the socket", async () => {
    renderRoomShell({
      roomSnapshot: {
        version: 1,
        room_code: "ROOM01",
        game_state: "started",
        round_state: "started",
        host_id: principal.id,
        players: [
          {
            id: principal.id,
            type: "guest",
            display_name: principal.display_name,
            score: 2,
            is_connected: true,
          },
          {
            id: "550e8400-e29b-41d4-a716-446655440001",
            type: "guest",
            display_name: "Player Two",
            score: 1,
            is_connected: true,
          },
        ],
        game: {
          id: "550e8400-e29b-41d4-a716-446655440002",
          word_pack_id: "550e8400-e29b-41d4-a716-446655440001",
          round_number: 1,
          total_rounds: 2,
          drawer_id: principal.id,
          round_started_at: "2026-07-09T10:00:00Z",
          round_ends_at: "2026-07-09T10:00:20Z",
        },
        canvas: {
          revision: 0,
        },
        server_time: "2026-07-09T10:00:05Z",
      },
    });

    expect(await screen.findByText("Game in progress")).toBeInTheDocument();
    expect(screen.getAllByText(/Round 1 of 2/).length).toBeGreaterThan(0);
    expect(screen.getByText("Player Two")).toBeInTheDocument();
  });

  it("copies the room code from the lobby header", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderRoomShell();

    await waitForWordPacks();
    await user.click(screen.getByRole("button", { name: /Copy code/ }));

    expect(writeText).toHaveBeenCalledWith("ROOM01");
    expect(
      screen.getByRole("button", { name: /Copied/ }),
    ).toBeInTheDocument();
  });

  it("keeps chat messages inside a scrollable panel", async () => {
    renderRoomShell({
      messages: Array.from({ length: 40 }, (_, index) => ({
        id: index + 1,
        text: `message ${index + 1}`,
      })),
      status: "connected",
    });

    await waitForWordPacks();

    expect(screen.getByTestId("chat-message-list")).toHaveClass(
      "overflow-y-auto",
    );
    expect(screen.getByText("message 40")).toBeInTheDocument();
  });

  it("lets players choose a drawing color", async () => {
    const user = userEvent.setup();
    renderRoomShell({
      roomSnapshot: activeRoundSnapshot({ drawerId: principal.id }),
    });
    await screen.findByText("Your turn to draw");

    const black = screen.getByRole("radio", { name: "Black" });
    const red = screen.getByRole("radio", { name: "Red" });

    expect(black).toHaveAttribute("aria-checked", "true");

    await user.click(red);

    expect(red).toHaveAttribute("aria-checked", "true");
    expect(black).toHaveAttribute("aria-checked", "false");
  });

  it("lets players choose the eraser tool", async () => {
    const user = userEvent.setup();
    renderRoomShell({
      roomSnapshot: activeRoundSnapshot({ drawerId: principal.id }),
    });
    await screen.findByText("Your turn to draw");

    const black = screen.getByRole("radio", { name: "Black" });
    const eraser = screen.getByRole("radio", { name: "Eraser" });

    await user.click(eraser);

    expect(eraser).toHaveAttribute("aria-checked", "true");
    expect(black).toHaveAttribute("aria-checked", "false");
  });

  it("lets players choose a brush size for drawing and erasing", async () => {
    const user = userEvent.setup();
    renderRoomShell({
      roomSnapshot: activeRoundSnapshot({ drawerId: principal.id }),
    });
    await screen.findByText("Your turn to draw");

    const mediumBrush = screen.getByRole("radio", { name: "Medium brush" });
    const broadBrush = screen.getByRole("radio", { name: "Broad brush" });

    expect(mediumBrush).toHaveAttribute("aria-checked", "true");

    await user.click(broadBrush);

    expect(broadBrush).toHaveAttribute("aria-checked", "true");
    expect(mediumBrush).toHaveAttribute("aria-checked", "false");
    expect(drawingCanvasMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ brushSize: 0.032 }),
      undefined,
    );
  });

  it("sends chat messages through the room socket", async () => {
    const user = userEvent.setup();
    const sendChatMessage = vi.fn(() => true);
    renderRoomShell({ sendChatMessage, status: "connected" });

    await waitForWordPacks();

    const input = screen.getByLabelText("Chat message");
    await user.type(input, "hello room");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(sendChatMessage).toHaveBeenCalledWith("hello room");
    expect(input).toHaveValue("");
  });

  it("keeps the drafted message when sending fails", async () => {
    const user = userEvent.setup();
    const sendChatMessage = vi.fn(() => false);
    renderRoomShell({ sendChatMessage, status: "connected" });

    await waitForWordPacks();

    const input = screen.getByLabelText("Chat message");
    await user.type(input, "still pending");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(sendChatMessage).toHaveBeenCalledWith("still pending");
    expect(input).toHaveValue("still pending");
  });

  it("disables chat while the socket is disconnected", async () => {
    renderRoomShell({ status: "connecting" });

    await waitForWordPacks();

    expect(screen.getByLabelText("Chat message")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Send message" }),
    ).toBeDisabled();
  });

  it("shows socket failure messages", async () => {
    renderRoomShell({
      errorMessage: "The realtime ticket request was rejected.",
      status: "failed",
    });

    await waitForWordPacks();

    expect(
      screen.getByText("The realtime ticket request was rejected."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("You are out of the room"),
    ).toBeInTheDocument();
  });

  it("explains why joining failed and offers a manual reconnect", async () => {
    const user = userEvent.setup();
    const reconnect = vi.fn();
    renderRoomShell({
      canReconnect: true,
      errorMessage: "This room is full.",
      hasReceivedSnapshot: false,
      reconnect,
      status: "failed",
    });

    expect(screen.getByRole("alert")).toHaveTextContent("This room is full.");
    await user.click(screen.getByRole("button", { name: "Reconnect" }));

    expect(reconnect).toHaveBeenCalledOnce();
  });

  it("offers a reconnect in the room only when it can help", async () => {
    renderRoomShell({
      canReconnect: false,
      errorMessage: "You left this room.",
      hasReceivedSnapshot: true,
      status: "failed",
    });

    await waitForWordPacks();

    expect(screen.getByText("You left this room.")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reconnect" }),
    ).not.toBeInTheDocument();
  });

  it("shows reconnect progress without enabling chat", async () => {
    renderRoomShell({
      errorMessage: "The realtime connection closed unexpectedly.",
      status: "reconnecting",
    });

    await waitForWordPacks();

    expect(
      screen.getByText("Connection lost"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Chat message")).toBeDisabled();
  });

  it("shows ranked final scores and provides an exit route", async () => {
    renderRoomShell({
      finalScoresResponse: {
        json: async () => ({
          game_final_scores: [
            {
              created_at: "2026-07-07T00:00:00Z",
              final_rank: 1,
              final_score: 120,
              game_id: "550e8400-e29b-41d4-a716-446655440010",
              id: "550e8400-e29b-41d4-a716-446655440021",
              is_winner: true,
              participant_id: "550e8400-e29b-41d4-a716-446655440011",
            },
            {
              created_at: "2026-07-07T00:00:00Z",
              final_rank: 2,
              final_score: 80,
              game_id: "550e8400-e29b-41d4-a716-446655440010",
              id: "550e8400-e29b-41d4-a716-446655440022",
              is_winner: false,
              participant_id: "550e8400-e29b-41d4-a716-446655440012",
            },
          ],
        }),
        ok: true,
      },
      roomSnapshot: {
        ...activeRoundSnapshot({ drawerId: playerTwoId }),
        game_state: "completed",
        host_id: playerTwoId,
        round_state: "idle",
      },
      participantPrincipalResponses: [
        {
          json: async () => ({
            principal: {
              type: "guest",
              id: "550e8400-e29b-41d4-a716-446655440000",
              display_name: "Aragorn",
            },
          }),
          ok: true,
        },
        {
          json: async () => ({
            principal: {
              type: "user",
              id: "550e8400-e29b-41d4-a716-446655440001",
              display_name: "Legolas",
            },
          }),
          ok: true,
        },
      ],
    });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    // The name in the room wins over the name saved with the scores.
    expect(screen.getByText("You win")).toBeInTheDocument();
    expect(
      within(screen.getByRole("dialog")).getByText("You"),
    ).toBeInTheDocument();
    expect(screen.getByText("Legolas")).toBeInTheDocument();
    expect(screen.getByText("120")).toBeInTheDocument();
    expect(screen.getByText("Winner")).toBeInTheDocument();

    expect(
      screen.getByRole("link", { name: "Choose another room" }),
    ).toHaveAttribute("href", "/");
  });

  it.each([
    ["the old text message", { gameEndedAt: 1 }],
    [
      "a refused reconnect after missing the end",
      { failureReason: "room_unavailable", status: "failed" },
    ],
  ] as const)("shows the final scores after %s", async (_name, signs) => {
    renderRoomShell({
      ...signs,
      finalScoresResponse: {
        json: async () => ({ game_final_scores: [] }),
        ok: true,
      },
      roomSnapshot: activeRoundSnapshot({ drawerId: playerTwoId }),
    });

    expect(await screen.findByText("No final scores")).toBeInTheDocument();
  });

  it.each([
    ["the old text message", { gameEndedAt: 1 }],
    [
      "a refused reconnect",
      { failureReason: "room_unavailable", status: "failed" },
    ],
  ] as const)("trusts an abandoned snapshot over %s", async (_name, signs) => {
    renderRoomShell({
      ...signs,
      roomSnapshot: {
        ...activeRoundSnapshot({ drawerId: playerTwoId }),
        game_state: "abandoned",
        round_state: "idle",
      },
    });

    expect(
      await screen.findByRole("dialog", { name: "Game abandoned" }),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("final-scores"),
      expect.anything(),
    );
  });

  it("shows a game that a restart interrupted as abandoned", async () => {
    renderRoomShell({
      failureReason: "game_interrupted",
      finalScoresResponse: {
        json: async () => ({ game_final_scores: [] }),
        ok: true,
      },
      roomSnapshot: activeRoundSnapshot({ drawerId: playerTwoId }),
      status: "failed",
    });

    expect(
      await screen.findByRole("dialog", { name: "Game abandoned" }),
    ).toHaveTextContent("the server restarted");
  });

  it("shows the final scores of a game that finished before a restart", async () => {
    renderRoomShell({
      failureReason: "game_interrupted",
      finalScoresResponse: {
        json: async () => ({
          game_final_scores: [
            {
              created_at: "2026-07-07T00:00:00Z",
              final_rank: 1,
              final_score: 120,
              game_id: "550e8400-e29b-41d4-a716-446655440002",
              id: "550e8400-e29b-41d4-a716-446655440009",
              is_winner: true,
              participant_id: playerTwoId,
            },
          ],
        }),
        ok: true,
      },
      roomSnapshot: activeRoundSnapshot({ drawerId: playerTwoId }),
      status: "failed",
    });

    expect(await screen.findByText("Winner")).toBeInTheDocument();
    expect(screen.queryByText("Game abandoned")).not.toBeInTheDocument();
  });

  it("gives up the seat through the links of the end screen", async () => {
    const user = userEvent.setup();
    const leave = vi.fn();
    window.history.replaceState(null, "", "/room/ROOM01");
    // jsdom cannot follow links.
    const stay = (event: Event) => event.preventDefault();
    window.addEventListener("click", stay);
    renderRoomShell({
      leave,
      roomSnapshot: {
        ...activeRoundSnapshot({ drawerId: playerTwoId }),
        game_state: "abandoned",
        round_state: "idle",
      },
    });

    await user.click(
      await screen.findByRole("link", { name: "Choose another room" }),
    );
    window.removeEventListener("click", stay);
    window.history.replaceState(null, "", "/");

    expect(leave).toHaveBeenCalledOnce();
  });

  it("shows a running game to a host whose word pack is no longer offered", async () => {
    renderRoomShell({
      roomSnapshot: {
        ...activeRoundSnapshot({ drawerId: playerTwoId }),
        game: {
          ...activeRoundSnapshot({ drawerId: playerTwoId }).game!,
          word_pack_id: "550e8400-e29b-41d4-a716-446655440099",
        },
      },
    });

    expect(await screen.findByText("Game in progress")).toBeInTheDocument();
    expect(
      screen.queryByText("Word pack"),
    ).not.toBeInTheDocument();
  });

  it("loads word packs for the room", async () => {
    renderRoomShell();

    expect(fetchMock).toHaveBeenCalledWith("/api/word-packs", {
      cache: "no-store",
      method: "GET",
      signal: expect.any(AbortSignal),
    });
    expect(await screen.findByText("Word pack")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Fantasy Pack/ })).toBeChecked();
  });

  it.each(["host", "guest"])("lets the %s load the word packs again", async (role) => {
    const user = userEvent.setup();
    let isFailing = true;
    renderRoomShell({
      roomSnapshot: lobbySnapshot({
        hostId: role === "host" ? principal.id : playerTwoId,
      }),
      wordPacksResponse: () =>
        isFailing
          ? { json: async () => ({}), ok: false }
          : { json: async () => ({ word_packs: wordPacks }), ok: true },
    });
    expect(
      await screen.findByText("Word packs could not be loaded."),
    ).toBeInTheDocument();

    isFailing = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByText(
        role === "host"
          ? "Word pack"
          : "The host picks the word pack and starts the game.",
      ),
    ).toBeInTheDocument();
  });

  it("sends non-host players directly to the lobby", async () => {
    renderRoomShell({
      roomSnapshot: lobbySnapshot({ hostId: playerTwoId }),
    });

    expect(await screen.findByText("Game lobby")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Start game" }),
    ).not.toBeInTheDocument();
  });

  it("starts the game with the selected word pack", async () => {
    const user = userEvent.setup();
    renderRoomShell({
      startGameResponse: {
        json: async () => validStartGameResponse(),
        ok: true,
      },
    });

    await waitForWordPacks();
    await user.click(screen.getByRole("button", { name: "Start game" }));

    expect(fetchMock).toHaveBeenLastCalledWith("/api/rooms/ROOM01/start", {
      body: JSON.stringify({
        word_pack_id: "550e8400-e29b-41d4-a716-446655440001",
      }),
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(
      await screen.findByText("Game start request accepted."),
    ).toBeInTheDocument();
  });

  it("waits for the realtime snapshot instead of trusting the start response", async () => {
    const user = userEvent.setup();
    renderRoomShell({
      startGameResponse: {
        json: async () => validStartGameResponse(),
        ok: true,
      },
    });

    await waitForWordPacks();
    await user.click(screen.getByRole("button", { name: "Start game" }));
    await screen.findByText("Game start request accepted.");

    expect(screen.getByText("Game lobby")).toBeInTheDocument();
  });

  it("starts afresh when the player moves to another room", async () => {
    const { rerender } = renderRoomShell({
      roomSnapshot: lobbySnapshot({ hostId: principal.id }),
    });
    await waitForWordPacks();
    expect(screen.getByText("Player Two")).toBeInTheDocument();

    useRoomSocketMock.mockReturnValue({
      ...useRoomSocketMock.mock.results.at(-1)?.value,
      roomSnapshot: null,
    });
    rerender(
      <RoomShell principal={principal} roomCode={"ROOM02" as RoomCode} />,
    );

    expect(screen.queryByText("Player Two")).not.toBeInTheDocument();
    expect(
      await screen.findByText("Word pack"),
    ).toBeInTheDocument();
  });

  it("lets the host select a different word pack before starting", async () => {
    const user = userEvent.setup();
    renderRoomShell({
      startGameResponse: {
        json: async () => validStartGameResponse(),
        ok: true,
      },
    });

    await screen.findByText("Word pack");
    await user.click(screen.getByRole("radio", { name: /Animals Pack/ }));
    await user.click(screen.getByRole("button", { name: "Start game" }));

    expect(fetchMock).toHaveBeenLastCalledWith("/api/rooms/ROOM01/start", {
      body: JSON.stringify({
        word_pack_id: "550e8400-e29b-41d4-a716-446655440002",
      }),
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
      },
      method: "POST",
    });
  });

  it("keeps canvas strokes local for non-drawers after game start", async () => {
    renderRoomShell({
      roomSnapshot: activeRoundSnapshot({ drawerId: playerTwoId }),
    });

    expect(await findDrawerLine("Player Two is drawing")).toBeInTheDocument();
    expect(drawingCanvasMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        disabled: true,
        onStroke: undefined,
      }),
      undefined,
    );
    expect(
      screen.queryByRole("group", { name: "Drawing tool" }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Your guess")).toBeEnabled();
  });

  it("tells players with the same name apart by their id", async () => {
    const snapshot = activeRoundSnapshot({ drawerId: playerTwoId });
    snapshot.players[1].display_name = principal.display_name;
    renderRoomShell({ roomSnapshot: snapshot });

    expect(
      await findDrawerLine(`${principal.display_name} is drawing`),
    ).toBeInTheDocument();
    expect(drawingCanvasMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ disabled: true, onStroke: undefined }),
      undefined,
    );
  });

  it("connects canvas strokes to the room socket for the drawer", async () => {
    const sendDrawStroke = vi.fn();
    renderRoomShell({
      drawerWord: {
        word: "Gandalf",
        round_number: 1,
      },
      roomSnapshot: activeRoundSnapshot({ drawerId: principal.id }),
      sendDrawStroke,
    });

    expect(await screen.findByText("Your turn to draw")).toBeInTheDocument();
    expect(drawingCanvasMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        disabled: false,
        onStroke: sendDrawStroke,
      }),
      undefined,
    );
    expect(screen.getByText("Your word:").parentElement).toHaveTextContent(
      "Gandalf",
    );
    expect(
      screen.getByRole("group", { name: "Drawing tool" }),
    ).toBeInTheDocument();
  });

  it("remembers a correct guess after joining the round again", async () => {
    const snapshot = activeRoundSnapshot({ drawerId: playerTwoId });
    snapshot.players[0].score = 80;
    renderRoomShell({ roomSnapshot: snapshot });

    expect(await screen.findByText(/You found the word!/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Your guess")).not.toBeInTheDocument();
  });

  it("lets everyone practice in the lobby without sending anything", async () => {
    renderRoomShell({ roomSnapshot: lobbySnapshot({ hostId: playerTwoId }) });

    expect(
      await screen.findByText("Practice sheet"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Drawing tool" }),
    ).toBeInTheDocument();
    expect(drawingCanvasMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ disabled: false, onStroke: undefined }),
      undefined,
    );
  });

  it.each([
    ["between rounds", { round_state: "idle" }, "connected"],
    ["after the game", { game_state: "abandoned" }, "connected"],
    ["while disconnected", {}, "reconnecting"],
  ] as const)("does not let the drawer draw %s", async (_name, state, status) => {
    renderRoomShell({
      roomSnapshot: {
        ...activeRoundSnapshot({ drawerId: principal.id }),
        ...state,
      },
      status,
    });

    expect(await screen.findByTestId("drawing-canvas")).toBeInTheDocument();
    expect(
      screen.queryByText("Practice sheet"),
    ).not.toBeInTheDocument();
    expect(drawingCanvasMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ disabled: true, onStroke: undefined }),
      undefined,
    );
  });

  describe("points", () => {
    const result = (id: number) => ({
      id,
      result: {
        display_name: "Player Two",
        participant_id: playerTwoId,
        points_awarded: 5,
      },
    });
    const scored = () => {
      const snapshot = activeRoundSnapshot({ drawerId: principal.id });
      snapshot.players[1].score = 5;
      return snapshot;
    };

    function playerTwo() {
      return within(
        screen.getByRole("complementary", { name: "Players" }),
      )
        .getByText("Player Two")
        .closest("li");
    }

    it("shows points at once that were there when the room opened", async () => {
      renderRoomShell({ guessResults: [result(1)], roomSnapshot: scored() });

      expect(playerTwo()).toHaveTextContent("Found it");
    });

    it("lets new points land before they count", async () => {
      const { rerender } = renderRoomShell({
        roomSnapshot: activeRoundSnapshot({ drawerId: principal.id }),
      });
      expect(playerTwo()).not.toHaveTextContent("Found it");

      useRoomSocketMock.mockReturnValue({
        ...useRoomSocketMock.mock.results.at(-1)?.value,
        guessResults: [result(1)],
        roomSnapshot: scored(),
      });
      rerender(
        <RoomShell principal={principal} roomCode={"ROOM01" as RoomCode} />,
      );
      expect(playerTwo()).not.toHaveTextContent("Found it");

      await waitFor(() => expect(playerTwo()).toHaveTextContent("Found it"));
    });
  });

  it("keeps the game idle when an accepted start response is invalid", async () => {
    const user = userEvent.setup();
    renderRoomShell({
      startGameResponse: {
        json: async () => ({
          unexpected: true,
        }),
        ok: true,
      },
    });

    await waitForWordPacks();
    await user.click(screen.getByRole("button", { name: "Start game" }));

    expect(
      await screen.findByText(
        "Game start was accepted, but the response could not be fully understood.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start game" })).toBeEnabled();
  });

  it("keeps the game idle when start game is rejected", async () => {
    const user = userEvent.setup();
    renderRoomShell({
      startGameResponse: {
        json: async () => ({
          status: 409,
          code: "conflict",
          message: "game has already started",
        }),
        ok: false,
      },
    });

    await waitForWordPacks();
    await user.click(screen.getByRole("button", { name: "Start game" }));

    expect(
      await screen.findByText("game has already started"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start game" })).toBeEnabled();
  });
});

async function waitForWordPacks() {
  await screen.findByText("Word pack");
}

/** Answers each request by its address, whatever order they arrive in. */
function routeFetch({
  finalScoresResponse,
  participantPrincipalResponses,
  startGameResponse,
  wordPacksResponse,
}: {
  finalScoresResponse?: unknown;
  participantPrincipalResponses: unknown[];
  startGameResponse?: unknown;
  wordPacksResponse: () => unknown;
}) {
  const principalResponses = [...participantPrincipalResponses];

  fetchMock.mockImplementation(async (url: string) => {
    if (url === "/api/bot-profiles") {
      return { json: async () => ({ bot_profiles: [] }), ok: true };
    }
    if (url === "/api/word-packs") {
      return wordPacksResponse();
    }
    if (url.endsWith("/principal")) {
      return principalResponses.shift();
    }
    if (url.endsWith("/final-scores")) {
      return finalScoresResponse;
    }
    if (url.endsWith("/start")) {
      return startGameResponse;
    }
    throw new Error(`Unexpected request: ${url}`);
  });
}

const wordPacks = [
  {
    created_at: "2026-07-07T00:00:00Z",
    description: "Fantasy words",
    id: "550e8400-e29b-41d4-a716-446655440001",
    is_active: true,
    name: "Fantasy Pack",
    slug: "fantasy-pack",
    updated_at: "2026-07-07T00:00:00Z",
  },
  {
    created_at: "2026-07-07T00:00:00Z",
    description: "Animal words",
    id: "550e8400-e29b-41d4-a716-446655440002",
    is_active: true,
    name: "Animals Pack",
    slug: "animals-pack",
    updated_at: "2026-07-07T00:00:00Z",
  },
];

const playerTwoId = "550e8400-e29b-41d4-a716-446655440003";

function activeRoundSnapshot({
  drawerId,
}: {
  drawerId: string;
}): RealtimeRoomSnapshot {
  return {
    version: 1,
    room_code: "ROOM01",
    game_state: "started",
    round_state: "started",
    host_id: principal.id,
    players: [
      {
        id: principal.id,
        type: "guest",
        display_name: principal.display_name,
        score: 0,
        is_connected: true,
      },
      {
        id: playerTwoId,
        type: "guest",
        display_name: "Player Two",
        score: 0,
        is_connected: true,
      },
    ],
    game: {
      id: "550e8400-e29b-41d4-a716-446655440010",
      word_pack_id: "550e8400-e29b-41d4-a716-446655440001",
      round_number: 1,
      total_rounds: 2,
      drawer_id: drawerId,
      round_started_at: "2026-07-07T00:00:00Z",
      round_ends_at: "2026-07-07T00:01:00Z",
    },
    canvas: { revision: 0 },
    server_time: "2026-07-07T00:00:05Z",
  };
}

function lobbySnapshot({ hostId }: { hostId: string }): RealtimeRoomSnapshot {
  return {
    ...activeRoundSnapshot({ drawerId: playerTwoId }),
    game: null,
    game_state: "idle",
    host_id: hostId,
    round_state: "idle",
  };
}

function validStartGameResponse() {
  return {
    game: {
      id: "550e8400-e29b-41d4-a716-446655440010",
      room_code: "ROOM01",
      host_participant_id: "550e8400-e29b-41d4-a716-446655440011",
      word_pack_id: "550e8400-e29b-41d4-a716-446655440001",
      status: "started",
      settings_snapshot: {},
      started_at: "2026-07-07T00:00:00Z",
      ended_at: null,
    },
    game_participants: [
      {
        id: "550e8400-e29b-41d4-a716-446655440011",
        game_id: "550e8400-e29b-41d4-a716-446655440010",
        guest_session_id: "550e8400-e29b-41d4-a716-446655440000",
        display_name_snapshot: "Player One",
        participant_type: "guest",
        is_host: true,
        joined_at: "2026-07-07T00:00:00Z",
        left_at: null,
      },
      {
        id: "550e8400-e29b-41d4-a716-446655440012",
        game_id: "550e8400-e29b-41d4-a716-446655440010",
        guest_session_id: "550e8400-e29b-41d4-a716-446655440002",
        display_name_snapshot: "Player Two",
        participant_type: "guest",
        is_host: false,
        joined_at: "2026-07-07T00:00:00Z",
        left_at: null,
      },
    ],
    round: {
      id: "550e8400-e29b-41d4-a716-446655440013",
      game_id: "550e8400-e29b-41d4-a716-446655440010",
      round_number: 1,
      drawer_participant_id: "550e8400-e29b-41d4-a716-446655440012",
      status: "started",
      duration_seconds: 60,
      started_at: "2026-07-07T00:00:00Z",
      ended_at: null,
    },
  };
}

/** The name is an element of its own, so the line is matched as a whole. */
function findDrawerLine(text: string) {
  return screen.findByText(
    (_, element) =>
      element?.tagName === "P" &&
      element.textContent?.replace(/\s+/g, " ") === text,
  );
}
