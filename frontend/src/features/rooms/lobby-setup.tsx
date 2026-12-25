"use client";

import { useLayoutEffect, useRef } from "react";

import { SealButton } from "@/components/ui/seal-button";
import type { StartGameStatus } from "@/features/rooms/use-start-game";
import type { WordPackLoadStatus } from "@/features/rooms/use-word-packs";
import type { WordPack } from "@/features/rooms/word-pack";

type LobbySetupProps = {
  canStartGame: boolean;
  hasEnoughPlayers: boolean;
  isConnected: boolean;
  isHost: boolean;
  onRetryWordPacks: () => void;
  onSelectWordPack: (wordPackId: string) => void;
  onStartGame: () => void;
  selectedWordPackId: string;
  startGameError: string | null;
  startGameStatus: StartGameStatus;
  wordPackStatus: WordPackLoadStatus;
  wordPacks: WordPack[];
};

/** What has to happen before the first round: a word pack and the start. */
export function LobbySetup({
  canStartGame,
  hasEnoughPlayers,
  isConnected,
  isHost,
  onRetryWordPacks,
  onSelectWordPack,
  onStartGame,
  selectedWordPackId,
  startGameError,
  startGameStatus,
  wordPackStatus,
  wordPacks,
}: LobbySetupProps) {
  const setupRef = useRef<HTMLElement | null>(null);

  // The chat of the lobby starts below this box, whatever its height.
  useLayoutEffect(() => {
    const setup = setupRef.current;
    const room = setup?.closest<HTMLElement>(".rm");
    if (!setup || !room) {
      return;
    }

    const fit = () =>
      room.style.setProperty("--setup", `${setup.offsetHeight}px`);
    fit();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(fit);
    observer.observe(setup);
    return () => observer.disconnect();
  }, []);

  const isLoading = wordPackStatus === "idle" || wordPackStatus === "preparing";
  const problem =
    wordPackStatus === "failed"
      ? "Word packs could not be loaded."
      : wordPackStatus === "ready" && wordPacks.length === 0
        ? "No active word packs are available."
        : null;
  const hint =
    startGameStatus === "started"
      ? "Game start request accepted."
      : !isConnected
        ? "You can start when the connection is back."
        : !hasEnoughPlayers
          ? "You need at least one more player, or a bot."
          : null;

  return (
    <section
      ref={setupRef}
      aria-label="Game setup"
      className="rm-setup"
      data-flip="move"
    >
      {!isHost && (
        <p className="rm-hostwait">
          The host picks the word pack and starts the game.
        </p>
      )}
      {isLoading && isHost && <p role="status">Loading word packs…</p>}
      {problem !== null && (
        <>
          <p className="rm-bad" role="alert">
            {problem}
          </p>
          <button className="btn" onClick={onRetryWordPacks} type="button">
            Try again
          </button>
        </>
      )}
      {isHost && wordPacks.length > 0 && problem === null && (
        <fieldset
          className="rm-packs"
          disabled={startGameStatus !== "idle"}
        >
          <legend>Word pack</legend>
          {wordPacks.map((pack) => (
            <label key={pack.id} className="rm-pack">
              <input
                checked={pack.id === selectedWordPackId}
                name="word-pack"
                onChange={() => onSelectWordPack(pack.id)}
                type="radio"
                value={pack.id}
              />
              <span>
                <b>{pack.name}</b>
                {pack.word_count !== undefined && (
                  <em>
                    {pack.word_count} {pack.word_count === 1 ? "word" : "words"}
                  </em>
                )}
                {pack.description !== "" && <small>{pack.description}</small>}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {isHost && (
        <>
          <SealButton
            className="rm-start"
            disabled={!canStartGame}
            onClick={onStartGame}
            pending={startGameStatus !== "idle"}
          >
            {startGameStatus === "idle" ? "Start game" : "Starting game…"}
          </SealButton>
          {hint !== null && (
            <p className="rm-need" role="status">
              {hint}
            </p>
          )}
          {startGameError !== null && (
            <p className="rm-need rm-bad" role="alert">
              {startGameError}
            </p>
          )}
        </>
      )}
    </section>
  );
}
