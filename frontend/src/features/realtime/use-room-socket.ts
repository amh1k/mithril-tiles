"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createStrokeStore,
  type StrokeStore,
} from "@/features/drawing/stroke-store";
import {
  parseRoomSocketMessage,
  type DrawStroke,
  type DrawerWord,
  type GuessResult,
  type GuesserWord,
  type RealtimeRoomSnapshot,
} from "@/features/realtime/protocol";
import type { RoomCode } from "@/features/rooms/room-code";
import { websocketTicketResponseSchema } from "@/features/rooms/tickets";
import { apiErrorMessage, frontendApiErrorSchema } from "@/lib/api/errors";
import { clientEnv } from "@/lib/env/client";

export type RoomSocketStatus =
  | "idle"
  | "requesting_ticket"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "closed"
  | "failed";

/** Why the hook stopped trying to connect on its own. */
export type RoomSocketFailureReason =
  | "connection_lost"
  | "session_replaced"
  | "room_full"
  | "player_quit"
  | "room_closed"
  | "room_unavailable"
  /** The server restarted during a game, which it then could not go on with. */
  | "game_interrupted"
  /** A refusal that does not pass within seconds, such as a full server. */
  | "try_later"
  | "unauthorized"
  | "forbidden";

type RoomSocketState = {
  drawerWord: DrawerWord | null;
  errorMessage?: string;
  failureReason: RoomSocketFailureReason | null;
  gameEndedAt: number | null;
  guessResults: RoomGuessResult[];
  guesserWord: GuesserWord | null;
  hasReceivedSnapshot: boolean;
  messages: RoomChatMessage[];
  retryAttempt: number;
  roomSnapshot: RealtimeRoomSnapshot | null;
  status: RoomSocketStatus;
};

type RoomSocketResult = RoomSocketState & {
  /** Whether trying again by hand can succeed after a failure. */
  canReconnect: boolean;
  /** Gives up the seat at once. Only for a player who chose to leave. */
  leave: () => void;
  /** Starts a fresh connection. Does nothing while one is open or pending. */
  reconnect: () => void;
  sendChatMessage: (message: string) => boolean;
  sendDrawStroke: (stroke: DrawStroke) => boolean;
  /** The drawing of the current round. It changes without a render. */
  strokeStore: StrokeStore;
};

export type RoomChatMessage = {
  /** Increases with every message and guess result, in order of arrival. */
  id: number;
  text: string;
};

export type RoomGuessResult = {
  id: number;
  result: GuessResult;
};

type UseRoomSocketOptions = {
  /** Lets the hook ignore this player's own strokes if the server echoes them. */
  principalId?: string;
  roomCode: RoomCode;
  maxRetries?: number;
};

const DEFAULT_MAX_RETRIES = 3;
const MAX_CHAT_MESSAGES = 100;
const SNAPSHOT_TIMEOUT_MS = 10_000;
/** The server closes every connection with this code when it restarts. */
const RESTART_CLOSE_CODE = 1012;
/** How long to keep trying by itself while the server restarts. */
const RESTART_WINDOW_MS = 75_000;
/** Longer waits are left to the player. */
const MAX_RETRY_AFTER_MS = 30_000;
const RESTART_MESSAGE =
  "The server is restarting. You will be reconnected when it is back.";
const RESTART_FAILED_MESSAGE =
  "The server is not back yet. Try again in a moment.";
const OFFLINE_MESSAGE = "You are offline. Reconnection will resume when online.";

type RoomSocketFailure = {
  message: string;
  reason: RoomSocketFailureReason;
};

/** Close codes after which the server does not want this client back. */
const TERMINAL_CLOSE_CODES = new Map<number, RoomSocketFailure>([
  [
    4001,
    {
      message:
        "You joined this room from another tab or device, so this connection was closed.",
      reason: "session_replaced",
    },
  ],
  [
    4002,
    {
      message: "This room is full. Try again when a player leaves.",
      reason: "room_full",
    },
  ],
  [4003, { message: "You left this room.", reason: "player_quit" }],
  [
    4004,
    {
      message: "This room has closed. Return to play to choose another room.",
      reason: "room_closed",
    },
  ],
]);

const TERMINAL_TICKET_STATUSES = new Map<number, RoomSocketFailure>([
  [
    401,
    {
      message: "Your session has ended. Sign in again to join this room.",
      reason: "unauthorized",
    },
  ],
  [
    403,
    { message: "You are not allowed to join this room.", reason: "forbidden" },
  ],
  [
    409,
    {
      message:
        "The game in this room is over. Return to play to choose another room.",
      reason: "room_unavailable",
    },
  ],
]);

