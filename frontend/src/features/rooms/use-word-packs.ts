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
  const [wordPack, setWordPack] = useState<WordPack | null>(null);
  const [selectedWordPackId, setSelectedWordPackId] = useState("");
  const [wordPackStatus, setWordPackStatus] =
    useState<WordPackLoadStatus>("idle");
  const [attempt, setAttempt] = useState(1);

  useEffect(() => {
    if (activeWordPackId === undefined || wordPack !== null) {
      return;
    }

    const activeWordPack =
      wordPacks.find((pack) => pack.id === activeWordPackId) ?? null;

    if (activeWordPack !== null) {
      const updateWordPack = window.setTimeout(() => {
        setSelectedWordPackId(activeWordPack.id);
        setWordPack(activeWordPack);
      }, 0);

      return () => window.clearTimeout(updateWordPack);
    }
  }, [activeWordPackId, wordPack, wordPacks]);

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
      setSelectedWordPackId(activeWordPacks[0]?.id ?? "");
      setWordPackStatus("ready");
    }

    void loadWordPacks();

    return () => {
      abortController.abort();
    };
  }, [attempt]);

  function handleConfirmWordPack() {
    const selectedWordPack =
      wordPacks.find((pack) => pack.id === selectedWordPackId) ?? null;

    setWordPack(selectedWordPack);
  }

  return {
    /** Loads the list again, after a failure or when it was empty. */
    reload: () => setAttempt((currentAttempt) => currentAttempt + 1),
    confirmWordPack: handleConfirmWordPack,
    selectWordPack: setSelectedWordPackId,
    selectedWordPackId,
    status: wordPackStatus,
    wordPack,
    wordPacks,
  };
}
