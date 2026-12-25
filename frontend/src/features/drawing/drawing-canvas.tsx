"use client";

import { useEffect, useRef, useState } from "react";

import {
  brushSizePixels,
  denormalizeCanvasPoint,
  normalizeCanvasPoint,
  type NormalizedPoint,
} from "@/features/drawing/geometry";
import {
  createStrokeStore,
  type StrokeStore,
} from "@/features/drawing/stroke-store";
import type { DrawStroke } from "@/features/realtime/protocol";
import { cn } from "@/lib/utils";

export const CANVAS_PARCHMENT_COLOR = "#f3e7cf";

type DrawingCanvasProps = {
  brushSize?: number;
  className?: string;
  color?: string;
  disabled?: boolean;
  isErasing?: boolean;
  onStroke?: (stroke: DrawStroke) => void;
  /** The drawing to show. Local strokes are added to it as well. */
  strokeStore?: StrokeStore;
};

export function DrawingCanvas({
  brushSize = 0.012,
  className,
  color = "#111827",
  disabled = false,
  isErasing = false,
  onStroke,
  strokeStore,
}: DrawingCanvasProps) {
  const [ownStrokeStore] = useState(createStrokeStore);
  const strokes = strokeStore ?? ownStrokeStore;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingPointRef = useRef<NormalizedPoint | null>(null);
  const [canvasReady, setCanvasReady] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (canvas === null || context == null) {
      return;
    }

    let size = { height: 0, width: 0 };

    const redraw = () => {
      context.clearRect(0, 0, size.width, size.height);
      for (const stroke of strokes.getStrokes()) {
        renderStroke(context, stroke, size);
      }
    };

    const resizeCanvas = () => {
      const bounds = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;

      size = { height: bounds.height, width: bounds.width };
      canvas.width = Math.round(bounds.width * ratio);
      canvas.height = Math.round(bounds.height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      redraw();
      setCanvasReady(true);
    };

    const unsubscribe = strokes.subscribe((event) => {
      if (event.type === "append") {
        renderStroke(context, event.stroke, size);
        return;
      }

      drawingPointRef.current = null;
      redraw();
    });
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(resizeCanvas);
    resizeObserver?.observe(canvas);
    resizeCanvas();

    return () => {
      unsubscribe();
      resizeObserver?.disconnect();
    };
  }, [strokes]);

  function handlePointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    drawingPointRef.current = pointerEventToNormalizedPoint(event);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled || drawingPointRef.current === null) {
      return;
    }

    const nextPoint = pointerEventToNormalizedPoint(event);
    const stroke: DrawStroke = {
      brush_size: isErasing ? brushSize * 2.5 : brushSize,
      color,
      from_x: drawingPointRef.current.x,
      from_y: drawingPointRef.current.y,
      to_x: nextPoint.x,
      to_y: nextPoint.y,
    };

    strokes.append(stroke);
    onStroke?.(stroke);
    drawingPointRef.current = nextPoint;
  }

  function handlePointerEnd(event: React.PointerEvent<HTMLCanvasElement>) {
    drawingPointRef.current = null;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  return (
    <div
      className={cn(
        "relative min-h-[22rem] flex-1 overflow-hidden rounded-xl border border-[#9b7449]/65 bg-[#f3e7cf] shadow-[inset_0_2px_12px_rgba(85,55,32,0.14)]",
        className,
      )}
    >
      <canvas
        ref={canvasRef}
        aria-label="Drawing canvas"
        className={cn(
          "h-full min-h-[22rem] w-full touch-none",
          disabled
            ? "cursor-default"
            : isErasing
              ? "cursor-cell"
              : "cursor-crosshair",
        )}
        onPointerCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
      />

      {disabled && (
        <div className="pointer-events-none absolute left-3 top-3 rounded-full border border-[#8c6742]/55 bg-[#3a281b]/90 px-3 py-1 text-xs font-medium text-[#f4e4c8] shadow-sm backdrop-blur">
          Viewing only
        </div>
      )}

      {!canvasReady && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm font-medium text-[#71583f]">
          Preparing canvas…
        </div>
      )}
    </div>
  );
}

function pointerEventToNormalizedPoint(
  event: React.PointerEvent<HTMLCanvasElement>,
): NormalizedPoint {
  const bounds = event.currentTarget.getBoundingClientRect();

  return normalizeCanvasPoint(
    {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    },
    bounds,
  );
}

function renderStroke(
  context: CanvasRenderingContext2D,
  stroke: DrawStroke,
  bounds: Pick<DOMRect, "height" | "width">,
) {
  const from = denormalizeCanvasPoint(
    { x: stroke.from_x, y: stroke.from_y },
    bounds,
  );
  const to = denormalizeCanvasPoint({ x: stroke.to_x, y: stroke.to_y }, bounds);

  context.strokeStyle = stroke.color;
  context.lineWidth = brushSizePixels(stroke.brush_size, bounds);
  context.lineCap = "round";
  context.lineJoin = "round";
  context.beginPath();
  context.moveTo(from.x, from.y);
  context.lineTo(to.x, to.y);
  context.stroke();
}
