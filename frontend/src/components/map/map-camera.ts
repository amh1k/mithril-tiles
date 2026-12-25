import { clamp, easeInOutQuart, mix, smoothstep } from "./map-math";
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  PLACES,
  ROUTE_STOPS,
  type MapPlace,
} from "./map-places";
import { createDemoPainter } from "./paint-demo";
import { paintRoute } from "./paint-route";

type View = { x: number; y: number; zoom: number; reach: number };
type Flight = {
  from: View;
  to: View;
  /** Speed left over from the flight this one interrupted. */
  carried: { x: number; y: number; zoom: number };
  startedAt: number;
  duration: number;
  /** How far the camera pulls back on the way. */
  dip: number;
};

export type MapElements = {
  plane: HTMLElement;
  image: HTMLElement;
  canvas: HTMLCanvasElement;
  dim: HTMLElement;
};

export type MapCamera = {
  flyTo: (place: MapPlace) => void;
  destroy: () => void;
};

const NARROW_WINDOW = 760;
const DEMO_MIN_WINDOW = 1000;
const DRIFT_MARGIN = 26;

/**
 * One camera over one picture. The route and the demo drawing sit on a canvas
 * in the same plane, so they stay glued to the map. Everything moves with
 * transforms from a single frame loop, which stops while nothing moves.
 */
