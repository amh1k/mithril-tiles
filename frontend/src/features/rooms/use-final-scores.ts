"use client";

import { useEffect, useState } from "react";

import {
  fetchFinalScores,
  fetchParticipantPrincipal,
  type ResolvedGameFinalScore,
} from "@/features/rooms/final-scores";

export type FinalScoresStatus = "idle" | "loading" | "ready" | "failed";

type LoadedScores = {
  request: string;
  /** Null if loading failed. */
  scores: ResolvedGameFinalScore[] | null;
};

/** Loads the final scores, with player names, once a completed game is given. */
export function useFinalScores(completedGameId: string | null) {
  const [attempt, setAttempt] = useState(1);
  const [loaded, setLoaded] = useState<LoadedScores | null>(null);
  const request =
    completedGameId === null ? null : `${completedGameId}:${attempt}`;

  useEffect(() => {
    if (completedGameId === null || request === null) {
      return;
    }

    const abortController = new AbortController();
    const finishedRequest = request;

    loadFinalScores(completedGameId, abortController.signal)
      .catch(() => null)
      .then((scores) => {
        if (!abortController.signal.aborted) {
          setLoaded({ request: finishedRequest, scores });
        }
      });

    return () => {
      abortController.abort();
    };
  }, [completedGameId, request]);

  const current = loaded?.request === request ? loaded : null;
  const status: FinalScoresStatus =
    request === null
      ? "idle"
      : current === null
        ? "loading"
        : current.scores === null
          ? "failed"
          : "ready";

  return {
    finalScores: current?.scores ?? [],
    retry: () => setAttempt((currentAttempt) => currentAttempt + 1),
    status,
  };
}

async function loadFinalScores(
  gameId: string,
  signal: AbortSignal,
): Promise<ResolvedGameFinalScore[]> {
  const response = await fetchFinalScores(gameId, signal);

  return Promise.all(
    response.game_final_scores.map(async (score) => ({
      ...score,
      principal: await fetchParticipantPrincipal(
        score.game_id,
        score.participant_id,
        signal,
      ).catch(() => null),
    })),
  );
}
