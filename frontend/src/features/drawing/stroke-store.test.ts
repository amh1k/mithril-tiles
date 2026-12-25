import { expect, it, vi } from "vitest";

import { createStrokeStore } from "@/features/drawing/stroke-store";
import type { DrawStroke } from "@/features/realtime/protocol";

function stroke(position: number): DrawStroke {
  return {
    brush_size: 0.01,
    color: "#111827",
    from_x: position,
    from_y: 0,
    to_x: position,
    to_y: 1,
  };
}

it("tells subscribers about added and replaced strokes until they leave", () => {
  const store = createStrokeStore();
  const listener = vi.fn();
  const unsubscribe = store.subscribe(listener);

  store.append(stroke(0.1));
  expect(listener).toHaveBeenLastCalledWith({
    stroke: stroke(0.1),
    type: "append",
  });

  store.replace([stroke(0.2), stroke(0.3)]);
  expect(listener).toHaveBeenLastCalledWith({ type: "replace" });
  expect(store.getStrokes()).toEqual([stroke(0.2), stroke(0.3)]);

  unsubscribe();
  store.append(stroke(0.4));
  expect(listener).toHaveBeenCalledTimes(2);
});

it("keeps only the newest strokes of an endless drawing", () => {
  const store = createStrokeStore(10);

  for (let index = 0; index < 100; index++) {
    store.append(stroke(index / 100));
    expect(store.getStrokes().length).toBeLessThanOrEqual(11);
  }
  expect(store.getStrokes().at(-1)).toEqual(stroke(0.99));

  store.replace(Array.from({ length: 50 }, (_, index) => stroke(index / 100)));
  expect(store.getStrokes()).toHaveLength(10);
  expect(store.getStrokes()[0]).toEqual(stroke(0.4));
});

it("remembers the drawing that was cleared last, even if it was empty", () => {
  const store = createStrokeStore();
  store.replace([stroke(0.1)]);
  store.append(stroke(0.2));
  expect(store.getClearedStrokes()).toEqual([]);

  store.replace([]);
  expect(store.getStrokes()).toEqual([]);
  expect(store.getClearedStrokes()).toEqual([stroke(0.1), stroke(0.2)]);

  store.replace([]);
  expect(store.getClearedStrokes()).toEqual([]);
});
