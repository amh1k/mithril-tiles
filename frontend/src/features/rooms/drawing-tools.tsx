"use client";

import { Check, Eraser } from "lucide-react";

import { CANVAS_PARCHMENT_COLOR } from "@/features/drawing/drawing-canvas";

export const DRAWING_COLORS = [
  {
    label: "Black",
    value: "#111827",
  },
  {
    label: "Red",
    value: "#ef4444",
  },
  {
    label: "Amber",
    value: "#f59e0b",
  },
  {
    label: "Emerald",
    value: "#10b981",
  },
  {
    label: "Sky",
    value: "#0ea5e9",
  },
  {
    label: "Violet",
    value: "#8b5cf6",
  },
  {
    label: "Pink",
    value: "#ec4899",
  },
];
export const ERASER_COLOR = CANVAS_PARCHMENT_COLOR;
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
      className="panel-enter flex flex-wrap items-center gap-3"
      aria-label="Drawing tool"
      role="group"
    >
      <div
        className="flex flex-wrap gap-2"
        aria-label="Drawing color"
        role="radiogroup"
      >
        {DRAWING_COLORS.map((color) => (
          <button
            key={color.value}
            aria-checked={drawingColor === color.value}
            aria-label={color.label}
            className="relative flex size-11 touch-manipulation items-center justify-center rounded-full border border-[#d3b878]/65 ring-offset-[#1b100a] transition-[transform,box-shadow] duration-200 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5c982] focus-visible:ring-offset-2 active:scale-95 aria-checked:ring-2 aria-checked:ring-[#e5c982] aria-checked:ring-offset-2"
            onClick={() => onColorChange(color.value)}
            role="radio"
            style={{
              backgroundColor: color.value,
            }}
            type="button"
          >
            {drawingColor === color.value && (
              <Check
                className="size-4 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
                aria-hidden="true"
              />
            )}
          </button>
        ))}
        <button
          aria-checked={isErasing}
          aria-label="Eraser"
          className="flex size-11 touch-manipulation items-center justify-center rounded-full border border-[#d3b878]/70 bg-[#8d6b45] text-[#fff1d6] ring-offset-[#1b100a] transition-[transform,background-color,box-shadow] duration-200 hover:scale-105 hover:bg-[#a27d51] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5c982] focus-visible:ring-offset-2 active:scale-95 aria-checked:bg-[#d3b878] aria-checked:text-[#24170f] aria-checked:ring-2 aria-checked:ring-[#e5c982] aria-checked:ring-offset-2"
          onClick={() => onColorChange(ERASER_COLOR)}
          role="radio"
          type="button"
        >
          {isErasing ? (
            <Check className="size-4" aria-hidden="true" />
          ) : (
            <Eraser className="size-4" aria-hidden="true" />
          )}
        </button>
      </div>

      <div
        className="flex items-center gap-1.5 border-l border-[#946440]/45 pl-3"
        aria-label="Brush size"
        role="radiogroup"
      >
        {BRUSH_SIZES.map((size) => (
          <button
            key={size.label}
            aria-checked={brushSize === size.value}
            aria-label={`${size.label} brush`}
            className="flex size-11 touch-manipulation items-center justify-center rounded-lg border border-[#9b7449]/70 bg-[#3a281b] text-[#ead9bd] transition-[transform,background-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-[#4a3322] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5c982] focus-visible:ring-offset-2 focus-visible:ring-offset-[#1b100a] active:translate-y-0 aria-checked:border-[#e5c982] aria-checked:bg-[#d3b878] aria-checked:text-[#24170f]"
            onClick={() => onBrushSizeChange(size.value)}
            role="radio"
            title={`${size.label} brush`}
            type="button"
          >
            <span
              className="rounded-full bg-current"
              style={{
                height: `${Math.max(4, Math.round(size.value * 300))}px`,
                width: `${Math.max(4, Math.round(size.value * 300))}px`,
              }}
            />
          </button>
        ))}
      </div>
    </div>
  );
}
