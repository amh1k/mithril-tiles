import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createPlaceholderRoomSnapshot,
  type RoomSnapshot,
} from "@/features/rooms/room-state";
import { RoundTimer } from "@/features/rooms/round-timer";
import {
  RoundTransitionOverlay,
  useRoundTransition,
} from "@/features/rooms/round-transition";

const start = Date.parse("2026-07-09T10:00:00Z");

const activeRound: RoomSnapshot = {
  ...createPlaceholderRoomSnapshot({
    display_name: "Frodo",
    id: "550e8400-e29b-41d4-a716-446655440000",
    type: "guest",
  }),
  gameId: "550e8400-e29b-41d4-a716-446655440010",
  phase: "active_round",
  roundEndsAt: "2026-07-09T10:01:00Z",
  roundLabel: "Round 1 of 3",
  roundStartedAt: "2026-07-09T10:00:00Z",
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
});

afterEach(() => vi.useRealTimers());

function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

describe("RoundTimer", () => {
  it("announces a few milestones, not every second", () => {
    render(<RoundTimer roomSnapshot={activeRound} />);
    const live = document.querySelector("[aria-live]");
    const announcements = new Set<string>();

    for (let second = 0; second <= 60; second++) {
      advance(second === 0 ? 0 : 1_000);
      announcements.add(live?.textContent ?? "missing");
      expect(live).not.toHaveTextContent(/\d:\d\d/);
    }

    expect([...announcements]).toEqual([
      "",
      "Less than 30 seconds left.",
      "Less than 10 seconds left.",
      "Less than 5 seconds left.",
      "Time is up.",
    ]);
    expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
    expect(screen.getByText("0:00")).toBeInTheDocument();
  });
});

describe("the break between rounds", () => {
  function Overlay({ roomSnapshot }: { roomSnapshot: RoomSnapshot }) {
    return (
      <RoundTransitionOverlay transition={useRoundTransition(roomSnapshot)} />
    );
  }

  it("offers a way out when the next round does not come", () => {
    const { rerender } = render(<Overlay roomSnapshot={activeRound} />);
    const pause: RoomSnapshot = { ...activeRound, phase: "round_cooldown" };
    rerender(<Overlay roomSnapshot={pause} />);
    advance(1);
    expect(screen.getByText("Round complete")).toBeInTheDocument();
    advance(14_000);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();

    advance(1_000);
    const link = screen.getByRole("link", { name: "Leave this room" });
    expect(link).toHaveAttribute("href", "/play");
    expect(link.closest(".pointer-events-auto")).not.toBeNull();

    rerender(<Overlay roomSnapshot={{ ...pause, phase: "ended" }} />);
    advance(1);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
