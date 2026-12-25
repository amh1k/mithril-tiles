"use client";

import { Eye, Paintbrush } from "lucide-react";
import { useEffect, useState } from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DrawingCanvas } from "@/features/drawing/drawing-canvas";
import type { StrokeStore } from "@/features/drawing/stroke-store";
import type { DrawStroke } from "@/features/realtime/protocol";
import {
  BRUSH_SIZES,
  DRAWING_COLORS,
  DrawingTools,
  ERASER_COLOR,
} from "@/features/rooms/drawing-tools";
import type { RoomSnapshot } from "@/features/rooms/room-state";

type CanvasPanelProps = {
  /** True while this player's strokes reach the other players. */
  canDraw: boolean;
  drawerWord: string | null;
  guesserWord: string | null;
  isCurrentPlayerDrawer: boolean;
  onStroke: (stroke: DrawStroke) => void;
  roomSnapshot: RoomSnapshot;
  strokeStore: StrokeStore;
};

export function CanvasPanel({
  canDraw,
  drawerWord,
  guesserWord,
  isCurrentPlayerDrawer,
  onStroke,
  roomSnapshot,
  strokeStore,
}: CanvasPanelProps) {
  const [drawingColor, setDrawingColor] = useState(DRAWING_COLORS[0].value);
  const [brushSize, setBrushSize] = useState(BRUSH_SIZES[1].value);
  const isErasing = drawingColor === ERASER_COLOR;
  const isActiveRound = roomSnapshot.phase === "active_round";
  // Practice stays on this screen, and the first round clears it.
  const isPracticing = roomSnapshot.phase === "lobby";

  return (
    <Card
      className={`order-1 gap-0 overflow-hidden border-[#9b7449]/70 bg-[#24170f] py-0 text-[#f8ecd8] shadow-[0_18px_46px_rgba(24,14,8,0.4)] lg:order-2 lg:min-h-0 ${
        isActiveRound
          ? "border-primary/30 shadow-lg shadow-primary/5"
          : ""
      }`}
    >
      <CardHeader className="border-b border-[#9b7449]/45 bg-[#1b100a] py-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-[#fff7e7]">Canvas</CardTitle>
              {isActiveRound && (
                <span
                  className={`status-enter inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                    isCurrentPlayerDrawer
                      ? "bg-primary/10 text-primary"
                      : "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                  }`}
                >
                  {isCurrentPlayerDrawer ? (
                    <Paintbrush className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Eye className="size-3.5" aria-hidden="true" />
                  )}
                  {isCurrentPlayerDrawer
                    ? "Your turn to draw"
                    : `Watching ${roomSnapshot.drawerName ?? "the drawer"}`}
                </span>
              )}
            </div>
            <CardDescription className="text-[#d8c7aa]">
              {isActiveRound
                ? isCurrentPlayerDrawer
                  ? "Draw clearly—the room is watching in real time."
                  : "Watch the drawing and enter your guess in the chat panel."
                : isPracticing
                  ? "Test the canvas while everyone gets ready."
                  : roomSnapshot.phase === "ended"
                    ? "The game is over."
                    : "The canvas opens when the next round starts."}
            </CardDescription>
            <div className="mt-3 flex min-w-0 flex-wrap gap-2">
              {guesserWord !== null && <MaskedWordDisplay word={guesserWord} />}
              {drawerWord !== null && (
                <p className="inline-flex rounded-lg border border-primary/30 bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary">
                  Your word: {drawerWord}
                </p>
              )}
            </div>
          </div>

          {(isPracticing || (isActiveRound && isCurrentPlayerDrawer)) && (
            <DrawingTools
              brushSize={brushSize}
              drawingColor={drawingColor}
              onBrushSizeChange={setBrushSize}
              onColorChange={setDrawingColor}
            />
          )}
        </div>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 py-4">
        <DrawingCanvas
          brushSize={brushSize}
          color={drawingColor}
          disabled={!canDraw && !isPracticing}
          isErasing={isErasing}
          onStroke={canDraw ? onStroke : undefined}
          strokeStore={strokeStore}
        />
      </CardContent>
    </Card>
  );
}

function MaskedWordDisplay({ word }: { word: string }) {
  const [previousWord, setPreviousWord] = useState(word);

  useEffect(() => {
    const updatePreviousWord = window.setTimeout(() => {
      setPreviousWord(word);
    }, 0);

    return () => window.clearTimeout(updatePreviousWord);
  }, [word]);

  return (
    <p
      className="max-w-full overflow-x-auto whitespace-pre rounded-lg border border-[#946440]/60 bg-[#bba88d]/35 px-3 py-2 font-mono text-sm font-semibold tracking-[0.18em] text-[#2b1e12] sm:tracking-[0.24em]"
      aria-label={`Masked word: ${word}`}
    >
      {Array.from(word).map((character, index) => {
        const isRevealedLetter = character !== "_" && character !== " ";
        const isNewlyRevealed =
          isRevealedLetter && previousWord[index] !== character;

        return (
          <span
            className={isNewlyRevealed ? "word-reveal inline-block" : "inline-block"}
            key={`${index}:${character}`}
          >
            {character === "_" ? "—" : character.toUpperCase()}
          </span>
        );
      })}
    </p>
  );
}
