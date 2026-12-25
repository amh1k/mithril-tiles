import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import type { ResolvedGameFinalScore } from "@/features/rooms/final-scores";
import { GameEndOverlay } from "@/features/rooms/game-end-overlay";
import type { RoomPlayer } from "@/features/rooms/room-state";

function renderOverlay(
  props: Partial<ComponentProps<typeof GameEndOverlay>> = {},
) {
  const onRetry = vi.fn();
  const view = render(
    <GameEndOverlay
      currentPlayerId="550e8400-e29b-41d4-a716-446655440099"
      finalScores={[]}
      finalScoresStatus="idle"
      onRetry={onRetry}
      outcome="completed"
      players={[]}
      {...props}
    />,
  );
  return { ...view, onRetry };
}

function score(
  rank: number,
  type: "bot" | "guest" | "user" | null,
): ResolvedGameFinalScore {
  return {
    created_at: "2026-07-07T00:00:00Z",
    final_rank: rank,
    final_score: 100 - rank,
    game_id: "550e8400-e29b-41d4-a716-446655440010",
    id: `550e8400-e29b-41d4-a716-44665544002${rank}`,
    is_winner: rank === 1,
    participant_id: `550e8400-e29b-41d4-a716-44665544001${rank}`,
    principal:
      type === null
        ? null
        : {
            display_name: `Player ${rank}`,
            id: `550e8400-e29b-41d4-a716-44665544003${rank}`,
            type,
          },
  };
}

describe("GameEndOverlay", () => {
  it("stays away while the game runs", () => {
    renderOverlay({ outcome: null });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    ["saving", "idle", "Game over"],
    ["completed", "loading", "Game over"],
    ["completed", "failed", "Game over"],
    ["completed", "ready", "Game over"],
    ["abandoned", "idle", "Game abandoned"],
    ["failed", "idle", "Scores not saved"],
  ] as const)(
    "offers a way out when the game is %s and scores are %s",
    (outcome, finalScoresStatus, title) => {
      renderOverlay({ finalScoresStatus, outcome });

      expect(screen.getByRole("dialog", { name: title })).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Choose another room" }),
      ).toHaveAttribute("href", "/play");
    },
  );

  it.each(["failed", "ready"] as const)(
    "can load the scores again when they are %s but missing",
    async (finalScoresStatus) => {
      const user = userEvent.setup();
      const { onRetry } = renderOverlay({ finalScoresStatus });

      await user.click(screen.getByRole("button", { name: "Try again" }));

      expect(onRetry).toHaveBeenCalledOnce();
    },
  );

  it("names the kind of every player below the podium", () => {
    renderOverlay({
      finalScores: [
        score(1, "user"),
        score(2, "user"),
        score(3, "user"),
        score(4, "bot"),
        score(5, "guest"),
        score(6, "user"),
        score(7, null),
      ],
      finalScoresStatus: "ready",
    });

    for (const label of ["Bot", "Guest", "Registered player", "Player"]) {
      expect(screen.getAllByText(label)).toHaveLength(1);
    }
  });

  function tied(ranks: number[], winners: number) {
    return ranks.map((final_rank, index) => ({
      ...score(index + 1, "guest"),
      final_rank,
      is_winner: index < winners,
    }));
  }

  it.each([
    [0, "Final rankings are ready."],
    [1, "Player 1 takes the crown."],
    [2, "Player 1 and Player 2 share the crown."],
    [3, "Player 1, Player 2 and Player 3 share the crown."],
    [5, "Player 1, Player 2 and 3 others share the crown."],
  ])("names and marks all of %i winners", (winners, heading) => {
    renderOverlay({
      finalScores: tied([1, 1, 1, 1, 1], winners).reverse(),
      finalScoresStatus: "ready",
    });

    expect(screen.getByText(heading)).toBeInTheDocument();
    expect(screen.queryAllByText("Winner")).toHaveLength(winners);
  });

  it("orders by rank and keeps tied players in a stable order", () => {
    const scores = tied([1, 1, 3, 4], 2);
    for (const finalScores of [scores, [...scores].reverse()]) {
      const { unmount } = renderOverlay({
        finalScores,
        finalScoresStatus: "ready",
      });
      expect(
        screen.getAllByText(/^Player \d$/).map((name) => name.textContent),
      ).toEqual(["Player 1", "Player 2", "Player 3", "Player 4"]);
      expect(
        screen.getAllByText(/^#\d$/).map((rank) => rank.textContent),
      ).toEqual(["#1", "#1", "#3", "#4"]);
      unmount();
    }
  });

  it("uses the unique names of the room and marks the current player", () => {
    const [first, second, gone] = tied([1, 1, 3], 2).map((item) => ({
      ...item,
      principal: { ...item.principal!, display_name: "Sam" },
    }));
    const player = (id: string, displayName: string): RoomPlayer => ({
      displayName,
      id,
      isConnected: true,
      isDrawer: false,
      isHost: false,
      principalType: "guest",
      score: 0,
      totalScore: null,
    });
    renderOverlay({
      currentPlayerId: second.principal.id,
      finalScores: [
        first,
        second,
        { ...gone, principal: { ...gone.principal, display_name: "Merry" } },
      ],
      finalScoresStatus: "ready",
      players: [
        player(first.principal.id, "Sam"),
        player(second.principal.id, "Sam (2)"),
      ],
    });

    expect(
      screen.getByText("Sam and Sam (2) share the crown."),
    ).toBeInTheDocument();
    expect(screen.getByText("Merry")).toBeInTheDocument();
    expect(screen.getByText("You").closest(".panel-enter")).toHaveTextContent(
      "Sam (2)",
    );
  });

  it("keeps the marks readable on the light dialog", () => {
    renderOverlay({
      currentPlayerId: score(1, "guest").principal!.id,
      finalScores: [score(1, "guest")],
      finalScoresStatus: "ready",
    });

    for (const mark of [
      screen.getByText("Winner"),
      screen.getByText("You"),
      screen.getByRole("link", { name: "Leave completed room" }),
    ]) {
      expect(contrast(mark.className)).toBeGreaterThanOrEqual(4.5);
    }
    expect(screen.getByRole("dialog").innerHTML).not.toMatch(
      /amber|dark:text-/,
    );
  });
});

/** The contrast ratio between the fixed text and background colors (WCAG). */
function contrast(className: string): number {
  const luminance = (property: "bg" | "text") => {
    const hex = new RegExp(`(?:^| )${property}-\\[#([0-9a-f]{6})\\]`).exec(
      className,
    )![1];
    const [red, green, blue] = [0, 2, 4].map((start) => {
      const value = parseInt(hex.slice(start, start + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [dark, light] = [luminance("bg"), luminance("text")].sort(
    (left, right) => left - right,
  );
  return (light + 0.05) / (dark + 0.05);
}
