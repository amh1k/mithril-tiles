import type { DrawStroke } from "@/features/realtime/protocol";

/**
 * More than a player can draw in one round, so nothing visible is lost, while
 * a misbehaving server cannot grow the page without limit.
 */
export const MAX_STROKES = 10_000;

export type StrokeStoreEvent =
  | { stroke: DrawStroke; type: "append" }
  /** The whole drawing changed: clear the canvas and draw `getStrokes()`. */
  | { type: "replace" };

/**
 * The drawing of the current round, kept outside React: strokes arrive many
 * times per second and only the canvas needs to know about them.
 */
export type StrokeStore = {
  append: (stroke: DrawStroke) => void;
  getStrokes: () => readonly DrawStroke[];
  replace: (strokes: readonly DrawStroke[]) => void;
  /** Returns a function that ends the subscription. */
  subscribe: (listener: (event: StrokeStoreEvent) => void) => () => void;
};

export function createStrokeStore(maxStrokes = MAX_STROKES): StrokeStore {
  const listeners = new Set<(event: StrokeStoreEvent) => void>();
  let strokes: DrawStroke[] = [];

  function notify(event: StrokeStoreEvent) {
    for (const listener of listeners) {
      listener(event);
    }
  }

  return {
    append(stroke) {
      strokes.push(stroke);
      // Trimmed in batches: removing one item from the front moves all others.
      if (strokes.length > maxStrokes * 1.1) {
        strokes = strokes.slice(-maxStrokes);
      }
      notify({ stroke, type: "append" });
    },
    getStrokes: () => strokes,
    replace(nextStrokes) {
      strokes = nextStrokes.slice(-maxStrokes);
      notify({ type: "replace" });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
