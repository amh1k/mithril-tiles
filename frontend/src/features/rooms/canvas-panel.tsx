"use client";

import { useEffect, useRef, useState } from "react";

import { Icon } from "@/components/ui/icon";
import { DrawingCanvas } from "@/features/drawing/drawing-canvas";
import type { StrokeStore } from "@/features/drawing/stroke-store";
import type { DrawStroke } from "@/features/realtime/protocol";
import {
  BRUSH_SIZES,
  DRAWING_COLORS,
  DrawingTools,
  ERASER_COLOR,
} from "@/features/rooms/drawing-tools";
import { FoundSeal } from "@/features/rooms/found-seal";
import { MaskedWord } from "@/features/rooms/masked-word";
import { animate, EASE_OUT } from "@/features/rooms/motion";
import type { RoomSnapshot } from "@/features/rooms/room-state";
import {
  RoundBreak,
  RoundTitle,
  useRoundStart,
} from "@/features/rooms/round-transition";
import { RoundTimer } from "@/features/rooms/round-timer";

type CanvasPanelProps = {
  /** True while this player's strokes reach the other players. */
  canDraw: boolean;
  currentPlayerId: string;
  drawerWord: string | null;
  /** The points for finding the word, or null while it is not found. */
  foundPoints: number | null;
  guesserWord: string | null;
  isCurrentPlayerDrawer: boolean;
  /** Whether the word was found just now, and not before this page opened. */
  isFindLive: boolean;
  /** The word of the last round, if this player learned it. */
  knownWord: string | null;
  onStroke: (stroke: DrawStroke) => void;
  roomSnapshot: RoomSnapshot;
  strokeStore: StrokeStore;
};

/** The sheet in the middle of the table and the tools below it. */
export function CanvasPanel({
  canDraw,
  currentPlayerId,
  drawerWord,
  foundPoints,
  guesserWord,
  isCurrentPlayerDrawer,
  isFindLive,
  knownWord,
  onStroke,
  roomSnapshot,
  strokeStore,
}: CanvasPanelProps) {
  const [drawingColor, setDrawingColor] = useState(DRAWING_COLORS[0].value);
  const [brushSize, setBrushSize] = useState(BRUSH_SIZES[1].value);
  const { drawerName, phase, roundStartedAt } = roomSnapshot;
  const isActiveRound = phase === "active_round";
  // Practice stays on this screen, and the first round clears it.
  const isPracticing = phase === "lobby";
  const roundStart = useRoundStart(roomSnapshot);
  const [firstPhase] = useState(phase);
  const [sawOtherPhase, setSawOtherPhase] = useState(false);
  if (!sawOtherPhase && phase !== firstPhase) {
    setSawOtherPhase(true);
  }

  return (
    <>
      <div className="rm-sheet" data-flip="scale">
        <div className="rm-strip">
          <p className="rm-who">
            {isPracticing ? (
              "Practice sheet"
            ) : !isActiveRound ? (
              ""
            ) : isCurrentPlayerDrawer ? (
              "Your turn to draw"
            ) : (
              <>
                <span className="rm-who-name">
                  {drawerName ?? "The drawer"}
                </span>{" "}
                is drawing
              </>
            )}
          </p>
          <div className="rm-word">
            {isActiveRound && isCurrentPlayerDrawer && drawerWord !== null && (
              <p className="display rm-yours">
                <span className="sr-only">Your word: </span>
                {drawerWord}
              </p>
            )}
            {isActiveRound && !isCurrentPlayerDrawer && (
              <MaskedWord
                key={roundStartedAt}
                isFound={foundPoints !== null}
                word={
                  foundPoints === null
                    ? guesserWord
                    : (knownWord ?? guesserWord)
                }
              />
            )}
          </div>
        </div>
        <RoundTimer roomSnapshot={roomSnapshot} />
        <div className="rm-paper">
          <DrawingCanvas
            brushSize={brushSize}
            color={drawingColor}
            disabled={!canDraw && !isPracticing}
            isErasing={drawingColor === ERASER_COLOR}
            onStroke={canDraw ? onStroke : undefined}
            showsPen={isActiveRound && !isCurrentPlayerDrawer}
            strokeStore={strokeStore}
          />
          {isPracticing && <PracticeHint strokeStore={strokeStore} />}
          <RoundBreak
            currentPlayerId={currentPlayerId}
            isLive={sawOtherPhase}
            roomSnapshot={roomSnapshot}
            strokeStore={strokeStore}
            word={knownWord}
          />
          {roundStart !== null && (
            <RoundTitle
              key={roundStart}
              drawerWord={drawerWord}
              isCurrentPlayerDrawer={isCurrentPlayerDrawer}
              roomSnapshot={roomSnapshot}
            />
          )}
        </div>
        <Icon className="rm-corner rm-corner-0" name="corner" />
        <Icon className="rm-corner rm-corner-1" name="corner" />
        {isActiveRound && foundPoints !== null && (
          <Stamp isLive={isFindLive} points={foundPoints} />
        )}
      </div>
      {(isPracticing || (isActiveRound && isCurrentPlayerDrawer)) && (
        <DrawingTools
          brushSize={brushSize}
          drawingColor={drawingColor}
          onBrushSizeChange={setBrushSize}
          onColorChange={setDrawingColor}
        />
      )}
    </>
  );
}

/** Goes away with the first line. */
function PracticeHint({ strokeStore }: { strokeStore: StrokeStore }) {
  const [hasDrawn, setHasDrawn] = useState(
    () => strokeStore.getStrokes().length > 0,
  );

  useEffect(() => {
    if (hasDrawn) {
      return;
    }
    return strokeStore.subscribe(() =>
      setHasDrawn(strokeStore.getStrokes().length > 0),
    );
  }, [hasDrawn, strokeStore]);

  return hasDrawn ? null : (
    <p className="rm-try">
      Try the brushes while you wait. Only you see this sheet.
    </p>
  );
}

function Stamp({ isLive, points }: { isLive: boolean; points: number }) {
  const stampRef = useRef<HTMLDivElement | null>(null);
  const [wasLive] = useState(isLive);

  useEffect(() => {
    if (!wasLive) {
      return;
    }

    const stamp = animate(
      stampRef.current,
      [
        { opacity: 0, transform: "scale(3) rotate(-38deg)" },
        { offset: 0.55, opacity: 1, transform: "scale(.92) rotate(-10deg)" },
        { opacity: 1, transform: "scale(1) rotate(-12deg)" },
      ],
      { duration: 460, easing: "cubic-bezier(.5,0,.7,1)" },
    );
    // The table gives way a little under the blow.
    const blow = animate(
      stampRef.current?.parentElement,
      [
        { transform: "none" },
        { transform: "translateY(4px) scale(.996)" },
        { transform: "none" },
      ],
      { delay: 240, duration: 260, easing: EASE_OUT },
    );

    return () => {
      stamp?.cancel();
      blow?.cancel();
    };
  }, [wasLive]);

  return (
    <div ref={stampRef} aria-hidden="true" className="rm-found" data-stamp="">
      <FoundSeal points={points} />
    </div>
  );
}
