"use client";

import { useEffect, useState } from "react";

import {
  playableWordPacks,
  wordPacksResponseSchema,
  type WordPack,
} from "@/features/rooms/word-pack";

export type WordPackLoadStatus = "idle" | "preparing" | "ready" | "failed";

/** Loads the playable word packs and tracks the one chosen for this room. */
export function useWordPacks(activeWordPackId: string | undefined) {
  const [wordPacks, setWordPacks] = useState<WordPack[]>([]);
  const [selectedWordPackId, setSelectedWordPackId] = useState("");
  const [wordPackStatus, setWordPackStatus] =
    useState<WordPackLoadStatus>("idle");
  const [attempt, setAttempt] = useState(1);

  useEffect(() => {
    const abortController = new AbortController();

    async function loadWordPacks() {
      setWordPackStatus("preparing");

      const response = await fetch("/api/word-packs", {
        cache: "no-store",
        method: "GET",
        signal: abortController.signal,
      }).catch(() => undefined);

      if (abortController.signal.aborted) {
        return;
      }

      if (response === undefined || !response.ok) {
        setWordPackStatus("failed");
        return;
      }

      const parsedResponse = wordPacksResponseSchema.safeParse(
        await response.json().catch(() => undefined),
      );

      if (!parsedResponse.success) {
        setWordPackStatus("failed");
        return;
      }

      const activeWordPacks = playableWordPacks(parsedResponse.data.word_packs);

      setWordPacks(activeWordPacks);
      setSelectedWordPackId((currentId) =>
        activeWordPacks.some((pack) => pack.id === currentId)
          ? currentId
          : (activeWordPacks[0]?.id ?? ""),
      );
      setWordPackStatus("ready");
    }

    void loadWordPacks();

    return () => {
      abortController.abort();
    };
  }, [attempt]);

  const chosenWordPackId = activeWordPackId ?? selectedWordPackId;

  return {
    /** Loads the list again, after a failure or when it was empty. */
    reload: () => setAttempt((currentAttempt) => currentAttempt + 1),
    selectWordPack: setSelectedWordPackId,
    selectedWordPackId,
    status: wordPackStatus,
    /** The pack of the running game, or else the one selected for it. */
    wordPack: wordPacks.find((pack) => pack.id === chosenWordPackId) ?? null,
    wordPacks,
  };
}
