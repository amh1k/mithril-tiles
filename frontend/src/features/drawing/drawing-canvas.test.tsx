import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { DrawingCanvas } from "@/features/drawing/drawing-canvas";
import { createStrokeStore } from "@/features/drawing/stroke-store";
import type { DrawStroke } from "@/features/realtime/protocol";

const canvasContext = vi.hoisted(() => ({
  beginPath: vi.fn(),
  clearRect: vi.fn(),
  lineTo: vi.fn(),
  lineCap: "butt",
  lineJoin: "miter",
  lineWidth: 1,
  moveTo: vi.fn(),
  setTransform: vi.fn(),
  stroke: vi.fn(),
  strokeStyle: "#000000",
}));

describe("DrawingCanvas", () => {
  beforeEach(() => {
    Object.defineProperties(HTMLCanvasElement.prototype, {
      hasPointerCapture: {
        configurable: true,
        value: vi.fn(() => true),
      },
      releasePointerCapture: {
        configurable: true,
        value: vi.fn(),
      },
      setPointerCapture: {
        configurable: true,
        value: vi.fn(),
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      canvasContext as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      bottom: 200,
      height: 200,
      left: 0,
      right: 400,
      top: 0,
      width: 400,
      x: 0,
      y: 0,
      toJSON: vi.fn(),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    canvasContext.lineCap = "butt";
    canvasContext.lineJoin = "miter";
    canvasContext.lineWidth = 1;
    canvasContext.strokeStyle = "#000000";
  });

  it("draws local strokes with pointer events", async () => {
    const user = userEvent.setup();
    render(<DrawingCanvas />);

    const canvas = screen.getByLabelText("Drawing canvas");

    await user.pointer([
      {
        coords: {
          clientX: 40,
          clientY: 40,
        },
        keys: "[MouseLeft>]",
        target: canvas,
      },
      {
        coords: {
          clientX: 120,
          clientY: 80,
        },
        pointerName: "mouse",
        target: canvas,
      },
      {
        keys: "[/MouseLeft]",
        target: canvas,
      },
    ]);

    expect(canvasContext.beginPath).toHaveBeenCalled();
    expect(canvasContext.moveTo).toHaveBeenCalledWith(40, 40);
    expect(canvasContext.lineTo).toHaveBeenCalledWith(120, 80);
    expect(canvasContext.stroke).toHaveBeenCalled();
  });

  it("emits normalized local strokes", async () => {
    const user = userEvent.setup();
    const onStroke = vi.fn();
    render(<DrawingCanvas onStroke={onStroke} />);

    const canvas = screen.getByLabelText("Drawing canvas");

    await user.pointer([
      {
        coords: {
          clientX: 40,
          clientY: 40,
        },
        keys: "[MouseLeft>]",
        target: canvas,
      },
      {
        coords: {
          clientX: 120,
          clientY: 80,
        },
        pointerName: "mouse",
        target: canvas,
      },
      {
        keys: "[/MouseLeft]",
        target: canvas,
      },
    ]);

    expect(onStroke).toHaveBeenCalledWith({
      brush_size: 0.012,
      color: "#111827",
      from_x: 0.1,
      from_y: 0.2,
      to_x: 0.3,
      to_y: 0.4,
    });
  });

  const remoteStroke: DrawStroke = {
    brush_size: 0.01,
    color: "#0ea5e9",
    from_x: 0.1,
    from_y: 0.2,
    to_x: 0.3,
    to_y: 0.4,
  };

  it("renders remote strokes without rendering React again", () => {
    const strokeStore = createStrokeStore();
    const onRender = vi.fn();
    render(
      <Profiler id="canvas" onRender={onRender}>
        <DrawingCanvas strokeStore={strokeStore} />
      </Profiler>,
    );
    onRender.mockClear();

    strokeStore.append(remoteStroke);

    expect(canvasContext.strokeStyle).toBe("#0ea5e9");
    expect(canvasContext.moveTo).toHaveBeenCalledWith(40, 40);
    expect(canvasContext.lineTo).toHaveBeenCalledWith(120, 80);
    expect(canvasContext.stroke).toHaveBeenCalledOnce();
    expect(onRender).not.toHaveBeenCalled();
  });

  it("clears and redraws when the drawing is replaced", () => {
    const strokeStore = createStrokeStore();
    strokeStore.append(remoteStroke);
    render(<DrawingCanvas strokeStore={strokeStore} />);
    expect(canvasContext.stroke).toHaveBeenCalledOnce();
    canvasContext.clearRect.mockClear();
    canvasContext.stroke.mockClear();

    strokeStore.replace([remoteStroke, remoteStroke]);

    expect(canvasContext.clearRect).toHaveBeenCalledOnce();
    expect(canvasContext.stroke).toHaveBeenCalledTimes(2);
  });

  it("draws with the selected color", async () => {
    const user = userEvent.setup();
    render(<DrawingCanvas color="#ef4444" />);

    const canvas = screen.getByLabelText("Drawing canvas");

    await user.pointer([
      {
        coords: {
          clientX: 40,
          clientY: 40,
        },
        keys: "[MouseLeft>]",
        target: canvas,
      },
      {
        coords: {
          clientX: 120,
          clientY: 80,
        },
        pointerName: "mouse",
        target: canvas,
      },
      {
        keys: "[/MouseLeft]",
        target: canvas,
      },
    ]);

    expect(canvasContext.strokeStyle).toBe("#ef4444");
  });

  it("uses a wider white stroke when erasing", async () => {
    const user = userEvent.setup();
    render(<DrawingCanvas color="#ffffff" isErasing />);

    const canvas = screen.getByLabelText("Drawing canvas");

    await user.pointer([
      {
        coords: {
          clientX: 40,
          clientY: 40,
        },
        keys: "[MouseLeft>]",
        target: canvas,
      },
      {
        coords: {
          clientX: 120,
          clientY: 80,
        },
        pointerName: "mouse",
        target: canvas,
      },
      {
        keys: "[/MouseLeft]",
        target: canvas,
      },
    ]);

    expect(canvasContext.strokeStyle).toBe("#ffffff");
    expect(canvasContext.lineWidth).toBe(6);
  });

  it("shows the pen of another player without rendering React again", () => {
    const strokeStore = createStrokeStore();
    const onRender = vi.fn();
    const { container } = render(
      <Profiler id="canvas" onRender={onRender}>
        <DrawingCanvas disabled showsPen strokeStore={strokeStore} />
      </Profiler>,
    );
    onRender.mockClear();
    const pen = container.querySelector<HTMLElement>(".rm-pen")!;

    strokeStore.append(remoteStroke);
    expect(pen.style.transform).toBe("translate(30%, 40%)");
    expect(pen.style.opacity).toBe("1");

    strokeStore.replace([]);
    expect(pen.style.opacity).toBe("0");
    expect(onRender).not.toHaveBeenCalled();
  });

  it("does not draw when disabled", async () => {
    const user = userEvent.setup();
    render(<DrawingCanvas disabled />);

    const canvas = screen.getByLabelText("Drawing canvas");

    await user.pointer([
      {
        coords: {
          clientX: 40,
          clientY: 40,
        },
        keys: "[MouseLeft>]",
        target: canvas,
      },
      {
        coords: {
          clientX: 120,
          clientY: 80,
        },
        pointerName: "mouse",
        target: canvas,
      },
      {
        keys: "[/MouseLeft]",
        target: canvas,
      },
    ]);

    expect(canvasContext.lineTo).not.toHaveBeenCalled();
    expect(canvas).not.toHaveClass("rm-canvas--open");
  });
});
