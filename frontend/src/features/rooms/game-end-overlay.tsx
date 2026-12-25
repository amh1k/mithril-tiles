"use client";

import { Dialog } from "@base-ui/react/dialog";
import type { ReactNode } from "react";

import { SealLink } from "@/components/ui/seal-button";
import type { ResolvedGameFinalScore } from "@/features/rooms/final-scores";
import { FinalScoresBoard } from "@/features/rooms/final-scores-board";
import { ModalDialog } from "@/features/rooms/modal-dialog";
import type { GameOutcome, RoomPlayer } from "@/features/rooms/room-state";
import type { FinalScoresStatus } from "@/features/rooms/use-final-scores";

type GameEndOverlayProps = {
  currentPlayerId: string;
  finalScores: ResolvedGameFinalScore[];
  finalScoresStatus: FinalScoresStatus;
  onRetry: () => void;
  outcome: GameOutcome | null;
  players: RoomPlayer[];
};

/** One dialog from the end of the game on, so that focus stays inside it. */
export function GameEndOverlay({
  currentPlayerId,
  finalScores,
  finalScoresStatus,
  onRetry,
  outcome,
  players,
}: GameEndOverlayProps) {
  if (outcome === null) {
    return null;
  }

  if (outcome === "completed" && finalScoresStatus === "ready") {
    return (
      <ModalDialog className="rm-podium">
        <FinalScoresBoard
          currentPlayerId={currentPlayerId}
          finalScores={finalScores}
          onRetry={onRetry}
          players={players}
        />
      </ModalDialog>
    );
  }

  return (
    <ModalDialog>
      {outcome === "abandoned" ? (
        <EndMessage title="Game abandoned">
          The game could not go on: too few players were left, the server
          restarted, or the game could not be saved. There are no final scores.
        </EndMessage>
      ) : outcome === "failed" ? (
        <EndMessage title="Scores not saved">
          The game is over, but its final scores could not be saved.
        </EndMessage>
      ) : outcome === "completed" && finalScoresStatus === "failed" ? (
        <EndMessage
          action={
            <button className="btn" onClick={onRetry} type="button">
              Try again
            </button>
          }
         
          title="Game over"
        >
          The final scores could not be loaded.
        </EndMessage>
      ) : (
        <EndMessage isWaiting title="Game over">
          {outcome === "saving"
            ? "Saving the final scores…"
            : "Loading final scores…"}
        </EndMessage>
      )}
    </ModalDialog>
  );
}

type EndMessageProps = {
  action?: ReactNode;
  children: ReactNode;
  isWaiting?: boolean;
  title: string;
};

function EndMessage({
  action,
  children,
  isWaiting = false,
  title,
}: EndMessageProps) {
  return (
    <>
      <Dialog.Title className="display">{title}</Dialog.Title>
      {isWaiting && <div aria-hidden="true" className="rm-search" />}
      <Dialog.Description role="status">{children}</Dialog.Description>
      <div className="rm-lost-actions">
        {action}
        <SealLink href="/">Choose another room</SealLink>
      </div>
    </>
  );
}
