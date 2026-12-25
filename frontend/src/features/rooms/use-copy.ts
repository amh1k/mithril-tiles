"use client";

import { useEffect, useRef, useState } from "react";

type CopyStatus = "idle" | "copied" | "failed";

/** Copies a text and tells for a moment whether it worked. */
export function useCopy(text: () => string) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  async function copy() {
    let nextStatus: CopyStatus = "copied";
    try {
      await navigator.clipboard.writeText(text());
    } catch {
      nextStatus = "failed";
    }
    setStatus(nextStatus);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setStatus("idle"), 1_800);
  }

  return {
    copy: () => void copy(),
    label: (idleLabel: string) =>
      status === "idle"
        ? idleLabel
        : status === "copied"
          ? "Copied"
          : "Copying is blocked",
  };
}
