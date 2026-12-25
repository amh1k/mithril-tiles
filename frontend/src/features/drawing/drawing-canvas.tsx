"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

import {
  brushSizePixels,
  denormalizeCanvasPoint,
  dotEndPoint,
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

/** Width of the eraser compared to the chosen brush. */
const ERASER_SCALE = 2.5;

type ActiveStroke = {
  brushSize: number;
  color: string;
  /** The animation frame that will draw what happened since the last one. */
  frame: number | null;
  hasDrawn: boolean;
  lastPoint: NormalizedPoint;
  nextPoint: NormalizedPoint | null;
  pointerId: number;
};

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
  const activeStrokeRef = useRef<ActiveStroke | null>(null);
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

      cancelActiveStroke(activeStrokeRef);
      redraw();
    });
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(resizeCanvas);
    resizeObserver?.observe(canvas);
    // Zooming or changing screens can change the pixel ratio alone.
    window.addEventListener("resize", resizeCanvas);
    resizeCanvas();

    return () => {
      cancelActiveStroke(activeStrokeRef);
      unsubscribe();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", resizeCanvas);
    };
  }, [strokes]);

  useEffect(() => {
    if (disabled) {
      cancelActiveStroke(activeStrokeRef);
    }
  }, [disabled]);

  function handlePointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (
      disabled ||
      !event.isPrimary ||
      event.button !== 0 ||
      activeStrokeRef.current !== null
    ) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    activeStrokeRef.current = {
      brushSize: isErasing ? brushSize * ERASER_SCALE : brushSize,
      color,
      frame: null,
      hasDrawn: false,
      lastPoint: pointerEventToNormalizedPoint(event),
      nextPoint: null,
      pointerId: event.pointerId,
    };
    scheduleSegment(activeStrokeRef.current);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    const activeStroke = activeStrokeRef.current;
    if (activeStroke === null || event.pointerId !== activeStroke.pointerId) {
      return;
    }

    activeStroke.nextPoint = pointerEventToNormalizedPoint(event);
    scheduleSegment(activeStroke);
  }

  function handlePointerEnd(event: React.PointerEvent<HTMLCanvasElement>) {
    const activeStroke = activeStrokeRef.current;
    if (activeStroke === null || event.pointerId !== activeStroke.pointerId) {
      return;
    }

    if (event.type === "pointerup") {
      activeStroke.nextPoint = pointerEventToNormalizedPoint(event);
    }
    cancelActiveStroke(activeStrokeRef);
    drawSegment(activeStroke);

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  /** Pointers report far more often than the screen can show. */
  function scheduleSegment(activeStroke: ActiveStroke) {
    activeStroke.frame ??= requestAnimationFrame(() => {
      activeStroke.frame = null;
      drawSegment(activeStroke);
    });
  }

  /** Draws and sends the line since the last frame, or a dot for a tap. */
  function drawSegment(activeStroke: ActiveStroke) {
    const from = activeStroke.lastPoint;
    let to = activeStroke.nextPoint ?? from;

    if (to.x === from.x && to.y === from.y) {
      if (activeStroke.hasDrawn) {
        return;
      }
      to = dotEndPoint(from);
    }

    const stroke: DrawStroke = {
      brush_size: activeStroke.brushSize,
      color: activeStroke.color,
      from_x: from.x,
      from_y: from.y,
      to_x: to.x,
      to_y: to.y,
    };

    activeStroke.hasDrawn = true;
    activeStroke.lastPoint = to;
    activeStroke.nextPoint = null;
    strokes.append(stroke);
    onStroke?.(stroke);
  }

  return (
    <div
      className={cn(
        "flex aspect-[4/3] min-h-0 min-w-0 flex-1 items-center justify-center [container-type:size] lg:aspect-auto",
        className,
      )}
    >
      {/* Every device shows the same shape, so drawings are never stretched. */}
      <div className="relative aspect-[4/3] w-[min(100cqw,calc(100cqh*4/3))] overflow-hidden rounded-xl border border-[#9b7449]/65 bg-[#f3e7cf] shadow-[inset_0_2px_12px_rgba(85,55,32,0.14)]">
        <canvas
          ref={canvasRef}
          aria-label="Drawing canvas"
          className={cn(
            "absolute inset-0 size-full touch-none",
            disabled
              ? "cursor-default"
              : isErasing
                ? "cursor-cell"
                : "cursor-crosshair",
          )}
          onLostPointerCapture={handlePointerEnd}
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
    </div>
  );
}

function cancelActiveStroke(ref: RefObject<ActiveStroke | null>) {
  if (ref.current?.frame != null) {
    cancelAnimationFrame(ref.current.frame);
  }
  ref.current = null;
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
