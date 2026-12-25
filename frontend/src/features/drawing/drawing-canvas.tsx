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

export const CANVAS_PARCHMENT_COLOR = "#f7edd2";

/** The CSS size of the brush preview, which is scaled to the real size. */
const BRUSH_PREVIEW_PX = 40;
const MIN_BRUSH_PREVIEW_PX = 5;
/** How long the pen of another player stays after their last line. */
const PEN_REST_MS = 700;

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
  /** Shows a pen where the lines of another player appear. */
  showsPen?: boolean;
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
  showsPen = false,
  strokeStore,
}: DrawingCanvasProps) {
  const [ownStrokeStore] = useState(createStrokeStore);
  const strokes = strokeStore ?? ownStrokeStore;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<ActiveStroke | null>(null);
  const brushPreviewRef = useRef<HTMLSpanElement | null>(null);
  const penRef = useRef<HTMLSpanElement | null>(null);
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
      // The layout size: the measured one is wrong while the sheet is animated.
      const measured = canvas.getBoundingClientRect();
      const bounds = {
        height: canvas.clientHeight || measured.height,
        width: canvas.clientWidth || measured.width,
      };
      const ratio = window.devicePixelRatio || 1;

      size = bounds;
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
      hideBrushPreview();
    }
  }, [disabled]);

  // Moves with the strokes, so like them it must not render React.
  useEffect(() => {
    const pen = penRef.current;
    if (!showsPen || pen === null) {
      return;
    }

    let restTimer: ReturnType<typeof setTimeout> | undefined;
    const rest = () => {
      clearTimeout(restTimer);
      pen.style.opacity = "0";
    };
    const unsubscribe = strokes.subscribe((event) => {
      if (event.type === "replace") {
        rest();
        return;
      }
      const { to_x: x, to_y: y } = event.stroke;
      pen.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
      pen.style.opacity = "1";
      clearTimeout(restTimer);
      restTimer = setTimeout(rest, PEN_REST_MS);
    });

    return () => {
      unsubscribe();
      rest();
    };
  }, [showsPen, strokes]);

  function hideBrushPreview() {
    if (brushPreviewRef.current !== null) {
      brushPreviewRef.current.style.opacity = "0";
    }
  }

  function moveBrushPreview(event: React.PointerEvent<HTMLCanvasElement>) {
    const preview = brushPreviewRef.current;
    if (preview === null || disabled || event.pointerType === "touch") {
      return;
    }

    const bounds = event.currentTarget.getBoundingClientRect();
    const diameter = Math.max(
      MIN_BRUSH_PREVIEW_PX,
      brushSizePixels(isErasing ? brushSize * ERASER_SCALE : brushSize, bounds),
    );
    preview.style.transform = `translate(${event.clientX - bounds.left}px, ${event.clientY - bounds.top}px) translate(-50%, -50%) scale(${diameter / BRUSH_PREVIEW_PX})`;
    preview.style.opacity = "1";
  }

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
    moveBrushPreview(event);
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
    <div className={cn("rm-drawing", className)}>
      <canvas
        ref={canvasRef}
        aria-label="Drawing canvas"
        className={cn("rm-canvas", !disabled && "rm-canvas--open")}
        onLostPointerCapture={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerLeave={hideBrushPreview}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
      />
      <span ref={penRef} aria-hidden="true" className="rm-pen" />
      <span
        ref={brushPreviewRef}
        aria-hidden="true"
        className={cn("rm-brush", isErasing && "rm-brush--eraser")}
        style={{ backgroundColor: color }}
      />
      {!canvasReady && <p className="rm-canvas-wait">Preparing the sheet…</p>}
    </div>
  );
}

/** Draws a finished drawing once, for example in the break between rounds. */
export function paintStrokes(
  canvas: HTMLCanvasElement,
  strokes: readonly DrawStroke[],
) {
  const context = canvas.getContext("2d");
  if (context === null) {
    return;
  }

  context.clearRect(0, 0, canvas.width, canvas.height);
  for (const stroke of strokes) {
    renderStroke(context, stroke, canvas);
  }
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
