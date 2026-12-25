"use client";

import { useLayoutEffect, type RefObject } from "react";

import { animate, EASE_OUT } from "@/features/rooms/motion";

const SHOWN = { opacity: 1, transform: "none" };

/** On arrival the sheet lands on the map, then the rest settles around it. */
export function useRoomEntrance(roomRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const room = roomRef.current;
    const enter = (
      selector: string,
      from: string,
      duration: number,
      delay: number,
    ) =>
      animate(
        room?.querySelector(selector),
        [{ opacity: 0, transform: from }, SHOWN],
        { delay, duration, easing: EASE_OUT, fill: "backwards" },
      );

    const animations = [
      enter(".rm-head", "translateY(-48px)", 420, 60),
      enter(
        ".rm-sheet",
        "translateY(70px) rotate(-1.6deg) scale(1.03)",
        760,
        60,
      ),
      enter(".rm-side", "translateY(-70px)", 640, 220),
      ...[".rm-setup", ".rm-feed", ".rm-tools", ".rm-bar"].map(
        (selector, index) =>
          enter(selector, "translateY(24px)", 480, 300 + index * 60),
      ),
    ];

    return () => animations.forEach((animation) => animation?.cancel());
  }, [roomRef]);
}
