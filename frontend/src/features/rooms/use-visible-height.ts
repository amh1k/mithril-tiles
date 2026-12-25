"use client";

import { useLayoutEffect, type RefObject } from "react";

/** A keyboard takes more than this. The bars of a browser take less. */
const MIN_KEYBOARD_HEIGHT = 120;
const TEXT_FIELD = "input:not([type=radio]):not([type=checkbox]), textarea";

type VisibleRoom = {
  /** The visual viewport, which pinch zoom makes smaller. */
  height: number;
  scale: number;
  /** The height at this width while nobody was typing. */
  fullHeight: number;
  isTyping: boolean;
};

/**
 * Zooming in must not change the room, and only typing in a window that got
 * lower means a keyboard: a low window alone still needs its scores and chat.
 */
export function fitRoom({
  fullHeight,
  height,
  isTyping,
  scale,
}: VisibleRoom) {
  const visibleHeight = Math.round(height * scale);
  return {
    hasKeyboard: isTyping && fullHeight - visibleHeight > MIN_KEYBOARD_HEIGHT,
    visibleHeight,
  };
}

/**
 * Keeps the room inside the part of the window that a keyboard leaves free.
 * iOS shrinks only the visual viewport, which media queries do not see.
 * Only touch devices have such a keyboard.
 */
export function useVisibleHeight(roomRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const room = roomRef.current;
    if (!viewport || room === null) {
      return;
    }

    let width = window.innerWidth;
    let fullHeight = window.innerHeight;
    let hadKeyboard = false;

    const fit = () => {
      // With a mouse, a lower window is only a resized window.
      const isTyping =
        window.matchMedia?.("(pointer: coarse)").matches === true &&
        room.contains(document.activeElement) &&
        document.activeElement?.matches(TEXT_FIELD) === true;
      if (!isTyping || window.innerWidth !== width) {
        // Closing the keyboard takes a moment after the field lost the focus.
        width = window.innerWidth;
        fullHeight = window.innerHeight;
      }

      const { hasKeyboard, visibleHeight } = fitRoom({
        fullHeight,
        height: viewport.height,
        isTyping,
        scale: viewport.scale,
      });
      room.style.setProperty("--vv", `${visibleHeight}px`);
      // iOS also moves the page up behind the keyboard.
      room.style.setProperty(
        "--vt",
        hasKeyboard && viewport.scale < 1.01 ? `${viewport.offsetTop}px` : "0px",
      );
      room.toggleAttribute("data-keyboard", hasKeyboard);
      if (hasKeyboard && !hadKeyboard) {
        document.activeElement?.scrollIntoView?.({ block: "nearest" });
      }
      hadKeyboard = hasKeyboard;
    };

    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    room.addEventListener("focusin", fit);
    return () => {
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
      room.removeEventListener("focusin", fit);
    };
  }, [roomRef]);
}