export function createMapCamera(
  { plane, image, canvas, dim }: MapElements,
  firstPlace: MapPlace,
): MapCamera | null {
  const context = canvas.getContext("2d");
  if (context === null) {
    return null;
  }
  const ink = context;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const paintDemo = createDemoPainter(ink);

  let place = firstPlace;
  let width = 0;
  let height = 0;
  let cover = 1;
  let pixelRatio = 1;
  let view: View = { x: 0, y: 0, zoom: 1, reach: 0 };
  let tilt = 0;
  const velocity = { x: 0, y: 0, zoom: 0 };
  let flight: Flight | null = null;
  let fade: Animation | null = null;
  let frame = 0;
  let lastFrameAt = 0;
  let driftTime = 0;
  let driftStrength = PLACES[place].drift;
  let demoOpacity = place === "home" ? 1 : 0;
  let demoTime = -900;

  measure();
  dim.style.opacity = String(PLACES[place].dim);
  image.dataset.ready = "true";
  window.addEventListener("resize", handleResize);
  reducedMotion.addEventListener("change", wake);
  wake();

  return {
    flyTo(next) {
      if (next === place) {
        return;
      }
      place = next;
      dim.style.opacity = String(PLACES[place].dim);
      const to = viewOf(place);

      if (reducedMotion.matches) {
        flight = null;
        cutTo(to);
        return;
      }

      const distance = Math.hypot(to.x - view.x, to.y - view.y);
      flight = {
        from: { ...view },
        to,
        carried: { ...velocity },
        startedAt: performance.now(),
        duration: clamp(1150 + distance * 1.1, 1200, 2100),
        dip: clamp(distance / 1500, 0, 0.32),
      };
      wake();
    },
    destroy() {
      cancelAnimationFrame(frame);
      fade?.cancel();
      window.removeEventListener("resize", handleResize);
      reducedMotion.removeEventListener("change", wake);
      delete image.dataset.ready;
      image.style.transform = "";
      plane.style.transform = "";
    },
  };

  function viewOf(name: MapPlace): View {
    const { narrowScreenX, screenX, screenY, stop, x, y, zoom } = PLACES[name];
    const scale = cover * zoom;
    const shareX =
      width < NARROW_WINDOW ? (narrowScreenX ?? screenX) : screenX;
    return keepInside(
      {
        x: x + ((0.5 - shareX) * width) / scale,
        y: y + ((0.5 - screenY) * height) / scale,
        zoom,
        reach: ROUTE_STOPS[stop].distance,
      },
      DRIFT_MARGIN,
    );
  }

  /** Never shows anything past the edge of the picture. */
  function keepInside(target: View, margin: number): View {
    const scale = cover * target.zoom;
    const halfWidth = Math.min((width / 2 + margin) / scale, MAP_WIDTH / 2);
    const halfHeight = Math.min((height / 2 + margin) / scale, MAP_HEIGHT / 2);
    return {
      ...target,
      x: clamp(target.x, halfWidth, MAP_WIDTH - halfWidth),
      y: clamp(target.y, halfHeight, MAP_HEIGHT - halfHeight),
    };
  }

  function measure() {
    width = window.innerWidth;
    height = window.innerHeight;
    pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    cover = Math.max(width / MAP_WIDTH, height / MAP_HEIGHT);
    canvas.width = width * pixelRatio;
    canvas.height = height * pixelRatio;
    if (flight) {
      flight.to = viewOf(place);
    } else {
      view = viewOf(place);
    }
  }

  function handleResize() {
    if (width === window.innerWidth && height === window.innerHeight) {
      return;
    }
    measure();
    paint();
    wake();
  }

  function cutTo(to: View) {
    fade?.cancel();
    view = to;
    demoOpacity = place === "home" ? 1 : 0;
    paint();
    fade = plane.animate({ opacity: [0, 1] }, { duration: 220 });
  }

  function wake() {
    if (frame === 0) {
      lastFrameAt = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  function tick(now: number) {
    frame = 0;
    const elapsed = clamp(now - lastFrameAt, 0, 50);
    lastFrameAt = now;
    if (flight) {
      advance(flight, now, elapsed);
    }

    const still = reducedMotion.matches;
    const restDrift = PLACES[place].drift;
    const wantedDrift = flight || still ? 0 : restDrift;
    driftStrength += (wantedDrift - driftStrength) * Math.min(1, elapsed / 900);
    if (!still) {
      driftTime += elapsed * driftStrength;
    }

    const showDemo =
      place === "home" &&
      (flight === null || now - flight.startedAt > flight.duration * 0.6);
    demoOpacity = clamp(
      demoOpacity + (showDemo ? elapsed / 500 : -elapsed / 260),
      0,
      1,
    );
    demoTime = demoOpacity > 0 ? demoTime + elapsed : -900;

    paint();
    if (
      flight ||
      (demoOpacity > 0 && demoOpacity < 1) ||
      (!still && (restDrift > 0 || driftStrength > 0.004))
    ) {
      frame = requestAnimationFrame(tick);
    }
  }

  function advance(current: Flight, now: number, elapsed: number) {
    const { carried, dip, duration, from, startedAt, to } = current;
    const flown = Math.max(0, now - startedAt);
    const t = clamp(flown / duration, 0, 1);
    const eased = easeInOutQuart(t);
    const before = view;
    // An interrupted flight bends into the new one instead of stopping dead.
    const carry = flown * Math.exp(-flown / 170) * (1 - t);
    const level = Math.exp(
      mix(Math.log(from.zoom), Math.log(to.zoom), eased) -
        dip * Math.sin(Math.PI * eased),
    );
    view = keepInside(
      {
        x: mix(from.x, to.x, eased) + carried.x * carry,
        y: mix(from.y, to.y, eased) + carried.y * carry,
        zoom: Math.max(1.02, level + carried.zoom * carry),
        reach: mix(from.reach, to.reach, smoothstep(clamp(t * 1.12 - 0.06, 0, 1))),
      },
      0,
    );
    tilt = Math.sin(Math.PI * eased) * clamp(dip * 28, 0, 7);
    if (elapsed > 0) {
      velocity.x = (view.x - before.x) / elapsed;
      velocity.y = (view.y - before.y) / elapsed;
      velocity.zoom = (view.zoom - before.zoom) / elapsed;
    }
    if (t >= 1) {
      flight = null;
      tilt = 0;
      velocity.x = velocity.y = velocity.zoom = 0;
    }
  }

  function paint() {
    const seconds = driftTime / 1000;
    const shown = keepInside(
      {
        ...view,
        x: view.x + (Math.sin(seconds * 0.115) * 42) / cover,
        y: view.y + ((Math.sin(seconds * 0.083 + 1) - Math.sin(1)) * 30) / cover,
      },
      0,
    );
    const scale = cover * shown.zoom;
    const offsetX = width / 2 - shown.x * scale;
    const offsetY = height / 2 - shown.y * scale;
    image.style.transform = `translate3d(${offsetX}px, ${offsetY}px, 0) scale(${scale})`;
    plane.style.transform =
      tilt > 0.01
        ? `perspective(1400px) rotateX(${tilt}deg) scale(${1 + tilt * 0.013})`
        : "";

    ink.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ink.clearRect(0, 0, width, height);
    const projection = { scale, offsetX, offsetY };
    paintRoute(ink, projection, view.reach, place === "hobbiton");
    if (demoOpacity > 0 && width >= DEMO_MIN_WINDOW) {
      paintDemo(
        projection,
        reducedMotion.matches ? "finished" : demoTime,
        demoOpacity,
      );
    }
  }
}
