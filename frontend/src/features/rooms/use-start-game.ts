"use client";

import { useState } from "react";

import type { RoomCode } from "@/features/rooms/room-code";
import { startGameResponseSchema } from "@/features/rooms/start-game";
import type { WordPack } from "@/features/rooms/word-pack";
import { apiErrorMessage } from "@/lib/api/errors";

export type StartGameStatus = "idle" | "starting" | "started";

/** Asks the server to start the game with the given word pack. */
export function useStartGame(roomCode: RoomCode, wordPack: WordPack | null) {
  const [startGameError, setStartGameError] = useState<string | null>(null);
  const [startGameStatus, setStartGameStatus] =
    useState<StartGameStatus>("idle");

  async function handleStartGame() {
    if (wordPack === null || startGameStatus === "starting") {
      return;
    }

    setStartGameError(null);
    setStartGameStatus("starting");

    const response = await fetch(
      `/api/rooms/${encodeURIComponent(roomCode)}/start`,
      {
        body: JSON.stringify({
          word_pack_id: wordPack.id,
        }),
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
      },
    ).catch(() => undefined);

    if (response === undefined) {
      setStartGameError("The game service is temporarily unavailable.");
      setStartGameStatus("idle");
      return;
    }

    if (!response.ok) {
      setStartGameError(
        apiErrorMessage(
          await response.json().catch(() => undefined),
          "The game could not be started.",
        ),
      );
      setStartGameStatus("idle");
      return;
    }

    const parsedResponse = startGameResponseSchema.safeParse(
      await response.json().catch(() => undefined),
    );

    if (!parsedResponse.success) {
      setStartGameError(
        "Game start was accepted, but the response could not be fully understood.",
      );
      setStartGameStatus("idle");
      return;
    }

    // The room itself changes only through the realtime snapshot.
    setStartGameStatus("started");
  }

  return {
    errorMessage: startGameError,
    startGame: handleStartGame,
    status: startGameStatus,
  };
}
