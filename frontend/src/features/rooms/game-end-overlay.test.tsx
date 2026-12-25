import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import type { ResolvedGameFinalScore } from "@/features/rooms/final-scores";
import { GameEndOverlay } from "@/features/rooms/game-end-overlay";

function renderOverlay(
  props: Partial<ComponentProps<typeof GameEndOverlay>> = {},
) {
  const onRetry = vi.fn();
  render(
    <GameEndOverlay
      finalScores={[]}
      finalScoresStatus="idle"
      onRetry={onRetry}
      outcome="completed"
      {...props}
    />,
  );
  return { onRetry };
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
});
