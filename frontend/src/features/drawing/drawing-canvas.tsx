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

/**
 * The time between two segments, whatever the refresh rate of the display. The
 * server drops strokes above 120 per second, which others would see as gaps.
 */
const SEGMENT_INTERVAL_MS = 1_000 / 60;
/** Frames come slightly early or late, which must not cost a whole frame. */
const FRAME_TOLERANCE_MS = 1;

type ActiveStroke = {
  brushSize: number;
  color: string;
  /** The animation frame that will draw what happened since the last one. */
  frame: number | null;
  hasDrawn: boolean;
  /** Where the last segment ended, which for a dot is beside the pointer. */
  lastPoint: NormalizedPoint;
  lastPointerPoint: NormalizedPoint;
  /** When the next segment may be drawn, on the clock of animation frames. */
  nextDrawAt: number;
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

    const point = pointerEventToNormalizedPoint(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    activeStrokeRef.current = {
      brushSize: isErasing ? brushSize * ERASER_SCALE : brushSize,
      color,
      frame: null,
      hasDrawn: false,
      lastPoint: point,
      lastPointerPoint: point,
      nextDrawAt: 0,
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

  /**
   * Pointers and fast displays report far more often than is worth sending. The
   * points in between are joined into one segment, here as well as for others.
   */
  function scheduleSegment(activeStroke: ActiveStroke) {
    activeStroke.frame ??= requestAnimationFrame((time) => {
      activeStroke.frame = null;
      if (time < activeStroke.nextDrawAt - FRAME_TOLERANCE_MS) {
        scheduleSegment(activeStroke);
        return;
      }

      // Counting from the planned time keeps the average at 60 per second when
      // the frames do not fit the interval, as on a 144 Hz display.
      const isLate = time - activeStroke.nextDrawAt > SEGMENT_INTERVAL_MS;
      activeStroke.nextDrawAt =
        (isLate ? time : activeStroke.nextDrawAt) + SEGMENT_INTERVAL_MS;
      drawSegment(activeStroke);
    });
  }

  /** Draws and sends the line since the last segment, or a dot for a tap. */
  function drawSegment(activeStroke: ActiveStroke) {
    const from = activeStroke.lastPoint;
    const pointerPoint = activeStroke.nextPoint ?? activeStroke.lastPointerPoint;
    const hasMoved =
      pointerPoint.x !== activeStroke.lastPointerPoint.x ||
      pointerPoint.y !== activeStroke.lastPointerPoint.y;

    if (!hasMoved && activeStroke.hasDrawn) {
      return;
    }
    const to = hasMoved ? pointerPoint : dotEndPoint(from);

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
    activeStroke.lastPointerPoint = pointerPoint;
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
