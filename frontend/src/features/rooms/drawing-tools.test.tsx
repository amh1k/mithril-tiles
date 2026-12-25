import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";

import {
  BRUSH_SIZES,
  DRAWING_COLORS,
  DrawingTools,
} from "@/features/rooms/drawing-tools";

function Tools() {
  const [brushSize, setBrushSize] = useState(BRUSH_SIZES[0].value);
  const [color, setColor] = useState(DRAWING_COLORS[0].value);
  return (
    <DrawingTools
      brushSize={brushSize}
      drawingColor={color}
      onBrushSizeChange={setBrushSize}
      onColorChange={setColor}
    />
  );
}

it("chooses with the arrow keys and leaves a group with Tab", async () => {
  const user = userEvent.setup();
  render(<Tools />);

  await user.tab();
  expect(screen.getByRole("radio", { name: "Black" })).toHaveFocus();

  for (const [key, name] of [
    ["ArrowRight", "Red"],
    ["ArrowDown", "Amber"],
    ["ArrowLeft", "Red"],
    ["Home", "Black"],
    ["ArrowUp", "Eraser"],
    ["ArrowRight", "Black"],
    ["End", "Eraser"],
  ]) {
    await user.keyboard(`{${key}}`);
    const radio = screen.getByRole("radio", { name });
    expect(radio).toHaveFocus();
    expect(radio).toBeChecked();
  }

  await user.tab();
  expect(screen.getByRole("radio", { name: "Fine brush" })).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(screen.getByRole("radio", { name: "Medium brush" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "Eraser" })).toBeChecked();
});
