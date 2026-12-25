import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PlayersPanel } from "@/features/rooms/players-panel";
import type { RoomCode } from "@/features/rooms/room-code";
import {
  createPlaceholderRoomSnapshot,
  type RoomPlayer,
  type RoomSnapshot,
} from "@/features/rooms/room-state";

const me = "550e8400-e29b-41d4-a716-446655440000";
const other = "550e8400-e29b-41d4-a716-446655440001";

function player(overrides: Partial<RoomPlayer>): RoomPlayer {
  return {
    displayName: "Frodo",
    id: me,
    isConnected: true,
    isDrawer: false,
    isHost: false,
    principalType: "guest",
    score: 0,
    totalScore: null,
    ...overrides,
  };
}

function renderPanel(players: RoomPlayer[], phase: RoomSnapshot["phase"]) {
  render(
    <PlayersPanel
      botControls={{
        addBot: vi.fn(),
        botProfiles: [],
        errorMessage: null,
        pendingBotProfileId: null,
        removeBot: vi.fn(),
        status: "ready",
      }}
      currentPlayerId={me}
      isCurrentPlayerHost={false}
      roomCode={"ROOM01" as RoomCode}
      roomSnapshot={{
        ...createPlaceholderRoomSnapshot({
          display_name: "Frodo",
          id: me,
          type: "guest",
        }),
        phase,
        players,
      }}
    />,
  );
}

function card(state: RegExp) {
  const element = screen.getByText(state).closest<HTMLElement>("li");
  expect(element).not.toBeNull();
  return within(element!);
}

describe("PlayersPanel", () => {
  it("ranks by total score and shows the round score next to it", () => {
    renderPanel(
      [
        player({ score: 90, totalScore: 90 }),
        player({ displayName: "Sam", id: other, score: 10, totalScore: 250 }),
      ],
      "active_round",
    );

    expect(
      screen.getAllByText(/^(Frodo|Sam)$/).map((name) => name.textContent),
    ).toEqual(["Sam", "Frodo"]);
    expect(screen.getByText("250")).toBeInTheDocument();
    expect(screen.getByText("+10")).toBeInTheDocument();
  });

  it("falls back to the round score of an older server", () => {
    renderPanel([player({ score: 40 })], "active_round");

    expect(screen.getByText("40")).toBeInTheDocument();
    expect(screen.queryByText("+40")).not.toBeInTheDocument();
  });

  it("marks a player who lost connection as reconnecting", () => {
    renderPanel(
      [
        player({}),
        player({ displayName: "Sam", id: other, isConnected: false }),
      ],
      "active_round",
    );

    expect(card(/Reconnecting/).getByText("Sam")).toBeInTheDocument();
  });

  it("marks only the current player as you when names are equal", () => {
    renderPanel(
      [player({ isHost: false }), player({ id: other, isHost: true })],
      "lobby",
    );

    expect(screen.getAllByText("Frodo")).toHaveLength(2);
    expect(card(/^You/).queryByText(/host/i)).not.toBeInTheDocument();
  });
});
