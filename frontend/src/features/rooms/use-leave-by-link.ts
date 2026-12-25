"use client";

import { useEffect } from "react";

/**
 * Calls `onLeave` when the player follows any link to another page, including
 * the site header, which knows nothing about the room. Reloading, closing the
 * tab or opening a link in a new tab is not leaving.
 */
export function useLeaveByLink(onLeave: () => void) {
  useEffect(() => {
    function handleClick(event: MouseEvent) {
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>("a[href]")
          : null;

      if (
        link === null ||
        event.button !== 0 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (link.target !== "" && link.target !== "_self") ||
        link.hasAttribute("download") ||
        !link.protocol.startsWith("http") ||
        (link.origin === window.location.origin &&
          link.pathname === window.location.pathname)
      ) {
        return;
      }

      onLeave();
    }

    // Before the link itself reacts, while the connection is still open.
    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [onLeave]);
}
