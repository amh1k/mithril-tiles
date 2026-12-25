"use client";

import { Dialog } from "@base-ui/react/dialog";
import { CircleAlert, DoorOpen, Trophy, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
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
      <ModalDialog
        backdropClassName="bg-[#160f09]/90"
        className="relative flex max-h-[calc(100vh-3rem)] max-w-3xl flex-col overflow-hidden border-[#8a6538] bg-[#efe2c2] p-0 text-left text-[#2b1b0d]"
      >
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
        <EndMessage icon={DoorOpen} title="Game abandoned">
          The game could not go on: too few players were left, the server
          restarted, or the game could not be saved. There are no final scores.
        </EndMessage>
      ) : outcome === "failed" ? (
        <EndMessage icon={CircleAlert} title="Scores not saved">
          The game is over, but its final scores could not be saved.
        </EndMessage>
      ) : outcome === "completed" && finalScoresStatus === "failed" ? (
        <EndMessage
          action={
            <Button onClick={onRetry} type="button" variant="outline">
              Try again
            </Button>
          }
          icon={Trophy}
          title="Game over"
        >
          The final scores could not be loaded.
        </EndMessage>
      ) : (
        <EndMessage icon={Trophy} isWaiting title="Game over">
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
  icon: LucideIcon;
  isWaiting?: boolean;
  title: string;
};

function EndMessage({
  action,
  children,
  icon: Icon,
  isWaiting = false,
  title,
}: EndMessageProps) {
  return (
    <>
      <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Icon
          className={isWaiting ? "size-7 animate-pulse" : "size-7"}
          aria-hidden="true"
        />
      </div>
      <Dialog.Title className="mt-4 text-2xl font-semibold tracking-tight">
        {title}
      </Dialog.Title>
      <Dialog.Description
        className="mt-2 text-sm text-muted-foreground"
        role="status"
      >
        {children}
      </Dialog.Description>
      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
        {action}
        <Link
          className={buttonVariants({
            variant: isWaiting ? "outline" : "default",
          })}
          href="/play"
        >
          Choose another room
        </Link>
      </div>
    </>
  );
}
