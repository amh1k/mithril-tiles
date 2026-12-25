"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, type ReactNode } from "react";

import { cn } from "@/lib/utils";
import { useExitGhost } from "./use-exit-ghost";

type BannerProps = {
  children: ReactNode;
  /** A wide banner for reading hangs on the right. */
  wide?: boolean;
  logo?: boolean;
  className?: string;
};

/** A lapis cloth hung from the top of the window: the frame of most screens. */
export function Banner({
  children,
  className,
  logo = false,
  wide = false,
}: BannerProps) {
  const ref = useRef<HTMLElement>(null);
  useExitGhost(ref, 320);

  return (
    <section className={cn("banner", wide && "banner--wide", className)} ref={ref}>
      <div className="banner__in">
        {logo && (
          <Link aria-label="Mithril Tiles home" className="banner__home" href="/">
            <Image
              alt=""
              className="banner__logo"
              height={950}
              preload
              sizes="400px"
              src="/images/logo-gold.png"
              width={1639}
            />
          </Link>
        )}
        {children}
      </div>
    </section>
  );
}
