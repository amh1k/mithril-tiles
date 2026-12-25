import type { Principal } from "@/features/auth/schemas";
import type { RealtimeRoomSnapshot } from "@/features/realtime/protocol";

export type RoomPhase = "lobby" | "active_round" | "round_cooldown" | "ended";

/** How the game ended, "saving" while the result is not known yet. */
export type GameOutcome = "saving" | "completed" | "abandoned" | "failed";

export type RoomPlayer = {
  displayName: string;
  id: string;
  /** False while the server holds the seat of a player who lost connection. */
  isConnected: boolean;
  isDrawer: boolean;
  isHost: boolean;
  principalType: "user" | "guest" | "bot";
  /** Points of the current round. */
  score: number;
  /** Points of the whole game, or null if the server does not send them. */
  totalScore: number | null;
};

export type RoomSnapshot = {
  canStartGame: boolean;
  drawerId: string | null;
  drawerName: string | null;
  gameId?: string | null;
  modeLabel: string;
  /** Null until the game is over. */
  outcome: GameOutcome | null;
  phase: RoomPhase;
  players: RoomPlayer[];
  roundEndsAt: string | null;
  roundLabel: string;
  /** Null in the lobby. */
  roundNumber: number | null;
  roundStartedAt: string | null;
  serverTime: string | null;
  totalRounds: number | null;
};

export function createPlaceholderRoomSnapshot(
  principal: Principal,
): RoomSnapshot {
  return {
    canStartGame: false,
    drawerId: null,
    drawerName: null,
    gameId: null,
    modeLabel: "Lobby",
    outcome: null,
    phase: "lobby",
    players: [
      {
        displayName: principal.display_name,
        id: principal.id,
        isConnected: true,
        isDrawer: false,
        isHost: true,
        principalType: principal.type,
        score: 0,
        totalScore: null,
      },
    ],
    roundEndsAt: null,
    roundLabel: "Lobby",
    roundNumber: null,
    roundStartedAt: null,
    serverTime: null,
    totalRounds: null,
  };
}

export function realtimeSnapshotToRoomSnapshot(
  snapshot: RealtimeRoomSnapshot,
  currentPrincipalId: string,
): RoomSnapshot {
  const phase = roomPhaseFromRealtimeSnapshot(snapshot);
  const drawerId = snapshot.game?.drawer_id ?? null;
  const drawer = snapshot.players.find((player) => player.id === drawerId);

  return {
    canStartGame:
      snapshot.game_state === "idle" &&
      snapshot.host_id === currentPrincipalId &&
      snapshot.players.length >= 2,
    drawerId,
    drawerName: drawer?.display_name ?? null,
    gameId: snapshot.game?.id ?? null,
    modeLabel:
      phase === "active_round"
        ? "Drawing"
        : phase === "round_cooldown"
          ? "Round break"
          : phase === "ended"
            ? snapshot.game_state === "abandoned"
              ? "Game abandoned"
              : "Game over"
            : "Lobby",
    outcome: gameOutcome(snapshot.game_state),
    phase,
    players: snapshot.players.map((player) => ({
      displayName: player.display_name,
      id: player.id,
      isConnected: player.is_connected,
      isDrawer: player.id === drawerId,
      isHost: player.id === snapshot.host_id,
      principalType: player.type,
      score: player.score,
      totalScore: player.total_score ?? null,
    })),
    roundEndsAt: snapshot.game?.round_ends_at ?? null,
    roundLabel:
      snapshot.game === null
        ? "Lobby"
        : `Round ${snapshot.game.round_number} of ${snapshot.game.total_rounds}`,
    roundNumber: snapshot.game?.round_number ?? null,
    roundStartedAt: snapshot.game?.round_started_at ?? null,
    serverTime: snapshot.server_time,
    totalRounds: snapshot.game?.total_rounds ?? null,
  };
}

function gameOutcome(
  gameState: RealtimeRoomSnapshot["game_state"],
): GameOutcome | null {
  switch (gameState) {
    case "ending":
      return "saving";
    case "completed":
      return "completed";
    case "abandoned":
      return "abandoned";
    case "end_failed":
      return "failed";
    default:
      return null;
  }
}

function roomPhaseFromRealtimeSnapshot(
  snapshot: RealtimeRoomSnapshot,
): RoomPhase {
  if (gameOutcome(snapshot.game_state) !== null) {
    return "ended";
  }
  if (
    snapshot.game_state === "started" &&
    snapshot.round_state === "started"
  ) {
    return "active_round";
  }
  if (snapshot.game_state === "started") {
    return "round_cooldown";
  }
  return "lobby";
}

/** Points shown in flight, by player. They are not counted before they land. */
export type PointsInFlight = Readonly<Record<string, number>>;

export type RankedPlayer = RoomPlayer & {
  /** What the list shows: the game total, or the round score of old servers. */
  shownScore: number;
  /** Points of this round that already landed. */
  shownRoundScore: number;
};

/** Players by total score. Equal scores keep the order of the room. */
export function rankPlayers(
  players: RoomPlayer[],
  pointsInFlight: PointsInFlight = {},
): RankedPlayer[] {
  return players
    .map((player) => {
      // The result of a guess may arrive before the snapshot that counts it.
      const points = pointsInFlight[player.id] ?? 0;
      const pending = player.score >= points ? points : 0;
      return {
        ...player,
        shownRoundScore: player.score - pending,
        shownScore: (player.totalScore ?? player.score) - pending,
      };
    })
    .sort((first, second) => second.shownScore - first.shownScore);
}
