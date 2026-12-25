"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { Icon } from "./icon";

/** Closes a page that lies over another one. Escape does the same. */
export function CloseLink({ href, label }: { href: string; label: string }) {
  const router = useRouter();

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) {
        router.push(href);
      }
    }

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [href, router]);

  return (
    <Link
      aria-label={label}
      className="btn btn--quiet btn--icon banner__close"
      href={href}
    >
      <Icon name="close" />
    </Link>
  );
}
