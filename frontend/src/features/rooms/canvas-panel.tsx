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
import type { DrawStroke } from "@/features/realtime/protocol";
import type { RoomDrawStroke } from "@/features/realtime/use-room-socket";
import {
  BRUSH_SIZES,
  DRAWING_COLORS,
  DrawingTools,
  ERASER_COLOR,
} from "@/features/rooms/drawing-tools";
import type { RoomSnapshot } from "@/features/rooms/room-state";

type CanvasPanelProps = {
  drawerWord: string | null;
  guesserWord: string | null;
  isCurrentPlayerDrawer: boolean;
  onStroke?: (stroke: DrawStroke) => void;
  remoteStrokes: RoomDrawStroke[];
  resetKey: string;
  roomSnapshot: RoomSnapshot;
};

export function CanvasPanel({
  drawerWord,
  guesserWord,
  isCurrentPlayerDrawer,
  onStroke,
  remoteStrokes,
  resetKey,
  roomSnapshot,
}: CanvasPanelProps) {
  const [drawingColor, setDrawingColor] = useState(DRAWING_COLORS[0].value);
  const [brushSize, setBrushSize] = useState(BRUSH_SIZES[1].value);
  const isErasing = drawingColor === ERASER_COLOR;

  return (
    <Card
      className={`order-1 min-h-[30rem] gap-0 overflow-hidden border-[#9b7449]/70 bg-[#24170f] py-0 text-[#f8ecd8] shadow-[0_18px_46px_rgba(24,14,8,0.4)] lg:order-2 lg:min-h-0 ${
        roomSnapshot.phase === "active_round"
          ? "border-primary/30 shadow-lg shadow-primary/5"
          : ""
      }`}
    >
      <CardHeader className="border-b border-[#9b7449]/45 bg-[#1b100a] py-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-[#fff7e7]">Canvas</CardTitle>
              {roomSnapshot.phase === "active_round" && (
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
              {roomSnapshot.phase === "active_round"
                ? isCurrentPlayerDrawer
                  ? "Draw clearly—the room is watching in real time."
                  : "Watch the drawing and submit your guess in chat."
                : "Test the canvas while everyone gets ready."}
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

          {(roomSnapshot.phase !== "active_round" ||
            isCurrentPlayerDrawer) && (
            <DrawingTools
              brushSize={brushSize}
              drawingColor={drawingColor}
              onBrushSizeChange={setBrushSize}
              onColorChange={setDrawingColor}
            />
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 py-4">
        <DrawingCanvas
          brushSize={brushSize}
          color={drawingColor}
          disabled={
            roomSnapshot.phase === "active_round" && !isCurrentPlayerDrawer
          }
          isErasing={isErasing}
          onStroke={onStroke}
          remoteStrokes={remoteStrokes}
          resetKey={resetKey}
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
