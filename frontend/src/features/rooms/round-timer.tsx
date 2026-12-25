"use client";

import { useEffect, useState } from "react";

import type { RoomSnapshot } from "@/features/rooms/room-state";

function useRoundTimer(roomSnapshot: RoomSnapshot): {
  label: string;
  remainingSeconds: number;
} | null {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState(0);

  useEffect(() => {
    if (roomSnapshot.serverTime === null) {
      return;
    }

    const serverTimeMs = Date.parse(roomSnapshot.serverTime);

    if (Number.isNaN(serverTimeMs)) {
      return;
    }

    const updateOffset = window.setTimeout(() => {
      setServerClockOffsetMs(serverTimeMs - Date.now());
    }, 0);

    return () => window.clearTimeout(updateOffset);
  }, [roomSnapshot.serverTime]);

  useEffect(() => {
    if (
      roomSnapshot.phase !== "active_round" ||
      roomSnapshot.roundEndsAt === null
    ) {
      return;
    }

    const initialTick = window.setTimeout(() => {
      setNowMs(Date.now());
    }, 0);

    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => {
      window.clearTimeout(initialTick);
      window.clearInterval(interval);
    };
  }, [roomSnapshot.phase, roomSnapshot.roundEndsAt]);

  if (
    roomSnapshot.phase !== "active_round" ||
    roomSnapshot.roundEndsAt === null
  ) {
    return null;
  }

  const roundEndsAtMs = Date.parse(roomSnapshot.roundEndsAt);

  if (Number.isNaN(roundEndsAtMs)) {
    return null;
  }

  const remainingSeconds = Math.max(
    0,
    Math.ceil((roundEndsAtMs - (nowMs + serverClockOffsetMs)) / 1000),
  );

  return {
    label: formatRemainingTime(remainingSeconds),
    remainingSeconds,
  };
}

function formatRemainingTime(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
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

type RoundTimerProps = {
  roomSnapshot: RoomSnapshot;
};

export function RoundTimer({ roomSnapshot }: RoundTimerProps) {
  const timer = useRoundTimer(roomSnapshot);

  if (timer === null) {
    return null;
  }

  return (
    <section
      className={`mx-auto flex w-full max-w-xl items-center justify-center rounded-2xl border px-4 py-3 text-center shadow-xl transition-colors duration-500 sm:px-6 sm:py-4 ${
        timer.remainingSeconds <= 5
          ? "timer-critical border-[#946440] bg-[#2b1e12] shadow-[#946440]/35"
          : timer.remainingSeconds <= 15
            ? "border-[#946440]/85 bg-[#2b1e12]/95 shadow-[#946440]/20"
            : "border-[#bba88d]/60 bg-[#2b1e12]/90 shadow-[#2b1e12]/20"
      }`}
      aria-label="Round timer"
    >
      <p aria-live="polite" className="sr-only">
        {timeAnnouncement(timer.remainingSeconds)}
      </p>
      <div>
        <p className={`text-xs font-semibold uppercase tracking-[0.28em] ${
          timer.remainingSeconds <= 5 ? "text-[#f0c39b]" : "text-[#bba88d]"
        }`}>
          {timer.remainingSeconds <= 5 ? "Last moments" : "Time remaining"}
        </p>
        <p className={`mt-1 font-serif text-3xl font-bold tabular-nums sm:text-5xl ${
          timer.remainingSeconds <= 5 ? "text-[#f0c39b]" : "text-[#f4ead7]"
        }`}>
          {timer.label}
        </p>
      </div>
    </section>
  );
}
