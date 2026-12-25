import { cn } from "@/lib/utils";

const PATHS = {
  bot: "M5 11a7 7 0 0 1 14 0v7l-4 2H9l-4-2zM5 12h14M9 15.5h1M14 15.5h1M12 4V2",
  chat: "M4 5h16v11H11l-5 4v-4H4z",
  check: "M4 13l5 5L20 6",
  clock: "M7 3h10M7 21h10M8 3c0 5 8 6 8 9s-8 4-8 9M16 3c0 5-8 6-8 9s8 4 8 9",
  close: "M6 6l12 12M18 6 6 18",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  crown: "M4 18h16M4.5 14.5 3 7l5 3.5L12 5l4 5.5L21 7l-1.5 7.5z",
  leave: "M14 4H5v16h9M10 12h11M17 8l4 4-4 4",
  quill: "M4 20C7 12 11 5 20 4c0 7-4 12-12 12M4 20l8-8",
} as const;

const CORNER =
  "M3 61V14C3 7 7 3 14 3h47M9 50V24C9 14 14 9 24 9h26M9 24c8 0 15 4 15 11 0 5-7 6-7 1 0-3 3-4 4-2M24 9c0 8 4 15 11 15 5 0 6-7 1-7-3 0-4 3-2 4";

type IconProps = {
  /** "corner" is a manuscript ornament for a top left corner. */
  name: keyof typeof PATHS | "corner";
  className?: string;
};

export function Icon({ name, className }: IconProps) {
  const isCorner = name === "corner";

  return (
    <svg
      aria-hidden="true"
      className={cn("icon", className)}
      viewBox={isCorner ? "0 0 64 64" : "0 0 24 24"}
    >
      <path d={isCorner ? CORNER : PATHS[name]} />
    </svg>
  );
}
