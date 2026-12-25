import { describe, expect, it } from "vitest";

import {
  MAP_HEIGHT,
  MAP_WIDTH,
  PLACES,
  ROUTE,
  ROUTE_STOPS,
} from "./map-places";

describe("map route", () => {
  it("reaches the stops in the order of a game", () => {
    const distances = [
      ROUTE_STOPS.Hobbiton,
      ROUTE_STOPS.Bree,
      ROUTE_STOPS.Rivendell,
      ROUTE_STOPS.Rohan,
      ROUTE_STOPS["Minas Tirith"],
    ].map(({ distance }) => distance);

    expect(distances[0]).toBe(0);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(new Set(distances).size).toBe(5);
    expect(ROUTE.at(-1)).toEqual(ROUTE_STOPS["Minas Tirith"]);
  });

  it("stays on the picture", () => {
    for (const { x, y } of [...ROUTE, ...Object.values(PLACES)]) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(MAP_WIDTH);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(MAP_HEIGHT);
    }
  });
});
