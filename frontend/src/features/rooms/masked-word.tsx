"use client";

import { useLayoutEffect, useRef } from "react";

import { animate, EASE_OUT } from "@/features/rooms/motion";

/** Hints that arrive this soon after entering were given before. */
const CATCH_UP_MS = 1_200;
const LONG_WORD = 12;

type MaskedWordProps = {
  isFound: boolean;
  /** Null until the first hint. An underscore stands for a hidden letter. */
  word: string | null;
};

/** The letters known so far. New ones are stamped on. */
export function MaskedWord({ isFound, word }: MaskedWordProps) {
  const lettersRef = useRef<HTMLSpanElement | null>(null);
  const shownRef = useRef<string | null>(null);
  const mountedAtRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const now = performance.now();
    mountedAtRef.current ??= now;
    const before = shownRef.current;
    shownRef.current = word;
    if (
      word === null ||
      word === before ||
      now - mountedAtRef.current < CATCH_UP_MS
    ) {
      return;
    }

    const previous = before === null ? [] : Array.from(before);
    const letters = Array.from(word);
    let stamped = 0;
    Array.from(lettersRef.current?.children ?? []).forEach((slot, index) => {
      if (before === null) {
        animate(
          slot,
          [
            { opacity: 0, transform: "scaleX(0)" },
            { opacity: 1, transform: "none" },
          ],
          { delay: index * 35, duration: 320, easing: EASE_OUT, fill: "backwards" },
        );
      }
      if (letters[index] !== "_" && previous[index] !== letters[index]) {
        animate(
          slot.firstElementChild,
          [
            { opacity: 0, transform: "translateY(-16px) scale(1.7) rotate(-9deg)" },
            { offset: 0.7, opacity: 1, transform: "translateY(1px) scale(.96)" },
            { opacity: 1, transform: "none" },
          ],
          {
            delay: (before === null ? 320 : 0) + stamped++ * 110,
            duration: 480,
            easing: EASE_OUT,
            fill: "backwards",
          },
        );
      }
    });
  }, [word]);

  if (word === null) {
    return (
      <span className="rm-soon">
        {isFound ? "You found the word" : "The first hint comes soon"}
      </span>
    );
  }

  const letters = Array.from(word);
  return (
    <span
      ref={lettersRef}
      aria-label={wordLabel(letters, isFound)}
      className={[
        "rm-letters",
        isFound && !letters.includes("_") ? "is-found" : "",
        letters.length > LONG_WORD ? "rm-letters--long" : "",
      ].join(" ")}
      role="img"
    >
      {letters.map((letter, index) => (
        <span
          key={index}
          className={/\s/.test(letter) ? "rm-letter rm-letter--gap" : "rm-letter"}
        >
          <b>{letter === "_" ? "" : letter}</b>
        </span>
      ))}
    </span>
  );
}

function wordLabel(letters: string[], isFound: boolean): string {
  if (isFound && !letters.includes("_")) {
    return `The word is ${letters.join("")}`;
  }
  const spoken = letters.map((letter) =>
    letter === "_" ? "blank" : /\s/.test(letter) ? "space" : letter.toUpperCase(),
  );
  return `Masked word: ${spoken.join(", ")}`;
}
