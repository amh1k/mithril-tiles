import Link from "next/link";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

const TILE = "M36 22l13 7.5v12L36 49l-13-7.5v-12zM23 29.5l13 7.5 13-7.5M36 37v12";

/** The mark of the game pressed in wax. */
export function WaxSeal({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 72 72">
      <path
        d="M37 3c6-1 9 3 14 5s10 3 12 9 1 9 4 14 3 10 0 15-3 9-8 13-8 7-14 8-9 3-15 1-10-2-15-6-8-7-10-13-3-9-1-15 1-10 5-15 6-8 12-10 10-5 16-6z"
        fill="#8f2212"
      />
      <path
        d="M36 5c6-1 9 3 13 5s10 3 12 8 1 9 3 13 3 9 0 14-3 8-8 12-7 6-13 7-9 2-14 1-10-2-14-6-8-6-9-12-3-9-1-14 1-9 5-14 6-7 11-9 9-4 15-5z"
        fill="#c33a24"
      />
      <circle cx="36" cy="35.5" fill="#a62a17" r="22" />
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 32a22 22 0 0 1 42-3" stroke="#7f1d10" strokeWidth="2" />
        <path d="M57 40a22 22 0 0 1-41 2" stroke="#e8755c" strokeWidth="1.6" />
        <path d={TILE} stroke="#7a1a0d" strokeWidth="2.6" />
        <path d={TILE} stroke="#f0937c" strokeWidth="1.3" transform="translate(.8 1.2)" />
      </g>
    </svg>
  );
}

type SealButtonProps = ComponentProps<"button"> & {
  /** Work is in progress: the seal turns and the button cannot be pressed. */
  pending?: boolean;
};

/** The one primary action of a screen. */
export function SealButton({
  children,
  className,
  disabled,
  pending = false,
  type = "button",
  ...props
}: SealButtonProps) {
  return (
    <button
      aria-busy={pending || undefined}
      className={cn("btn-seal", className)}
      disabled={disabled || pending}
      type={type}
      {...props}
    >
      <WaxSeal className="btn-seal__stamp" />
      {children}
    </button>
  );
}

export function SealLink({
  children,
  className,
  ...props
}: ComponentProps<typeof Link>) {
  return (
    <Link className={cn("btn-seal", className)} {...props}>
      <WaxSeal className="btn-seal__stamp" />
      {children}
    </Link>
  );
}
