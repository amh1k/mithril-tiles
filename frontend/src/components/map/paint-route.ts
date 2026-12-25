import { clamp, mix } from "./map-math";
import { ROUTE, ROUTE_STOPS } from "./map-places";

/** Turns map pixels into window pixels: window = map * scale + offset. */
export type Projection = { scale: number; offsetX: number; offsetY: number };

const INK = "#b3301c";
const HALO = "rgba(243, 214, 150, 0.8)";

/** Draws the route up to `reach`, with a cross on every place reached. */
export function paintRoute(
  context: CanvasRenderingContext2D,
  { scale, offsetX, offsetY }: Projection,
  reach: number,
  showStart: boolean,
) {
  const width = clamp(scale * 3.6, 2.6, 5.4);
  context.lineCap = "butt";
  context.lineJoin = "round";

  if (reach > 1) {
    context.beginPath();
    let previous = ROUTE[0];
    context.moveTo(previous.x * scale + offsetX, previous.y * scale + offsetY);
    for (const point of ROUTE) {
      const beyond = point.distance > reach;
      const share = beyond
        ? (reach - previous.distance) / (point.distance - previous.distance)
        : 1;
      context.lineTo(
        mix(previous.x, point.x, share) * scale + offsetX,
        mix(previous.y, point.y, share) * scale + offsetY,
      );
      if (beyond) {
        break;
      }
      previous = point;
    }
    context.setLineDash([width * 3.4, width * 1.7]);
    stroke(context, HALO, width + 3.5);
    stroke(context, INK, width);
    context.setLineDash([]);
  }

  if (reach < 2 && !showStart) {
    return;
  }

  context.lineCap = "round";
  for (const stop of Object.values(ROUTE_STOPS)) {
    const landed = clamp((reach - stop.distance + 14) / 14, 0, 1);
    if (landed === 0) {
      continue;
    }
    const arm = width * 2 * (1 + 0.7 * (1 - landed));
    const x = stop.x * scale + offsetX;
    const y = stop.y * scale + offsetY;
    context.globalAlpha = landed;
    context.beginPath();
    context.moveTo(x - arm, y - arm * 0.9);
    context.lineTo(x + arm, y + arm);
    context.moveTo(x + arm * 0.95, y - arm);
    context.lineTo(x - arm, y + arm * 0.9);
    stroke(context, HALO, width * 1.5 + 4);
    stroke(context, INK, width * 1.5);
    context.globalAlpha = 1;
  }
}

function stroke(
  context: CanvasRenderingContext2D,
  color: string,
  width: number,
) {
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}
