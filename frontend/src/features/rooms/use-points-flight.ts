"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { RoomGuessResult } from "@/features/realtime/use-room-socket";
import {
  animate,
  EASE_OUT,
  EASE_STAMP,
  prefersReducedMotion,
} from "@/features/rooms/motion";
import type { PointsInFlight } from "@/features/rooms/room-state";

const FLIGHT_MS = 760;
/** The seal is stamped on the sheet before the own points rise from it. */
const STAMP_MS = 520;

type PointsFlightOptions = {
  currentPlayerId: string;
  guessResults: RoomGuessResult[];
  roomRef: RefObject<HTMLElement | null>;
};

/**
 * Lets the points of every new correct guess fly to the shield of its player.
 * Until they land, the score and the order of the players wait for them.
 * Results that were there before the room opened are not repeated.
 */
export function usePointsFlight({
  currentPlayerId,
  guessResults,
  roomRef,
}: PointsFlightOptions): PointsInFlight {
  const [firstNewId] = useState(() => (guessResults.at(-1)?.id ?? 0) + 1);
  const [landedIds, setLandedIds] = useState<ReadonlySet<number>>(new Set());
  const startedIdsRef = useRef(new Set<number>());
  const timersRef = useRef(new Set<number>());
  const coinsRef = useRef(new Set<HTMLElement>());

  useEffect(() => {
    function later(ms: number, run: () => void) {
      const timer = window.setTimeout(() => {
        timersRef.current.delete(timer);
        run();
      }, ms);
      timersRef.current.add(timer);
    }

    for (const { id, result } of guessResults) {
      if (id < firstNewId || startedIdsRef.current.has(id)) {
        continue;
      }
      startedIdsRef.current.add(id);

      const land = () => setLandedIds((ids) => new Set(ids).add(id));
      const isMine = result.participant_id === currentPlayerId;
      if (document.hidden || prefersReducedMotion()) {
        later(0, land);
        continue;
      }
      later(isMine ? STAMP_MS : 0, () => {
        const room = roomRef.current;
        const start =
          room &&
          (visible(
            room.querySelector(isMine ? "[data-stamp]" : `[data-entry="${id}"]`),
          ) ??
            room.querySelector(".rm-paper"));
        const goal = room && findBadge(room, result.participant_id);
        const coin =
          room && start && goal
            ? fly(room, start, goal, result.points_awarded)
            : null;
        if (coin !== null) {
          coinsRef.current.add(coin);
        }
        later(coin === null ? 0 : FLIGHT_MS, () => {
          coin?.remove();
          if (coin !== null) {
            coinsRef.current.delete(coin);
          }
          land();
        });
      });
    }
  }, [currentPlayerId, firstNewId, guessResults, roomRef]);

  // Apart from the above, which runs again while points are in the air.
  useEffect(() => {
    const startedIds = startedIdsRef.current;
    const timers = timersRef.current;
    const coins = coinsRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      coins.forEach((coin) => coin.remove());
      timers.clear();
      coins.clear();
      startedIds.clear();
    };
  }, []);

  // The shield takes the blow, once the new score is on the screen.
  const greetedIdsRef = useRef(new Set<number>());
  useEffect(() => {
    for (const { id, result } of guessResults) {
      if (!landedIds.has(id) || greetedIdsRef.current.has(id)) {
        continue;
      }
      greetedIdsRef.current.add(id);
      const badge =
        roomRef.current && findBadge(roomRef.current, result.participant_id);
      animate(
        badge,
        [
          { transform: "scale(1)" },
          { offset: 0.3, transform: "scale(1.28) rotate(-5deg)" },
          { transform: "scale(1)" },
        ],
        { duration: 480, easing: EASE_OUT },
      );
      animate(
        badge?.querySelector(".rm-mini"),
        [
          { opacity: 0, transform: "scale(2.6) rotate(-30deg)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        { duration: 380, easing: EASE_STAMP },
      );
    }
  }, [guessResults, landedIds, roomRef]);

  return useMemo(() => {
    const inFlight: Record<string, number> = {};
    for (const { id, result } of guessResults) {
      if (id >= firstNewId && !landedIds.has(id)) {
        inFlight[result.participant_id] = result.points_awarded;
      }
    }
    return inFlight;
  }, [firstNewId, guessResults, landedIds]);
}

function findBadge(room: HTMLElement, playerId: string) {
  return room.querySelector<HTMLElement>(
    `[data-player="${CSS.escape(playerId)}"] .rm-badge`,
  );
}

function visible(element: Element | null): Element | null {
  return element !== null && element.getBoundingClientRect().width > 0
    ? element
    : null;
}

/** Returns the flying coin, or null if this browser cannot animate it. */
function fly(
  room: HTMLElement,
  start: Element,
  goal: Element,
  points: number,
): HTMLElement | null {
  const layer = room.querySelector(".rm-fly");
  const [from, to, frame] = [start, goal, room].map((element) =>
    element.getBoundingClientRect(),
  );
  if (layer === null || typeof layer.animate !== "function" || !to.width) {
    return null;
  }

  const x0 = from.left + from.width / 2 - frame.left;
  const y0 = from.top + from.height / 2 - frame.top;
  const x1 = to.left + to.width / 2 - frame.left;
  const y1 = to.top + to.height / 2 - frame.top;
  const peak = Math.max(20, Math.min(y0, y1) - 90);

  // One element for each direction, so that together they draw an arc.
  const coin = document.createElement("i");
  const face = document.createElement("b");
  face.textContent = `+${points}`;
  coin.append(face);
  layer.append(coin);
  coin.animate(
    [
      { transform: `translateX(${x0}px)` },
      { transform: `translateX(${x1}px)` },
    ],
    { duration: FLIGHT_MS, easing: "cubic-bezier(.4,0,.5,1)", fill: "both" },
  );
  face.animate(
    [
      {
        easing: "cubic-bezier(.2,.7,.4,1)",
        opacity: 0,
        transform: `translateY(${y0}px) scale(.5)`,
      },
      {
        easing: "cubic-bezier(.6,0,.9,.5)",
        offset: 0.45,
        opacity: 1,
        transform: `translateY(${peak}px) scale(1.25)`,
      },
      { opacity: 1, transform: `translateY(${y1}px) scale(.7)` },
    ],
    { duration: FLIGHT_MS, fill: "both" },
  );
  return coin;
}
