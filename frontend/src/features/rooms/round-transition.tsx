"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { ShieldBadge } from "@/components/ui/shield-badge";
import { paintStrokes } from "@/features/drawing/drawing-canvas";
import type { StrokeStore } from "@/features/drawing/stroke-store";
import { animate, EASE_IN_OUT, riseIn } from "@/features/rooms/motion";
import type { RoomSnapshot } from "@/features/rooms/room-state";

const LONG_WAIT_MS = 15_000;
/** As long as its animation in room.css. */
const TITLE_MS = 2_350;
/** Later than this, the start of a round is no news any more. */
const FRESH_ROUND_MS = 4_000;
const LEAVING_MS = 460;

/** Which start of a round to announce. Null if none was seen happening. */
export function useRoundStart(roomSnapshot: RoomSnapshot): string | null {
  const key =
    roomSnapshot.phase === "active_round"
      ? `${roomSnapshot.gameId}:${roomSnapshot.roundStartedAt}`
      : null;
  const [seenKey, setSeenKey] = useState(key);
  const [announcedKey, setAnnouncedKey] = useState<string | null>(null);

  if (key !== seenKey) {
    setSeenKey(key);
    const ageMs =
      Date.parse(roomSnapshot.serverTime ?? "") -
      Date.parse(roomSnapshot.roundStartedAt ?? "");
    setAnnouncedKey(key !== null && !(ageMs > FRESH_ROUND_MS) ? key : null);
  }

  return announcedKey === key ? key : null;
}

type RoundTitleProps = {
  drawerWord: string | null;
  isCurrentPlayerDrawer: boolean;
  roomSnapshot: RoomSnapshot;
};

/** Says who draws, for a moment. Give it a new key for every round. */
export function RoundTitle({
  drawerWord,
  isCurrentPlayerDrawer,
  roomSnapshot,
}: RoundTitleProps) {
  const [isOver, setIsOver] = useState(false);

  useEffect(() => {
    const timeout = window.setTimeout(() => setIsOver(true), TITLE_MS);
    return () => window.clearTimeout(timeout);
  }, []);

  if (isOver) {
    return null;
  }

  const drawerName = roomSnapshot.drawerName ?? "Another player";
  return (
    <div className="rm-title" role="status">
      <div className="rm-title-in">
        <ShieldBadge
          name={drawerName}
          seed={roomSnapshot.drawerId ?? undefined}
          size={96}
        />
        <div>
          <p className="display">
            {isCurrentPlayerDrawer
              ? "You draw this round"
              : `${drawerName} draws`}
          </p>
          <p>
            {!isCurrentPlayerDrawer
              ? "Type your guess as soon as you see it."
              : drawerWord === null
                ? "Your word is on its way."
                : `Your word is ${drawerWord}.`}
          </p>
        </div>
      </div>
    </div>
  );
}

type RoundBreakProps = {
  currentPlayerId: string;
  /** False if the break had begun before this player came. */
  isLive: boolean;
  roomSnapshot: RoomSnapshot;
  strokeStore: StrokeStore;
  /** Null if this player never learned the word. */
  word: string | null;
};

/** The page between two rounds. It is thrown aside when the next one starts. */
export function RoundBreak(props: RoundBreakProps) {
  const { roomSnapshot, word } = props;
  const isBreak = roomSnapshot.phase === "round_cooldown";
  // The next round clears the scores, so the leaving page needs the old ones.
  const [shown, setShown] = useState<RoundBreakProps | null>(null);
  if (
    isBreak &&
    (shown?.roomSnapshot !== roomSnapshot || shown.word !== word)
  ) {
    setShown(props);
  }

  useEffect(() => {
    if (isBreak) {
      return;
    }
    const timeout = window.setTimeout(() => setShown(null), LEAVING_MS);
    return () => window.clearTimeout(timeout);
  }, [isBreak]);

  const page = isBreak ? props : shown;
  return page === null ? null : (
    <BreakPage
      key={page.roomSnapshot.roundNumber}
      {...page}
      isLeaving={!isBreak}
    />
  );
}

function BreakPage({
  currentPlayerId,
  isLeaving,
  isLive,
  roomSnapshot,
  strokeStore,
  word,
}: RoundBreakProps & { isLeaving: boolean }) {
  const pageRef = useRef<HTMLDivElement | null>(null);
  const [strokes] = useState(() => strokeStore.getClearedStrokes());
  const { drawerId, drawerName, players, roundNumber, totalRounds } =
    roomSnapshot;
  const ranked = [...players].sort((left, right) => right.score - left.score);
  const isLastRound = roundNumber !== null && roundNumber === totalRounds;

  useLayoutEffect(() => {
    const page = pageRef.current;
    const picture = page?.querySelector("canvas") ?? null;
    if (picture !== null) {
      paintStrokes(picture, strokes);
    }

    const from = page?.getBoundingClientRect();
    const to = picture?.getBoundingClientRect();
    const animations =
      isLive && from !== undefined && to !== undefined && to.width > 0
        ? [
            // The drawing itself shrinks from the full sheet into its frame.
            animate(
              picture,
              [
                {
                  transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})`,
                  transformOrigin: "0 0",
                },
                { transform: "none", transformOrigin: "0 0" },
              ],
              { duration: 680, easing: EASE_IN_OUT },
            ),
            riseIn(page?.querySelector("h2"), 480),
            ...Array.from(page?.querySelectorAll("li") ?? [], (row, index) =>
              riseIn(row, 540 + index * 60),
            ),
          ]
        : [riseIn(page)];

    return () => animations.forEach((animation) => animation?.cancel());
  }, [isLive, strokes]);

  return (
    <div
      ref={pageRef}
      className={isLeaving ? "rm-break is-leaving" : "rm-break"}
      inert={isLeaving}
    >
      <figure>
        {strokes.length > 0 ? (
          <canvas
            aria-label="The drawing of this round"
            height={480}
            role="img"
            width={640}
          />
        ) : (
          <p className="rm-unseen">There is no drawing to show.</p>
        )}
        <figcaption>
          {word !== null && <b className="display">{word}</b>}
          <span>
            Drawn by{" "}
            {drawerId === currentPlayerId
              ? "you"
              : (drawerName ?? "a player who left")}
          </span>
        </figcaption>
      </figure>
      <div className="rm-tally" role="status">
        <h2 className="display">
          {roundNumber === null ? "The round" : `Round ${roundNumber}`} is over
        </h2>
        <ul>
          {ranked.map((player) => (
            <li key={player.id}>
              <ShieldBadge
                host={player.isHost}
                name={player.displayName}
                seed={player.id}
                size={32}
              />
              <span>{player.displayName}</span>
              <b>{player.score > 0 ? `+${player.score}` : "0"}</b>
            </li>
          ))}
        </ul>
        {!isLeaving && <NextStep isLastRound={isLastRound} />}
      </div>
    </div>
  );
}

/** Breaks last a few seconds. If one does not end, the player may leave. */
function NextStep({ isLastRound }: { isLastRound: boolean }) {
  const [isLong, setIsLong] = useState(false);

  useEffect(() => {
    const timeout = window.setTimeout(() => setIsLong(true), LONG_WAIT_MS);
    return () => window.clearTimeout(timeout);
  }, []);

  if (isLong) {
    return (
      <p>
        This is taking longer than usual.{" "}
        <Link href="/">Leave this room</Link>
      </p>
    );
  }
  return (
    <p>
      {isLastRound
        ? "Counting the points of the game."
        : "The next round starts in a moment."}
    </p>
  );
}
