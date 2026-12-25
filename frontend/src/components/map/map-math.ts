export const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

export const mix = (from: number, to: number, share: number) =>
  from + (to - from) * share;

export const easeInOutQuart = (t: number) =>
  t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2;

export const smoothstep = (t: number) => t * t * (3 - 2 * t);
