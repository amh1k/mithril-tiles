"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { animate, EASE_OUT } from "@/features/rooms/motion";
import type { RoomSnapshot } from "@/features/rooms/room-state";

const URGENT_SECONDS = 10;
/** A larger difference means that a clock was set anew. */
const MAX_DELAY_MS = 5_000;
const WAVES = 8;
const ROUTE_HEIGHT = 18;

type RoundClock = {
  durationMs: number;
  endsAtMs: number;
  /** How far the clock of the server is ahead of this one. */
  serverOffsetMs: number;
};

function useRoundClock(roomSnapshot: RoomSnapshot): RoundClock | null {
  const { phase, roundEndsAt, roundStartedAt, serverTime } = roomSnapshot;
  const [offsetMs, setOffsetMs] = useState<number | null>(null);

  useEffect(() => {
    const serverTimeMs = Date.parse(serverTime ?? "");
    if (Number.isNaN(serverTimeMs)) {
      return;
    }

    const measuredMs = serverTimeMs - Date.now();
    const updateOffset = window.setTimeout(() => {
      // The largest value had the shortest way, so it is the most exact one.
      setOffsetMs((currentMs) =>
        currentMs === null || currentMs - measuredMs > MAX_DELAY_MS
          ? measuredMs
          : Math.max(currentMs, measuredMs),
      );
    }, 0);

    return () => window.clearTimeout(updateOffset);
  }, [serverTime]);

  const endsAtMs = Date.parse(roundEndsAt ?? "");
  const durationMs = endsAtMs - Date.parse(roundStartedAt ?? "");
  if (phase !== "active_round" || Number.isNaN(endsAtMs)) {
    return null;
  }
  return {
    durationMs: durationMs || 0,
    endsAtMs,
    serverOffsetMs: offsetMs ?? 0,
  };
}

/** Announced to screen readers when reached, instead of every second. */
function timeAnnouncement(remainingSeconds: number): string {
  if (remainingSeconds === 0) {
    return "Time is up.";
  }

  const milestone = [5, 10, 30].find((seconds) => remainingSeconds <= seconds);
  return milestone === undefined
    ? ""
    : `Less than ${milestone} seconds left.`;
}

/**
 * The route along the top of the sheet: one dash for every second of the round,
 * and a traveller who uses them up. It keeps its place while no round runs.
 */
export function RoundTimer({ roomSnapshot }: { roomSnapshot: RoomSnapshot }) {
  const clock = useRoundClock(roomSnapshot);

  return clock === null ? (
    <div className="rm-route" aria-hidden="true" />
  ) : (
    <RunningTimer key={clock.endsAtMs} clock={clock} />
  );
}

function RunningTimer({ clock }: { clock: RoundClock }) {
  const { durationMs, endsAtMs, serverOffsetMs } = clock;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const secondsRef = useRef<HTMLParagraphElement | null>(null);
  const remainingSeconds = Math.max(
    0,
    Math.ceil((endsAtMs - (nowMs + serverOffsetMs)) / 1000),
  );
  const isUrgent = remainingSeconds <= URGENT_SECONDS;

  useEffect(() => {
    let timeout: number;

    // Waits for the next full second, so the number changes when it should.
    function tick() {
      const now = Date.now();
      setNowMs(now);
      const leftMs = endsAtMs - (now + serverOffsetMs);
      if (leftMs > 0) {
        timeout = window.setTimeout(tick, (leftMs % 1000) + 5);
      }
    }

    timeout = window.setTimeout(tick, 0);
    return () => window.clearTimeout(timeout);
  }, [endsAtMs, serverOffsetMs]);

  useEffect(() => {
    if (remainingSeconds > 0 && remainingSeconds <= URGENT_SECONDS) {
      animate(
        secondsRef.current,
        [{ transform: "scale(1.35)" }, { transform: "scale(1)" }],
        { duration: 420, easing: EASE_OUT },
      );
    }
  }, [remainingSeconds]);

  return (
    <section aria-label="Round timer">
      <p aria-live="polite" className="sr-only">
        {timeAnnouncement(remainingSeconds)}
      </p>
      <p
        ref={secondsRef}
        className={isUrgent ? "rm-secs is-urgent" : "rm-secs"}
      >
        {remainingSeconds}
        <span className="sr-only"> seconds left</span>
      </p>
      <Route
        durationMs={durationMs}
        isUrgent={isUrgent}
        startedAtMs={endsAtMs - durationMs - serverOffsetMs}
      />
    </section>
  );
}

