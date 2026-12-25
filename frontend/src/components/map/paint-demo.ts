import { clamp, mix } from "./map-math";
import type { Projection } from "./paint-route";

type Demo = { wrongGuess: string; rightGuess: string; paths: string[] };
type Stroke = { points: DOMPoint[]; length: number };
type TracedDemo = Omit<Demo, "paths"> & { strokes: Stroke[]; length: number };

/** The home screen shows the game itself: drawings with two guesses each. */
const DEMOS: Demo[] = [
  {
    wrongGuess: "A cheese?",
    rightGuess: "Hobbit hole!",
    paths: [
      "M8 206C40 92 84 50 130 50S214 92 236 206",
      "M4 206C70 199 170 212 240 205",
      "M126 100C156 98 174 122 173 150S152 204 124 203 76 182 77 151 97 101 126 100",
      "M124 112C146 110 161 129 161 151S145 191 124 191 89 174 89 151 102 113 124 112",
      "M150 150a4 4 0 1 0 .1 0",
      "M196 132a14 14 0 1 0 .1 0",
      "M196 133V160",
      "M182 146H210",
      "M88 62L86 30 104 26 106 54",
      "M95 18C88 6 106 4 98-10",
    ],
  },
  {
    wrongGuess: "A spoon?",
    rightGuess: "Sword!",
    paths: [
      "M66 178L176 52 208 22 200 66 86 196",
      "M76 186L194 48",
      "M42 160C62 170 92 196 104 216",
      "M72 192L40 224",
      "M60 182L28 214",
      "M34 218a11 11 0 1 0 .1 0",
    ],
  },
  {
    wrongGuess: "A swan?",
    rightGuess: "Ship!",
    paths: [
      "M30 156C90 172 160 170 216 148 204 190 178 206 150 207L88 207C58 202 40 184 30 156",
      "M122 164C120 120 124 70 121 24",
      "M129 38C176 64 194 104 190 138 170 146 150 148 130 147 134 110 133 70 129 38",
      "M114 52C92 84 74 112 62 140 82 147 98 148 113 147 114 116 115 84 114 52",
      "M121 24C134 18 142 30 156 22",
      "M6 226C22 212 34 214 44 226S72 214 84 226 110 214 122 226 150 214 162 226 188 214 200 226 226 216 238 224",
    ],
  },
];

/** Empty land east of Mirkwood, clear of every label. */
const SPOT = { x: 1368, y: 278, size: 186 };
const DEMO_SIZE = 240;
/** The pen also needs time to travel between two strokes. */
const PEN_TRAVEL = 26;

const DRAW_MS = 5200;
const HOLD_MS = 2600;
const FADE_MS = 500;
const DEMO_MS = DRAW_MS + HOLD_MS + FADE_MS;
/** A moment when the drawing is finished and both guesses are up. */
const FINISHED_MS = DRAW_MS + 1200;

export function createDemoPainter(context: CanvasRenderingContext2D) {
  const demos = DEMOS.map(trace);

  /** `time: "finished"` shows one complete drawing, for reduced motion. */
  return function paintDemo(
    { scale, offsetX, offsetY }: Projection,
    time: number | "finished",
    opacity: number,
  ) {
    const elapsed = time === "finished" ? FINISHED_MS : Math.max(0, time);
    const demo = demos[Math.floor(elapsed / DEMO_MS) % demos.length];
    const now = elapsed % DEMO_MS;
    const unit = (scale * SPOT.size) / DEMO_SIZE;
    const left = SPOT.x * scale + offsetX;
    const top = SPOT.y * scale + offsetY;

    context.save();
    context.globalAlpha =
      opacity * (1 - clamp((now - DRAW_MS - HOLD_MS) / FADE_MS, 0, 1));
    context.strokeStyle = "#16244a";
    context.lineWidth = 5.2 * unit;
    context.lineCap = "round";
    context.lineJoin = "round";

    let ink = demo.length * clamp(now / DRAW_MS, 0, 1);
    for (const { points, length } of demo.strokes) {
      if (ink <= 0) {
        break;
      }
      const reach = Math.min(1, ink / length) * (points.length - 1);
      const last = Math.floor(reach);
      context.beginPath();
      for (let index = 0; index <= last; index += 1) {
        context.lineTo(left + points[index].x * unit, top + points[index].y * unit);
      }
      if (last < points.length - 1) {
        const share = reach - last;
        const [from, to] = [points[last], points[last + 1]];
        context.lineTo(
          left + mix(from.x, to.x, share) * unit,
          top + mix(from.y, to.y, share) * unit,
        );
      }
      context.stroke();
      ink -= length + PEN_TRAVEL;
    }

    const guessLeft = left + 30 * unit;
    const guessTop = top + 232 * unit + 30;
    paintGuess(context, demo.wrongGuess, guessLeft, guessTop, now - DRAW_MS * 0.5, "#16244a");
    paintGuess(context, demo.rightGuess, guessLeft, guessTop + 44, now - DRAW_MS * 0.93, "#2c7a68");
    context.restore();
  };
}

function trace({ paths, ...guesses }: Demo): TracedDemo {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const strokes = paths.map((commands) => {
    path.setAttribute("d", commands);
    const length = path.getTotalLength();
    const steps = Math.max(4, Math.ceil(length / 4));
    const points = Array.from({ length: steps + 1 }, (_, step) =>
      path.getPointAtLength((length * step) / steps),
    );
    return { points, length };
  });
  const length = strokes.reduce(
    (total, stroke) => total + stroke.length + PEN_TRAVEL,
    0,
  );
  return { ...guesses, strokes, length };
}

function paintGuess(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  age: number,
  color: string,
) {
  if (age < 0) {
    return;
  }
  const t = clamp(age / 320, 0, 1) - 1;
  const pop = 1 + 2.2 * t ** 3 + 1.2 * t ** 2;

  context.save();
  context.translate(x, y);
  context.scale(pop, pop);
  context.globalAlpha *= Math.min(1, (t + 1) * 2.5);
  context.font = `700 20px ${getComputedStyle(document.body).fontFamily}`;
  const width = context.measureText(text).width + 28;
  context.fillStyle = color;
  context.beginPath();
  context.rect(0, -19, width, 38);
  context.moveTo(14, -18);
  context.lineTo(20, -29);
  context.lineTo(32, -18);
  context.fill();
  context.fillStyle = "#f3e6c4";
  context.textBaseline = "middle";
  context.fillText(text, 14, 1);
  context.restore();
}
