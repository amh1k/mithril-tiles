export const MAP_WIDTH = 1920;
export const MAP_HEIGHT = 1080;

export type MapPlace =
  | "home"
  | "hobbiton"
  | "bree"
  | "rivendell"
  | "rohan"
  | "minas"
  | "erebor";

type Stop = "Hobbiton" | "Bree" | "Rivendell" | "Rohan" | "Minas Tirith";

type PlaceView = {
  /** The point of the picture to look at. */
  x: number;
  y: number;
  /** Zoom above the size that just covers the window. */
  zoom: number;
  /** Where in the window that point lands, as a share of its size. */
  screenX: number;
  screenY: number;
  /** The same on narrow windows, where panels cover the whole width. */
  narrowScreenX?: number;
  /** How far the picture drifts at rest; 0 keeps it still. */
  drift: number;
  /** How much the map is darkened behind busy screens. */
  dim: number;
  /** How far the inked route reaches. */
  stop: Stop;
};

export const PLACES: Record<MapPlace, PlaceView> = {
  // The CSS of .map-img repeats these numbers for the first paint.
  home: { x: 1045, y: 520, zoom: 1.16, screenX: 0.5, screenY: 0.5, drift: 1, dim: 0, stop: "Hobbiton" },
  hobbiton: { x: 492, y: 216, zoom: 1.55, screenX: 0.24, screenY: 0.4, narrowScreenX: 0.5, drift: 0.6, dim: 0, stop: "Hobbiton" },
  bree: { x: 627, y: 226, zoom: 1.75, screenX: 0.72, screenY: 0.42, narrowScreenX: 0.5, drift: 0.6, dim: 0, stop: "Bree" },
  rivendell: { x: 928, y: 201, zoom: 1.7, screenX: 0.5, screenY: 0.36, drift: 0.5, dim: 0, stop: "Rivendell" },
  rohan: { x: 1000, y: 640, zoom: 1.5, screenX: 0.5, screenY: 0.5, drift: 0, dim: 0.32, stop: "Rohan" },
  minas: { x: 1240, y: 828, zoom: 1.75, screenX: 0.5, screenY: 0.62, drift: 0.5, dim: 0, stop: "Minas Tirith" },
  erebor: { x: 1275, y: 75, zoom: 1.45, screenX: 0.5, screenY: 0.3, drift: 0.4, dim: 0.2, stop: "Hobbiton" },
};

/** Follows the roads printed on the map; the journey stops at the named points. */
const TRAIL: ReadonlyArray<readonly [x: number, y: number, stop?: Stop]> = [
  [492, 216, "Hobbiton"], [545, 206], [627, 226, "Bree"], [700, 222],
  [765, 212], [830, 214], [880, 204], [928, 202, "Rivendell"],
  [962, 250], [944, 320], [935, 372], [985, 418],
  [1040, 470], [1090, 535], [1118, 605], [1104, 672],
  [1036, 712], [946, 716, "Rohan"], [985, 752], [1040, 787],
  [1100, 800], [1170, 808], [1240, 828, "Minas Tirith"],
];

/** A point with its distance from the start of the route, in map pixels. */
export type RoutePoint = { x: number; y: number; distance: number };

const STEPS_PER_LEG = 14;

export const { points: ROUTE, stops: ROUTE_STOPS } = traceRoute();

/** Runs a Catmull-Rom curve through the trail. */
function traceRoute() {
  const points: RoutePoint[] = [];
  const stops = {} as Record<Stop, RoutePoint>;
  let distance = 0;

  function add(x: number, y: number) {
    const previous = points.at(-1);
    if (previous) {
      distance += Math.hypot(x - previous.x, y - previous.y);
    }
    const point = { x, y, distance };
    points.push(point);
    return point;
  }

  TRAIL.forEach((from, leg) => {
    const before = TRAIL[Math.max(0, leg - 1)];
    const to = TRAIL[leg + 1];
    const start = add(from[0], from[1]);
    if (from[2]) {
      stops[from[2]] = start;
    }
    if (!to) {
      return;
    }
    const after = TRAIL[Math.min(TRAIL.length - 1, leg + 2)];
    for (let step = 1; step < STEPS_PER_LEG; step += 1) {
      const t = step / STEPS_PER_LEG;
      add(
        curve(before[0], from[0], to[0], after[0], t),
        curve(before[1], from[1], to[1], after[1], t),
      );
    }
  });

  return { points, stops };
}

function curve(a: number, b: number, c: number, d: number, t: number) {
  return (
    0.5 *
    (2 * b +
      (c - a) * t +
      (2 * a - 5 * b + 4 * c - d) * t ** 2 +
      (3 * b - a - 3 * c + d) * t ** 3)
  );
}