type RouteProps = {
  durationMs: number;
  isUrgent: boolean;
  /** In the time of this clock. */
  startedAtMs: number;
};

function Route({ durationMs, isUrgent, startedAtMs }: RouteProps) {
  const routeRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const route = routeRef.current;
    if (route === null || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => setWidth(route.clientWidth));
    observer.observe(route);
    return () => observer.disconnect();
  }, []);

  // The browser moves the parts by itself for the whole round. In percent of
  // their width, so that a new size of the sheet does not matter.
  useLayoutEffect(() => {
    const route = routeRef.current;
    if (route === null || durationMs <= 0) {
      return;
    }

    const moves: Array<[string, Keyframe[]]> = [
      [".rm-route-clip", slide(100)],
      [".rm-route-left", slide(-100)],
      [".rm-track", slide(100)],
      [".rm-traveller", climb()],
    ];
    const animations = moves.map(([selector, frames]) => {
      // Not a decoration: it shows the time, also with reduced motion.
      const animation = route
        .querySelector(selector)
        ?.animate?.(frames, { duration: durationMs, fill: "both" });
      if (animation !== undefined) {
        animation.currentTime = Math.min(
          durationMs,
          Math.max(0, Date.now() - startedAtMs),
        );
      }
      return animation;
    });

    return () => animations.forEach((animation) => animation?.cancel());
  }, [durationMs, startedAtMs]);

  return (
    <div
      ref={routeRef}
      aria-hidden="true"
      className={isUrgent ? "rm-route is-urgent" : "rm-route"}
    >
      <div className="rm-route-used">
        <RoutePath seconds={durationMs / 1000} width={width} />
      </div>
      <div className="rm-route-clip">
        <div className="rm-route-left">
          <RoutePath seconds={durationMs / 1000} showsGoal width={width} />
        </div>
      </div>
      <div className="rm-track">
        <i className="rm-traveller" />
      </div>
    </div>
  );
}

function slide(percent: number): Keyframe[] {
  return [
    { transform: "translateX(0)" },
    { transform: `translateX(${percent}%)` },
  ];
}

/** Follows the waves of the path up and down. */
function climb(): Keyframe[] {
  const steps = WAVES * 6;
  return Array.from({ length: steps + 1 }, (_, step) => ({
    transform: `translateY(${-Math.sin((step / steps) * WAVES * Math.PI) * 3.5}px)`,
  }));
}

function RoutePath({
  seconds,
  showsGoal = false,
  width,
}: {
  seconds: number;
  showsGoal?: boolean;
  width: number;
}) {
  if (width === 0 || seconds <= 0) {
    return null;
  }

  const step = width / WAVES;
  const waves = Array.from(
    { length: WAVES },
    (_, wave) => ` q${step / 2} ${wave % 2 === 0 ? -7 : 7} ${step} 0`,
  ).join("");

  return (
    <svg
      height={ROUTE_HEIGHT}
      viewBox={`0 0 ${width} ${ROUTE_HEIGHT}`}
      width={width}
    >
      <path d={`M0 9${waves}`} pathLength={seconds} />
      {showsGoal && (
        <path className="x" d={`M${width - 12} 3 l10 12 m0 -12 l-10 12`} />
      )}
    </svg>
  );
}
