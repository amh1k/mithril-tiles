import type { CSSProperties } from "react";

import { cn } from "@/lib/utils";

const TINTS = [
  "#8a2f45", "#2c6f8a", "#5c7030", "#8a5520",
  "#5f478f", "#2c7a68", "#9a4a1f", "#44608f",
];
const FIELDS = ["chief", "bend", "pale", "saltire"];

type ShieldBadgeProps = {
  name: string;
  /** Decides colour and pattern. Pass an id to tell equal names apart. */
  seed?: string;
  /** Width in pixels. */
  size?: number;
  host?: boolean;
  winner?: boolean;
  className?: string;
};

/** A player's coat of arms. Decorative: always show the name next to it. */
export function ShieldBadge({
  name,
  seed = name,
  size,
  host = false,
  winner = false,
  className,
}: ShieldBadgeProps) {
  let hash = 7;
  for (const character of seed) {
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
  }
  const initial = [...name.trim()][0] ?? "?";
  const style = {
    "--tint": TINTS[hash % TINTS.length],
    ...(size === undefined ? {} : { "--size": `${size}px` }),
  } as CSSProperties;

  return (
    <span
      aria-hidden="true"
      className={cn(
        "shield",
        host && "shield--host",
        winner && "shield--winner",
        className,
      )}
      data-field={FIELDS[(hash >>> 4) % FIELDS.length]}
      style={style}
    >
      <b>{initial.toUpperCase()}</b>
    </span>
  );
}
