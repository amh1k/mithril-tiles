export const EASE_OUT = "cubic-bezier(.16,.84,.28,1)";
export const EASE_IN_OUT = "cubic-bezier(.65,0,.3,1)";
/** Overshoots a little, for things that are stamped or pinned on. */
export const EASE_STAMP = "cubic-bezier(.3,1.5,.5,1)";

const REDUCED_MS = 160;

export function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Runs an animation, or only a short fade for people who want less motion. */
export function animate(
  node: Element | null | undefined,
  frames: Keyframe[],
  options: KeyframeAnimationOptions,
): Animation | null {
  if (!node || typeof node.animate !== "function") {
    return null;
  }
  if (!prefersReducedMotion()) {
    return node.animate(frames, options);
  }

  const opacity = (frame: Keyframe | undefined) => frame?.opacity ?? 1;
  return node.animate(
    [{ opacity: opacity(frames[0]) }, { opacity: opacity(frames.at(-1)) }],
    { duration: REDUCED_MS, id: options.id },
  );
}

/** Rises into place. For things that appear in an existing screen. */
export function riseIn(node: Element | null | undefined, delay = 0) {
  return animate(
    node,
    [
      { opacity: 0, transform: "translateY(14px)" },
      { opacity: 1, transform: "none" },
    ],
    { delay, duration: 320, easing: EASE_OUT, fill: "backwards" },
  );
}
