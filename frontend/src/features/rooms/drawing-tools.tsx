"use client";

import type { KeyboardEvent } from "react";

import { CANVAS_PARCHMENT_COLOR } from "@/features/drawing/drawing-canvas";

export const DRAWING_COLORS = [
  {
    label: "Black",
    value: "#1d1a22",
  },
  {
    label: "Red",
    value: "#c2311d",
  },
  {
    label: "Amber",
    value: "#e0951f",
  },
  {
    label: "Emerald",
    value: "#2f8a5f",
  },
  {
    label: "Sky",
    value: "#2f7fb5",
  },
  {
    label: "Violet",
    value: "#6c4aa0",
  },
  {
    label: "Pink",
    value: "#cf5688",
  },
];
export const ERASER_COLOR = CANVAS_PARCHMENT_COLOR;
/** Diameters of the dots that stand for the brushes, in pixels. */
const DOT_SIZES = [5, 9, 14, 21];
export const BRUSH_SIZES = [
  { label: "Fine", value: 0.006 },
  { label: "Medium", value: 0.012 },
  { label: "Bold", value: 0.02 },
  { label: "Broad", value: 0.032 },
];

type DrawingToolsProps = {
  brushSize: number;
  drawingColor: string;
  onBrushSizeChange: (brushSize: number) => void;
  onColorChange: (color: string) => void;
};

export function DrawingTools({
  brushSize,
  drawingColor,
  onBrushSizeChange,
  onColorChange,
}: DrawingToolsProps) {
  const isErasing = drawingColor === ERASER_COLOR;

  return (
    <div
      aria-label="Drawing tool"
      className="rm-tools"
      data-flip="move"
      role="group"
    >
      <div
        aria-label="Drawing color"
        className="rm-colors"
        onKeyDown={handleRadioKeys}
        role="radiogroup"
      >
        {DRAWING_COLORS.map((color) => (
          <button
            key={color.value}
            aria-checked={drawingColor === color.value}
            aria-label={color.label}
            onClick={() => onColorChange(color.value)}
            role="radio"
            tabIndex={drawingColor === color.value ? 0 : -1}
            title={color.label}
            type="button"
          >
            <i style={{ backgroundColor: color.value }} />
          </button>
        ))}
        <button
          aria-checked={isErasing}
          aria-label="Eraser"
          className="rm-eraser"
          onClick={() => onColorChange(ERASER_COLOR)}
          role="radio"
          tabIndex={isErasing ? 0 : -1}
          title="Eraser"
          type="button"
        >
          <svg aria-hidden="true" viewBox="0 0 28 28">
            <path d="M4 18 15 6l9 8-9 10H9z" />
            <path d="m10 11 9 9M8 24h17" />
          </svg>
        </button>
      </div>

      <div
        aria-label="Brush size"
        className="rm-sizes"
        onKeyDown={handleRadioKeys}
        role="radiogroup"
      >
        {BRUSH_SIZES.map((size, index) => (
          <button
            key={size.label}
            aria-checked={brushSize === size.value}
            aria-label={`${size.label} brush`}
            onClick={() => onBrushSizeChange(size.value)}
            role="radio"
            tabIndex={brushSize === size.value ? 0 : -1}
            title={`${size.label} brush`}
            type="button"
          >
            <i style={{ height: DOT_SIZES[index], width: DOT_SIZES[index] }} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Arrow keys choose within a group, and Tab leaves it, as in native radios. */
function handleRadioKeys(event: KeyboardEvent<HTMLElement>) {
  const radios = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]'),
  ];
  const current = radios.findIndex((radio) => radio === event.target);
  let next: number;

  switch (event.key) {
    case "ArrowRight":
    case "ArrowDown":
      next = (current + 1) % radios.length;
      break;
    case "ArrowLeft":
    case "ArrowUp":
      next = (current - 1 + radios.length) % radios.length;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = radios.length - 1;
      break;
    default:
      return;
  }

  event.preventDefault();
  radios[next].focus();
  radios[next].click();
}
