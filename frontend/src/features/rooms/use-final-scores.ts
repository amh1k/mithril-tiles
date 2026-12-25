"use client";

import { useEffect, useState } from "react";

import {
  fetchFinalScores,
  fetchParticipantPrincipal,
  type ResolvedGameFinalScore,
} from "@/features/rooms/final-scores";

export type FinalScoresStatus = "idle" | "loading" | "ready" | "failed";

/** Loads the final scores, with player names, once the game has ended. */
export function useFinalScores(
  gameId: string | null,
  gameEndedAt: number | null,
) {
  const [finalScores, setFinalScores] = useState<ResolvedGameFinalScore[]>([]);
  const [finalScoresStatus, setFinalScoresStatus] =
    useState<FinalScoresStatus>("idle");

  useEffect(() => {
    if (gameEndedAt === null || gameId === null) {
      return;
    }

    const endedGameId = gameId;
    const abortController = new AbortController();

    async function loadFinalScores() {
      setFinalScoresStatus("loading");

      try {
        const response = await fetchFinalScores(
          endedGameId,
          abortController.signal,
        );

        if (abortController.signal.aborted) {
          return;
        }

        const resolvedScores = await Promise.all(
          response.game_final_scores.map(async (score) => {
            try {
              const scorePrincipal = await fetchParticipantPrincipal(
                score.game_id,
                score.participant_id,
                abortController.signal,
              );
              return {
                ...score,
                principal: scorePrincipal,
              };
            } catch {
              return {
                ...score,
                principal: null,
              };
            }
          }),
        );

        if (abortController.signal.aborted) {
          return;
        }

        setFinalScores(resolvedScores);
        setFinalScoresStatus("ready");
      } catch {
        if (!abortController.signal.aborted) {
          setFinalScoresStatus("failed");
        }
      }
    }

    void loadFinalScores();

    return () => {
      abortController.abort();
    };
  }, [gameId, gameEndedAt]);

  return { finalScores, status: finalScoresStatus };
}
