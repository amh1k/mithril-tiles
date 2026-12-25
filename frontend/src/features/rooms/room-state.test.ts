import { describe, expect, it } from "vitest";

import type { Principal } from "@/features/auth/schemas";
import {
  createPlaceholderRoomSnapshot,
  rankPlayers,
  realtimeSnapshotToRoomSnapshot,
} from "@/features/rooms/room-state";

describe("createPlaceholderRoomSnapshot", () => {
  it("creates a lobby snapshot from the current principal", () => {
    const principal: Principal = {
      type: "guest",
      id: "550e8400-e29b-41d4-a716-446655440000",
      display_name: "Player One",
    };

    expect(createPlaceholderRoomSnapshot(principal)).toEqual({
      canStartGame: false,
      drawerId: null,
      drawerName: null,
      gameId: null,
      modeLabel: "Lobby",
      outcome: null,
      phase: "lobby",
      players: [
        {
          displayName: "Player One",
          id: "550e8400-e29b-41d4-a716-446655440000",
          isConnected: true,
          isDrawer: false,
          isHost: true,
          principalType: "guest",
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
  });
  });
});

describe("realtimeSnapshotToRoomSnapshot", () => {
  it("maps authoritative players, scores, host, and drawer state", () => {
    expect(
      realtimeSnapshotToRoomSnapshot(
        {
          version: 1,
          room_code: "ROOM01",
          game_state: "started",
          round_state: "started",
          host_id: "550e8400-e29b-41d4-a716-446655440000",
          players: [
            {
              id: "550e8400-e29b-41d4-a716-446655440000",
              type: "user",
              display_name: "Aragorn",
              score: 3,
              total_score: 12,
              is_connected: true,
            },
            {
              id: "550e8400-e29b-41d4-a716-446655440001",
              type: "guest",
              display_name: "Gimli",
              score: 1,
              is_connected: false,
            },
          ],
          game: {
            id: "550e8400-e29b-41d4-a716-446655440002",
            word_pack_id: "550e8400-e29b-41d4-a716-446655440003",
            round_number: 1,
            total_rounds: 2,
            drawer_id: "550e8400-e29b-41d4-a716-446655440001",
            round_started_at: "2026-07-09T10:00:00Z",
            round_ends_at: "2026-07-09T10:00:20Z",
          },
          canvas: {
            revision: 0,
          },
          server_time: "2026-07-09T10:00:05Z",
        },
        "550e8400-e29b-41d4-a716-446655440000",
      ),
    ).toEqual({
      canStartGame: false,
      drawerId: "550e8400-e29b-41d4-a716-446655440001",
      drawerName: "Gimli",
      gameId: "550e8400-e29b-41d4-a716-446655440002",
      modeLabel: "Drawing",
      outcome: null,
      phase: "active_round",
      players: [
        {
          displayName: "Aragorn",
          id: "550e8400-e29b-41d4-a716-446655440000",
          isConnected: true,
          isDrawer: false,
          isHost: true,
          principalType: "user",
          score: 3,
          totalScore: 12,
        },
        {
          displayName: "Gimli",
          id: "550e8400-e29b-41d4-a716-446655440001",
          isConnected: false,
          isDrawer: true,
          isHost: false,
          principalType: "guest",
          score: 1,
          totalScore: null,
        },
      ],
      roundEndsAt: "2026-07-09T10:00:20Z",
      roundLabel: "Round 1 of 2",
      roundNumber: 1,
      roundStartedAt: "2026-07-09T10:00:00Z",
      serverTime: "2026-07-09T10:00:05Z",
      totalRounds: 2,
    });
  });

  it.each([
    ["ending", "saving", "Game over"],
    ["completed", "completed", "Game over"],
    ["end_failed", "failed", "Game over"],
    ["abandoned", "abandoned", "Game abandoned"],
  ] as const)("treats a game that is %s as over", (state, outcome, modeLabel) => {
    const result = realtimeSnapshotToRoomSnapshot(
      {
        version: 1,
        room_code: "ROOM01",
        game_state: state,
        round_state: "idle",
        host_id: "550e8400-e29b-41d4-a716-446655440000",
        players: [],
        game: null,
        canvas: { revision: 0 },
        server_time: "2026-07-09T10:00:05Z",
      },
      "550e8400-e29b-41d4-a716-446655440000",
    );

    expect(result).toMatchObject({
      canStartGame: false,
      modeLabel,
      outcome,
      phase: "ended",
    });
  });
});

describe("rankPlayers", () => {
  const [frodo, sam] = createPlaceholderRoomSnapshot({
    display_name: "Frodo",
    id: "frodo",
    type: "guest",
  }).players.flatMap((player) => [
    { ...player, score: 5, totalScore: 9 },
    { ...player, displayName: "Sam", id: "sam", totalScore: 7 },
  ]);

  it("counts points only after they landed", () => {
    expect(rankPlayers([sam, frodo]).map(({ id }) => id)).toEqual([
      "frodo",
      "sam",
    ]);

    const [first, second] = rankPlayers([sam, frodo], { frodo: 5 });
    expect(first.id).toBe("sam");
    expect(second).toMatchObject({ shownRoundScore: 0, shownScore: 4 });
  });

  it("does not take points away that the snapshot does not count yet", () => {
    expect(rankPlayers([sam], { sam: 3 })[0].shownScore).toBe(7);
  });
});
