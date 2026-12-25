import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DrawingCanvas } from "@/features/drawing/drawing-canvas";
import { createStrokeStore } from "@/features/drawing/stroke-store";
import type { DrawStroke } from "@/features/realtime/protocol";
import {
  BRUSH_SIZES,
  DRAWING_COLORS,
  ERASER_COLOR,
} from "@/features/rooms/drawing-tools";

const context = {
  beginPath: vi.fn(),
  clearRect: vi.fn(),
  lineTo: vi.fn(),
  moveTo: vi.fn(),
  setTransform: vi.fn(),
  stroke: vi.fn(),
};
let bounds = { height: 300, left: 0, top: 0, width: 400 };
let frames = new Map<number, FrameRequestCallback>();
let frameTime = 0;

function nextFrame(refreshRate = 60) {
  frameTime += 1_000 / refreshRate;
  const callbacks = [...frames.values()];
  frames.clear();
  for (const callback of callbacks) {
    callback(frameTime);
  }
}

type Pointer = { button?: number; id?: number; primary?: boolean };

function pointer(
  type: "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel",
  x: number,
  y: number,
  { button = 0, id = 1, primary = true }: Pointer = {},
) {
  const canvas = screen.getByLabelText("Drawing canvas");
  const event = createEvent[type](canvas, {
    button,
    clientX: x,
    clientY: y,
    isPrimary: primary,
    pointerId: id,
  });
  fireEvent(canvas, event);
}

function renderCanvas(props: Parameters<typeof DrawingCanvas>[0] = {}) {
  const strokes: DrawStroke[] = [];
  const onStroke = (stroke: DrawStroke) => strokes.push(stroke);
  const view = render(<DrawingCanvas onStroke={onStroke} {...props} />);
  return { onStroke, strokes, ...view };
}

