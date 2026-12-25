"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { buttonVariants } from "@/components/ui/button";
import type { RoomSnapshot } from "@/features/rooms/room-state";

const LONG_WAIT_MS = 15_000;

type RoundTransition = {
  key: string;
  title: string;
  description: string;
  tone: "start" | "break";
};

/** The announcement to show when a round starts or ends, if any. */
export function useRoundTransition(
  roomSnapshot: RoomSnapshot,
): RoundTransition | null {
  const [roundTransition, setRoundTransition] =
    useState<RoundTransition | null>(null);
  const previousRoundTransitionKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const transitionKey = `${roomSnapshot.phase}:${roomSnapshot.gameId ?? "none"}:${roomSnapshot.roundStartedAt ?? roomSnapshot.roundLabel}`;

    if (previousRoundTransitionKeyRef.current === null) {
      previousRoundTransitionKeyRef.current = transitionKey;
      return;
    }

    if (previousRoundTransitionKeyRef.current === transitionKey) {
      return;
    }

    const updateTransition = window.setTimeout(() => {
      previousRoundTransitionKeyRef.current = transitionKey;

      if (roomSnapshot.phase === "active_round") {
        setRoundTransition({
          key: transitionKey,
          title: roomSnapshot.roundLabel,
          description:
            roomSnapshot.drawerName === null
              ? "A new round has begun."
              : `${roomSnapshot.drawerName} takes the quill.`,
          tone: "start",
        });
      } else if (roomSnapshot.phase === "round_cooldown") {
        setRoundTransition({
          key: transitionKey,
          title: "Round complete",
          description:
            "Gather your guesses. The next parchment is being prepared.",
          tone: "break",
        });
      } else {
        setRoundTransition(null);
      }
    }, 0);

    return () => window.clearTimeout(updateTransition);
  }, [
    roomSnapshot.drawerName,
    roomSnapshot.gameId,
    roomSnapshot.phase,
    roomSnapshot.roundLabel,
    roomSnapshot.roundStartedAt,
  ]);

  useEffect(() => {
    if (roundTransition === null || roundTransition.tone !== "start") {
      return;
    }

    const timeout = window.setTimeout(() => {
      setRoundTransition((currentTransition) =>
        currentTransition?.key === roundTransition.key ? null : currentTransition,
      );
    }, 2200);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [roundTransition]);

  return roundTransition;
}

type RoundTransitionOverlayProps = {
  transition: RoundTransition | null;
};

export function RoundTransitionOverlay({ transition }: RoundTransitionOverlayProps) {
  if (transition === null) {
    return null;
  }

  const isRoundStart = transition.tone === "start";

  return (
    <div
      className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[#2b1e12]/35 px-4 backdrop-blur-[2px] animate-in fade-in duration-300"
      role="status"
      aria-live="polite"
    >
      <div
        className={`panel-enter relative w-full max-w-lg overflow-hidden rounded-3xl border px-8 py-7 text-center shadow-2xl ${
          isRoundStart
            ? "border-[#bba88d]/70 bg-[#2b1e12]/95 text-[#f4ead7]"
            : "border-[#946440]/75 bg-[#bba88d]/95 text-[#2b1e12]"
        }`}
      >
        <div className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-current to-transparent opacity-50" />
        <div className="absolute -left-12 top-1/2 h-24 w-24 -translate-y-1/2 rounded-full bg-current/10 blur-2xl" />
        <div className="absolute -right-12 top-1/2 h-24 w-24 -translate-y-1/2 rounded-full bg-current/10 blur-2xl" />

        <p className="relative text-xs font-bold uppercase tracking-[0.34em] opacity-80">
          {isRoundStart ? "New parchment" : "Interlude"}
        </p>
        <h2 className="relative mt-2 font-serif text-3xl font-bold sm:text-4xl">
          {transition.title}
        </h2>
        <p className="relative mt-3 text-sm font-medium opacity-85">
          {transition.description}
        </p>
        <div className="relative mt-6 h-px overflow-hidden bg-current/20">
          <span className="absolute inset-y-0 left-0 w-1/2 bg-current/80 motion-safe:animate-[hero-scan_2.2s_ease-in-out_infinite]" />
        </div>
        {!isRoundStart && <LongWaitExit key={transition.key} />}
      </div>
    </div>
  );
}

/** Breaks last a few seconds. If one does not end, the player may leave. */
function LongWaitExit() {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const timeout = window.setTimeout(() => setIsVisible(true), LONG_WAIT_MS);
    return () => window.clearTimeout(timeout);
  }, []);

  if (!isVisible) {
    return null;
  }

  return (
    <div className="status-enter pointer-events-auto relative mt-5 space-y-3">
      <p className="text-sm font-medium">
        The next round is taking longer than usual.
      </p>
      <Link className={buttonVariants({ variant: "outline" })} href="/play">
        Leave this room
      </Link>
    </div>
  );
}
