"use client";

import { useLayoutEffect, type RefObject } from "react";

/**
 * Plays an exit animation for an element that its page takes away. The router
 * removes a page at once, so a lifeless copy stays behind for `duration` ms
 * with the class `is-leaving`; the new page never waits for it.
 */
export function useExitGhost(
  ref: RefObject<HTMLElement | null>,
  duration: number,
) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }

    return () => {
      const { height, left, top, width } = element.getBoundingClientRect();
      const ghost = copyWithoutLife(element);

      // Runs after React has removed the page. Strict Mode and Suspense clean
      // up effects too, but leave the element in the document.
      queueMicrotask(() => {
        if (element.isConnected || width === 0) {
          return;
        }
        Object.assign(ghost.style, {
          height: `${height}px`,
          left: `${left}px`,
          margin: "0",
          pointerEvents: "none",
          position: "fixed",
          right: "auto",
          top: `${top}px`,
          width: `${width}px`,
          zIndex: "30",
        });
        document.body.append(ghost);
        window.setTimeout(() => ghost.remove(), duration);
      });
    };
  }, [duration, ref]);
}

function copyWithoutLife(element: HTMLElement): HTMLElement {
  const ghost = element.cloneNode(true) as HTMLElement;
  const fields = element.querySelectorAll("input");

  ghost.querySelectorAll("input").forEach((input, index) => {
    input.value = input.type === "password" ? "" : fields[index].value;
    input.removeAttribute("name");
  });
  for (const node of [ghost, ...ghost.querySelectorAll("[id], [role]")]) {
    node.removeAttribute("id");
    node.removeAttribute("role");
  }
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.classList.add("is-leaving");
  return ghost;
}