describe("drawing with a pointer", () => {
  beforeEach(() => {
    let nextId = 1;
    frames = new Map();
    frameTime = 5_000;
    bounds = { height: 300, left: 0, top: 0, width: 400 };
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(nextId, callback);
      return nextId++;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    Object.assign(HTMLCanvasElement.prototype, {
      hasPointerCapture: () => true,
      releasePointerCapture: () => undefined,
      setPointerCapture: () => undefined,
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => bounds as DOMRect,
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("sends at most one stroke per frame and never loses the end point", () => {
    const { strokes } = renderCanvas();

    pointer("pointerDown", 0, 0);
    for (let x = 1; x <= 40; x++) {
      pointer("pointerMove", x, 0);
    }
    expect(strokes).toHaveLength(0);

    nextFrame();
    expect(strokes).toHaveLength(1);
    expect(strokes[0]).toMatchObject({ from_x: 0, to_x: 0.1 });

    pointer("pointerMove", 80, 0);
    pointer("pointerUp", 120, 30);
    expect(strokes).toHaveLength(2);
    expect(strokes[1]).toMatchObject({ from_x: 0.1, to_x: 0.3, to_y: 0.1 });

    nextFrame();
    pointer("pointerMove", 200, 200);
    nextFrame();
    expect(strokes).toHaveLength(2);
  });

  it.each([60, 75, 120, 144, 240])(
    "sends about 60 joined segments per second at %i Hz",
    (refreshRate) => {
      const seconds = 10;
      const { strokes } = renderCanvas();
      const sentPerSecond: number[] = [];

      pointer("pointerDown", 0, 0);
      for (let second = 0; second < seconds; second++) {
        const sentBefore = strokes.length;
        for (let frame = 0; frame < refreshRate; frame++) {
          const x = (second * refreshRate + frame) % 400;
          pointer("pointerMove", x, frame);
          pointer("pointerMove", x, frame + 0.5);
          nextFrame(refreshRate);
        }
        sentPerSecond.push(strokes.length - sentBefore);
      }
      pointer("pointerMove", 100, 100);
      pointer("pointerUp", 200, 150);

      expect(Math.max(...sentPerSecond)).toBeLessThanOrEqual(62);
      expect(Math.min(...sentPerSecond)).toBeGreaterThanOrEqual(58);
      strokes.slice(1).forEach((stroke, index) => {
        const previous = strokes[index];
        expect([stroke.from_x, stroke.from_y]).toEqual([
          previous.to_x,
          previous.to_y,
        ]);
      });
      expect(strokes.at(-1)).toMatchObject({ to_x: 0.5, to_y: 0.5 });
      expect(context.stroke).toHaveBeenCalledTimes(strokes.length);
    },
    // Thousands of simulated events: slow when all test files run at once.
    20_000,
  );

  it("shows a waiting point even if the pointer then rests", () => {
    const { strokes } = renderCanvas();

    pointer("pointerDown", 0, 0);
    nextFrame(240);
    pointer("pointerMove", 40, 0);
    nextFrame(240);
    expect(strokes).toHaveLength(1);

    for (let frame = 0; frame < 4; frame++) {
      nextFrame(240);
    }
    expect(strokes).toHaveLength(2);
    expect(strokes[1]).toMatchObject({ to_x: 0.1 });
    expect(frames.size).toBe(0);
  });

  it("draws one dot for each of several fast taps", () => {
    const { strokes } = renderCanvas();

    for (const x of [40, 80, 120, 160, 200]) {
      pointer("pointerDown", x, 30);
      nextFrame(240);
      pointer("pointerUp", x, 30);
      nextFrame(240);
    }

    expect(strokes.map(({ from_x }) => from_x)).toEqual([
      0.1, 0.2, 0.3, 0.4, 0.5,
    ]);
  });

  it("keeps what was drawn when the system cancels the pointer", () => {
    const { strokes } = renderCanvas();

    pointer("pointerDown", 0, 0);
    pointer("pointerMove", 40, 0);
    pointer("pointerCancel", 0, 0);

    expect(strokes).toHaveLength(1);
    expect(strokes[0]).toMatchObject({ from_x: 0, to_x: 0.1 });
  });

  it.each([
    ["the middle", 200, 150],
    ["the far corner", 400, 300],
  ])("draws a dot for a tap in %s", (_name, x, y) => {
    const { strokes } = renderCanvas();

    pointer("pointerDown", x, y);
    pointer("pointerUp", x, y);
    nextFrame();

    expect(strokes).toHaveLength(1);
    expect(context.stroke).toHaveBeenCalledOnce();
    const [dot] = strokes;
    const length = Math.abs(dot.to_x - dot.from_x);
    expect(length).toBeGreaterThan(0);
    expect(length).toBeLessThan(0.001);
    expectAcceptedByServer(dot);
  });

  it("ignores other fingers and other mouse buttons", () => {
    const { strokes } = renderCanvas();

    pointer("pointerDown", 10, 10, { button: 2 });
    pointer("pointerUp", 10, 10, { button: 2 });
    pointer("pointerDown", 10, 10, { id: 2, primary: false });
    pointer("pointerMove", 90, 90, { id: 2, primary: false });
    pointer("pointerUp", 90, 90, { id: 2, primary: false });
    nextFrame();
    expect(strokes).toHaveLength(0);

    pointer("pointerDown", 0, 0);
    pointer("pointerMove", 300, 300, { id: 2, primary: false });
    pointer("pointerUp", 300, 300, { id: 2, primary: false });
    pointer("pointerMove", 40, 0);
    pointer("pointerUp", 40, 0);
    expect(strokes).toHaveLength(1);
    expect(strokes[0]).toMatchObject({ to_x: 0.1, to_y: 0 });
  });

  it("drops an unfinished stroke when drawing is no longer allowed", () => {
    const { onStroke, rerender, strokes } = renderCanvas();

    pointer("pointerDown", 0, 0);
    pointer("pointerMove", 40, 0);
    rerender(<DrawingCanvas disabled onStroke={onStroke} />);
    nextFrame();
    pointer("pointerMove", 80, 0);
    pointer("pointerUp", 80, 0);
    nextFrame();

    expect(strokes).toHaveLength(0);
  });

  it.each([true, false])(
    "does not carry a practice stroke into a round (disabled: %s)",
    (disabled) => {
      const strokeStore = createStrokeStore();
      const onStroke = vi.fn();
      const { rerender } = render(<DrawingCanvas strokeStore={strokeStore} />);
      pointer("pointerDown", 0, 0);
      nextFrame();
      pointer("pointerMove", 40, 0);
      expect(strokeStore.getStrokes()).toHaveLength(1);

      strokeStore.replace([]);
      rerender(
        <DrawingCanvas
          disabled={disabled}
          onStroke={onStroke}
          strokeStore={strokeStore}
        />,
      );
      nextFrame();
      pointer("pointerMove", 80, 0);
      nextFrame();
      pointer("pointerUp", 120, 0);

      expect(strokeStore.getStrokes()).toEqual([]);
      expect(onStroke).not.toHaveBeenCalled();
    },
  );

  it("maps the pointer correctly on dense screens and after resizing", () => {
    vi.stubGlobal("devicePixelRatio", 2);
    const { strokes } = renderCanvas();
    const canvas = screen.getByLabelText<HTMLCanvasElement>("Drawing canvas");
    expect([canvas.width, canvas.height]).toEqual([800, 600]);
    expect(context.setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, 0, 0);

    bounds = { height: 150, left: 100, top: 50, width: 200 };
    fireEvent(window, new Event("resize"));
    expect([canvas.width, canvas.height]).toEqual([400, 300]);

    pointer("pointerDown", 100, 50);
    pointer("pointerUp", 200, 125);
    expect(strokes[0]).toMatchObject({
      from_x: 0,
      from_y: 0,
      to_x: 0.5,
      to_y: 0.5,
    });
    expect(context.lineTo).toHaveBeenLastCalledWith(100, 75);
  });

  it("only sends colors and brush sizes that the server accepts", () => {
    const colors = [...DRAWING_COLORS.map(({ value }) => value), ERASER_COLOR];

    for (const color of colors) {
      for (const { value: brushSize } of BRUSH_SIZES) {
        for (const isErasing of [false, true]) {
          const { strokes, unmount } = renderCanvas({
            brushSize,
            color,
            isErasing,
          });
          pointer("pointerDown", 0, 0);
          pointer("pointerUp", 500, 500);

          expect(strokes).toHaveLength(1);
          expectAcceptedByServer(strokes[0]);
          unmount();
        }
      }
    }
  });
});

/** The stroke rules of the server, which drops anything else silently. */
function expectAcceptedByServer(stroke: DrawStroke) {
  expect(stroke.color).toMatch(/^#[0-9a-fA-F]{6}$/);
  expect(stroke.brush_size).toBeGreaterThan(0);
  expect(stroke.brush_size).toBeLessThanOrEqual(0.2);
  for (const value of [
    stroke.from_x,
    stroke.from_y,
    stroke.to_x,
    stroke.to_y,
  ]) {
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(1);
  }
}