const RECONNECTABLE_FAILURES: ReadonlySet<RoomSocketFailureReason> = new Set([
  "connection_lost",
  "session_replaced",
  "room_full",
  "try_later",
]);

/** A refusal that may pass by itself. */
class TicketRefusedError extends Error {
  constructor(
    message: string,
    readonly isRestarting: boolean,
    readonly retryAfterMs: number,
  ) {
    super(message);
  }
}

class TerminalTicketError extends Error {
  constructor(readonly failure: RoomSocketFailure) {
    super(failure.message);
  }
}

const initialRoomSocketState: RoomSocketState = {
  drawerWord: null,
  failureReason: null,
  gameEndedAt: null,
  guessResults: [],
  guesserWord: null,
  hasReceivedSnapshot: false,
  messages: [],
  retryAttempt: 0,
  roomSnapshot: null,
  status: "idle",
};

export function useRoomSocket({
  roomCode,
  maxRetries = DEFAULT_MAX_RETRIES,
  principalId,
}: UseRoomSocketOptions): RoomSocketResult {
  const socketRef = useRef<WebSocket | null>(null);
  const leaveRef = useRef<(() => void) | null>(null);
  const reconnectRef = useRef<(() => void) | null>(null);
  const nextMessageIdRef = useRef(1);
  const ticketEndpoint = useMemo(
    () => `/api/rooms/${encodeURIComponent(roomCode)}/ticket`,
    [roomCode],
  );
  const sendChatMessage = useCallback((message: string) => {
    const trimmedMessage = message.trim();
    const socket = socketRef.current;

    if (
      trimmedMessage === "" ||
      socket === null ||
      socket.readyState !== WebSocket.OPEN
    ) {
      return false;
    }

    socket.send(createChatMessage(trimmedMessage));

    return true;
  }, []);
  const sendDrawStroke = useCallback((stroke: DrawStroke) => {
    const socket = socketRef.current;

    if (socket === null || socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    socket.send(createDrawStrokeMessage(stroke));
    return true;
  }, []);
  const leave = useCallback(() => leaveRef.current?.(), []);
  const reconnect = useCallback(() => reconnectRef.current?.(), []);
  const [state, setState] = useState(initialRoomSocketState);
  const [strokeStore] = useState(createStrokeStore);
  const [stateRoomCode, setStateRoomCode] = useState(roomCode);

  // Nothing received in one room may be shown in another.
  if (stateRoomCode !== roomCode) {
    setStateRoomCode(roomCode);
    setState(initialRoomSocketState);
  }

  useEffect(() => {
    const abortController = new AbortController();
    let closedByEffect = false;
    let activeConnectionId = 0;
    let consecutiveFailures = 0;
    let connectionInProgress = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let snapshotTimer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let latestSnapshot: RealtimeRoomSnapshot | null = null;
    let canvasRoundNumber: number | null = null;
    /** Until when to keep trying. Null unless the server is restarting. */
    let restartDeadline: number | null = null;
    let gameInterrupted = false;
    strokeStore.replace([]);

    async function connect(retryAttempt: number) {
      if (
        closedByEffect ||
        connectionInProgress ||
        socketRef.current !== null
      ) {
        return;
      }

      connectionInProgress = true;
      const connectionId = ++activeConnectionId;

      setState((currentState) => ({
        ...currentState,
        failureReason: null,
        retryAttempt,
        status: retryAttempt === 0 ? "requesting_ticket" : "reconnecting",
      }));

      let ticket: string;

      try {
        ticket = await requestRoomTicket(
          ticketEndpoint,
          abortController.signal,
        );
      } catch (error) {
        connectionInProgress = false;

        if (abortController.signal.aborted || stopped) {
          return;
        }

        if (error instanceof TerminalTicketError) {
          stop(
            gameInterrupted && error.failure.reason === "room_unavailable"
              ? { ...error.failure, reason: "game_interrupted" }
              : error.failure,
          );
          return;
        }

        const isRefusal = error instanceof TicketRefusedError;
        if (isRefusal && error.isRestarting) {
          noteRestart();
        }
        scheduleReconnect(
          error instanceof Error
            ? error.message
            : "The realtime ticket request failed.",
          isRefusal ? error.retryAfterMs : 0,
        );
        return;
      }

      if (abortController.signal.aborted || stopped) {
        connectionInProgress = false;
        return;
      }

      setState((currentState) => ({
        ...currentState,
        retryAttempt,
        status: "connecting",
      }));

      const socket = new WebSocket(createRoomSocketUrl(roomCode, ticket));
      socketRef.current = socket;
      connectionInProgress = false;
      snapshotTimer = setTimeout(() => {
        dropSocket();
        scheduleReconnect("The room did not respond in time.");
      }, SNAPSHOT_TIMEOUT_MS);

      socket.addEventListener("open", () => {
        if (closedByEffect || connectionId !== activeConnectionId) {
          return;
        }

        // An open socket may still be refused, for example by a full room, so
        // the retry count is kept until the first snapshot arrives.
        setState((currentState) => ({
          ...currentState,
          status: "connected",
        }));
      });

      socket.addEventListener("message", (event: MessageEvent<unknown>) => {
        if (closedByEffect || connectionId !== activeConnectionId) {
          return;
        }

        const parsedMessage = parseRoomSocketMessage(event.data);

        if (parsedMessage.type === "legacy_text") {
          setState((currentState) => ({
            ...currentState,
            messages: appendBoundedMessage(currentState.messages, {
              id: nextMessageIdRef.current++,
              text: parsedMessage.text,
            }),
          }));
          return;
        }

        if (parsedMessage.type === "game_ended") {
          setState((currentState) => ({
            ...currentState,
            gameEndedAt: Date.now(),
            messages: appendBoundedMessage(currentState.messages, {
              id: nextMessageIdRef.current++,
              text: parsedMessage.text,
            }),
          }));
          return;
        }

        if (parsedMessage.type === "draw_stroke") {
          // Only the drawer draws, so this can only be an echo: older servers
          // return strokes to the player who sent them.
          if (
            principalId !== undefined &&
            latestSnapshot?.game?.drawer_id === principalId
          ) {
            return;
          }

          strokeStore.append(parsedMessage.stroke);
          return;
        }

        if (parsedMessage.type === "canvas_state") {
          const { round_number: roundNumber, strokes } =
            parsedMessage.canvasState;
          const latestRoundNumber = latestSnapshot?.game?.round_number;
          if (
            latestRoundNumber !== undefined &&
            roundNumber < latestRoundNumber
          ) {
            return;
          }

          canvasRoundNumber = roundNumber;
          strokeStore.replace(strokes);
          return;
        }

        if (parsedMessage.type === "guess_result") {
          setState((currentState) => ({
            ...currentState,
            guessResults: appendBoundedGuessResult(currentState.guessResults, {
              id: nextMessageIdRef.current++,
              result: parsedMessage.guessResult,
            }),
          }));
          return;
        }

        if (parsedMessage.type === "room_snapshot") {
          clearSnapshotTimer();
          consecutiveFailures = 0;
          restartDeadline = null;
          gameInterrupted = false;
          const nextKey = activeRoundKey(parsedMessage.snapshot);
          if (
            activeRoundKey(latestSnapshot) !== nextKey &&
            // The canvas of a round may arrive just before its first snapshot.
            (nextKey === null ||
              canvasRoundNumber !== parsedMessage.snapshot.game?.round_number)
          ) {
            canvasRoundNumber = null;
            strokeStore.replace([]);
          }
          latestSnapshot = parsedMessage.snapshot;
          setState((currentState) => {
            const previousRoundKey = activeRoundKey(currentState.roomSnapshot);
            const nextRoundKey = activeRoundKey(parsedMessage.snapshot);

            return {
              ...currentState,
              // While offline the notice stays until the browser is back.
              ...(navigator.onLine
                ? { errorMessage: undefined, retryAttempt: 0 }
                : {}),
              hasReceivedSnapshot: true,
              drawerWord:
                parsedMessage.snapshot.round_state === "started" &&
                currentState.drawerWord?.round_number ===
                  parsedMessage.snapshot.game?.round_number
                  ? currentState.drawerWord
                  : null,
              guesserWord:
                parsedMessage.snapshot.round_state === "started" &&
                currentState.guesserWord?.round_number ===
                  parsedMessage.snapshot.game?.round_number
                  ? currentState.guesserWord
                  : null,
              guessResults:
                previousRoundKey === nextRoundKey
                  ? currentState.guessResults
                  : [],
              roomSnapshot: parsedMessage.snapshot,
            };
          });
          return;
        }

        if (parsedMessage.type === "drawer_word") {
          setState((currentState) => ({
            ...currentState,
            drawerWord: parsedMessage.drawerWord,
          }));
          return;
        }

        if (parsedMessage.type === "guesser_word") {
          setState((currentState) => ({
            ...currentState,
            guesserWord: parsedMessage.guesserWord,
          }));
          return;
        }

        if (parsedMessage.type === "protocol_error") {
          warnAboutIgnoredMessage(parsedMessage.reason);
        }
      });

      socket.addEventListener("close", (event) => {
        if (closedByEffect || connectionId !== activeConnectionId) {
          return;
        }

        dropSocket();
        const failure = TERMINAL_CLOSE_CODES.get(event.code);
        if (failure !== undefined) {
          stop(failure);
          return;
        }
        if (event.code === RESTART_CLOSE_CODE) {
          noteRestart();
        }
        scheduleReconnect("The realtime connection closed unexpectedly.");
      });

      socket.addEventListener("error", () => {
        if (closedByEffect || connectionId !== activeConnectionId) {
          return;
        }

        socket.close();
      });
    }

    function noteRestart() {
      restartDeadline ??= Date.now() + RESTART_WINDOW_MS;
      gameInterrupted ||= isGameRunning(latestSnapshot);
    }

    function clearRetryTimer() {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }

    function clearSnapshotTimer() {
      clearTimeout(snapshotTimer);
      snapshotTimer = undefined;
    }

    /** Detaches the current socket: its later events are ignored. */
    function dropSocket() {
      const socket = socketRef.current;
      clearSnapshotTimer();
      activeConnectionId++;
      socketRef.current = null;
      socket?.close();
    }

    /** Gives up until the player asks for a new connection. */
    function stop(failure: RoomSocketFailure) {
      stopped = true;
      clearRetryTimer();
      setState((currentState) => ({
        ...currentState,
        errorMessage: failure.message,
        failureReason: failure.reason,
        retryAttempt: 0,
        status: "failed",
      }));
    }

    function scheduleReconnect(errorMessage: string, minimumDelayMs = 0) {
      if (retryTimer !== undefined || closedByEffect) {
        return;
      }

      if (!navigator.onLine) {
        setState((currentState) => ({
          ...currentState,
          errorMessage: OFFLINE_MESSAGE,
          status: "reconnecting",
        }));
        return;
      }

      const delayMs = Math.max(
        reconnectDelayMs(consecutiveFailures + 1),
        minimumDelayMs,
      );
      const canWaitForRestart =
        restartDeadline !== null && Date.now() + delayMs <= restartDeadline;

      if (consecutiveFailures >= maxRetries && !canWaitForRestart) {
        const hasWaited = restartDeadline !== null;
        restartDeadline = null;
        setState((currentState) => ({
          ...currentState,
          errorMessage: hasWaited ? RESTART_FAILED_MESSAGE : errorMessage,
          failureReason: "connection_lost",
          retryAttempt: consecutiveFailures,
          status: "failed",
        }));
        return;
      }

      consecutiveFailures++;

      setState((currentState) => ({
        ...currentState,
        errorMessage: canWaitForRestart ? RESTART_MESSAGE : errorMessage,
        retryAttempt: consecutiveFailures,
        status: "reconnecting",
      }));

      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void connect(consecutiveFailures);
      }, delayMs);
    }

    function handleOffline() {
      if (stopped) {
        return;
      }

      clearRetryTimer();
      setState((currentState) => ({
        ...currentState,
        errorMessage: OFFLINE_MESSAGE,
        failureReason: null,
        status: "reconnecting",
      }));
    }

    function handleOnline() {
      if (
        closedByEffect ||
        stopped ||
        retryTimer !== undefined ||
        connectionInProgress
      ) {
        return;
      }

      if (socketRef.current?.readyState === WebSocket.OPEN) {
        // The socket survived. If it was still waiting for its first snapshot,
        // the snapshot timer keeps guarding it.
        setState((currentState) => ({
          ...currentState,
          errorMessage: undefined,
          retryAttempt: consecutiveFailures,
          status: "connected",
        }));
        return;
      }

      dropSocket();
      consecutiveFailures = 0;
      void connect(0);
    }

    reconnectRef.current = () => {
      if (closedByEffect || connectionInProgress || socketRef.current !== null) {
        return;
      }

      clearRetryTimer();
      stopped = false;
      restartDeadline = null;
      consecutiveFailures = 0;
      void connect(0);
    };

    leaveRef.current = () => {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        socketRef.current.send(createChatMessage("/quit"));
      }

      // Dropping the socket also ignores its close code, which is no error.
      stopped = true;
      clearRetryTimer();
      dropSocket();
      setState((currentState) => ({
        ...currentState,
        errorMessage: undefined,
        failureReason: null,
        retryAttempt: 0,
        status: "closed",
      }));
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    void connect(0);

    return () => {
      closedByEffect = true;
      abortController.abort();
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      leaveRef.current = null;
      reconnectRef.current = null;
      clearRetryTimer();
      clearSnapshotTimer();

      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [maxRetries, principalId, roomCode, strokeStore, ticketEndpoint]);

  return {
    ...state,
    canReconnect:
      state.failureReason !== null &&
      RECONNECTABLE_FAILURES.has(state.failureReason),
    leave,
    reconnect,
    sendChatMessage,
    sendDrawStroke,
    strokeStore,
  };
}

function createChatMessage(message: string): string {
  return JSON.stringify({
    type: "chat_message",
    data: message,
  });
}

export function createDrawStrokeMessage(stroke: DrawStroke): string {
  return JSON.stringify({
    type: "draw_stroke",
    data: stroke,
  });
}

async function requestRoomTicket(
  ticketEndpoint: string,
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(ticketEndpoint, {
    cache: "no-store",
    credentials: "same-origin",
    method: "POST",
    signal,
  });

  if (!response.ok) {
    const failure = TERMINAL_TICKET_STATUSES.get(response.status);
    if (failure !== undefined) {
      throw new TerminalTicketError(failure);
    }
    throw await ticketRefusal(response);
  }

  const parsedResponse = websocketTicketResponseSchema.safeParse(
    await response.json().catch(() => undefined),
  );

  if (!parsedResponse.success) {
    throw new Error("The realtime ticket response was invalid.");
  }

  return parsedResponse.data.websocket_ticket.ticket;
}

/** Tells why there is no ticket, and whether trying again by itself helps. */
async function ticketRefusal(response: Response): Promise<Error> {
  const body: unknown = await response.json().catch(() => undefined);
  const refusal = frontendApiErrorSchema.safeParse(body).data;
  const message = apiErrorMessage(
    body,
    "The realtime ticket request was rejected.",
  );
  const retryAfterMs = (refusal?.retryAfterSeconds ?? 0) * 1_000;

  // Another player has to leave first, or this one has to wait for long.
  if (
    refusal?.code === "room_limit" ||
    refusal?.code === "server_full" ||
    retryAfterMs > MAX_RETRY_AFTER_MS
  ) {
    return new TerminalTicketError({ message, reason: "try_later" });
  }

  return new TicketRefusedError(
    message,
    refusal?.code === "server_restarting",
    retryAfterMs,
  );
}

function createRoomSocketUrl(roomCode: RoomCode, ticket: string): string {
  const url = new URL(
    `/v1/rooms/${encodeURIComponent(roomCode)}/ws`,
    clientEnv.NEXT_PUBLIC_BACKEND_WS_URL,
  );
  url.searchParams.set("ticket", ticket);
  return url.toString();
}

/** Never logs the message itself: it may contain the word being drawn. */
function warnAboutIgnoredMessage(reason: string) {
  if (process.env.NODE_ENV === "development") {
    console.warn(`Ignored a room message: ${reason}`);
  }
}

function reconnectDelayMs(retryAttempt: number): number {
  const baseDelayMs = Math.min(1_000 * 2 ** (retryAttempt - 1), 8_000);
  // After a restart everyone comes back at once, so the waits differ a lot.
  const jitterMs = Math.floor(Math.random() * (baseDelayMs / 2));
  return baseDelayMs + jitterMs;
}

function isGameRunning(snapshot: RealtimeRoomSnapshot | null): boolean {
  return (
    snapshot !== null &&
    snapshot.game !== null &&
    ["starting", "started", "ending"].includes(snapshot.game_state)
  );
}

function activeRoundKey(snapshot: RealtimeRoomSnapshot | null): string | null {
  if (
    snapshot === null ||
    snapshot.round_state !== "started" ||
    snapshot.game === null
  ) {
    return null;
  }

  return `${snapshot.game.id}:${snapshot.game.round_number}:${snapshot.game.round_started_at}`;
}

function appendBoundedMessage(
  messages: RoomChatMessage[],
  message: RoomChatMessage,
): RoomChatMessage[] {
  return [...messages, message].slice(-MAX_CHAT_MESSAGES);
}

function appendBoundedGuessResult(
  results: RoomGuessResult[],
  result: RoomGuessResult,
): RoomGuessResult[] {
  return [...results, result].slice(-MAX_CHAT_MESSAGES);
}
