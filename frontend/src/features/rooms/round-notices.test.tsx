import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createStrokeStore } from "@/features/drawing/stroke-store";
import {
  createPlaceholderRoomSnapshot,
  type RoomSnapshot,
} from "@/features/rooms/room-state";
import { RoundTimer } from "@/features/rooms/round-timer";
import { RoundBreak, useRoundStart } from "@/features/rooms/round-transition";

const start = Date.parse("2026-07-09T10:00:00Z");
const frodo = "550e8400-e29b-41d4-a716-446655440000";

const activeRound: RoomSnapshot = {
  ...createPlaceholderRoomSnapshot({
    display_name: "Frodo",
    id: frodo,
    type: "guest",
  }),
  gameId: "550e8400-e29b-41d4-a716-446655440010",
  phase: "active_round",
  roundEndsAt: "2026-07-09T10:01:00Z",
  roundLabel: "Round 1 of 3",
  roundNumber: 1,
  roundStartedAt: "2026-07-09T10:00:00Z",
  serverTime: "2026-07-09T10:00:00Z",
  totalRounds: 3,
};
const pause: RoomSnapshot = { ...activeRound, phase: "round_cooldown" };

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
      advance(second === 0 ? 10 : 1_000);
      announcements.add(live?.textContent ?? "missing");
    }

    expect([...announcements]).toEqual([
      "",
      "Less than 30 seconds left.",
      "Less than 10 seconds left.",
      "Less than 5 seconds left.",
      "Time is up.",
    ]);
    expect(document.querySelectorAll("[aria-live]")).toHaveLength(1);
    expect(screen.getByText("0")).toBeInTheDocument();
  });

  it("follows the clock of the server", () => {
    render(
      <RoundTimer
        roomSnapshot={{ ...activeRound, serverTime: "2026-07-09T10:00:20Z" }}
      />,
    );
    advance(10);
    expect(screen.getByText("40")).toBeInTheDocument();
  });
});

describe("useRoundStart", () => {
  function Start({ roomSnapshot }: { roomSnapshot: RoomSnapshot }) {
    return <p>{useRoundStart(roomSnapshot) === null ? "quiet" : "announced"}</p>;
  }
  const lateRound = { ...activeRound, serverTime: "2026-07-09T10:00:30Z" };

  it.each([
    ["announces a round that starts", pause, activeRound, "announced"],
    ["is quiet about a round that is long under way", pause, lateRound, "quiet"],
    ["is quiet about the round it finds", activeRound, activeRound, "quiet"],
    ["is quiet in the break", activeRound, pause, "quiet"],
  ])("%s", (_name, before, after, text) => {
    const { rerender } = render(<Start roomSnapshot={before} />);
    expect(screen.getByText("quiet")).toBeInTheDocument();

    rerender(<Start roomSnapshot={after} />);
    expect(screen.getByText(text)).toBeInTheDocument();

    // A later snapshot of the same round changes nothing.
    rerender(<Start roomSnapshot={{ ...after, serverTime: lateRound.serverTime }} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});

describe("the break between rounds", () => {
  const strokeStore = createStrokeStore();

  function breakPage(roomSnapshot: RoomSnapshot, word: string | null = null) {
    return (
      <RoundBreak
        currentPlayerId={frodo}
        isLive
        roomSnapshot={roomSnapshot}
        strokeStore={strokeStore}
        word={word}
      />
    );
  }

  it("offers a way out when the next round does not come", () => {
    const { rerender } = render(breakPage(activeRound));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    rerender(breakPage(pause));
    expect(screen.getByText("Round 1 is over")).toBeInTheDocument();
    advance(14_000);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();

    advance(1_000);
    expect(
      screen.getByRole("link", { name: "Leave this room" }),
    ).toHaveAttribute("href", "/");

    rerender(breakPage({ ...pause, phase: "ended" }));
    advance(500);
    expect(screen.queryByText("Round 1 is over")).not.toBeInTheDocument();
  });

  it("shows the drawing, and the word only to those who know it", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    strokeStore.replace([
      { brush_size: 0.01, color: "#000000", from_x: 0, from_y: 0, to_x: 1, to_y: 1 },
    ]);
    strokeStore.replace([]);

    const { rerender, container } = render(breakPage(pause));
    expect(
      screen.getByRole("img", { name: "The drawing of this round" }),
    ).toBeInTheDocument();
    expect(container.querySelector("figcaption b")).toBeNull();

    rerender(breakPage(pause, "mountain"));
    expect(screen.getByText("mountain")).toBeInTheDocument();
  });
});
