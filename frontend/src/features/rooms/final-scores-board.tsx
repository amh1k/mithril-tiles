"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Trophy, X } from "lucide-react";
import Link from "next/link";

import { Button, buttonVariants } from "@/components/ui/button";
import type { ResolvedGameFinalScore } from "@/features/rooms/final-scores";
import type { RoomPlayer } from "@/features/rooms/room-state";
import { cn } from "@/lib/utils";

const PLAYER_TYPE_LABELS = {
  bot: "Bot",
  guest: "Guest",
  user: "Registered player",
};

type FinalScoresBoardProps = {
  currentPlayerId: string;
  finalScores: ResolvedGameFinalScore[];
  onRetry: () => void;
  /** The players of the last snapshot, whose names are unique in the room. */
  players: RoomPlayer[];
};

type NamedScore = ResolvedGameFinalScore & {
  isCurrentPlayer: boolean;
  name: string;
};

/** The content of the dialog that ends a completed game. */
export function FinalScoresBoard({
  currentPlayerId,
  finalScores,
  onRetry,
  players,
}: FinalScoresBoardProps) {
  const sortedScores = finalScores
    .map(
      (score): NamedScore => ({
        ...score,
        isCurrentPlayer: score.principal?.id === currentPlayerId,
        name:
          players.find((player) => player.id === score.principal?.id)
            ?.displayName ?? savedName(score),
      }),
    )
    .sort(
      (left, right) =>
        left.final_rank - right.final_rank ||
        left.name.localeCompare(right.name) ||
        left.participant_id.localeCompare(right.participant_id),
    );
  const winnerNames = sortedScores
    .filter((score) => score.is_winner)
    .map((score) => score.name);
  const podiumScores = sortedScores.slice(0, 3);
  const remainingScores = sortedScores.slice(3);

  return (
    <>
      <Link
        aria-label="Leave completed room"
        className={cn(
          buttonVariants({ size: "icon", variant: "secondary" }),
          "absolute right-3 top-3 z-10 rounded-full bg-[#563819] text-[#fff4d6] hover:bg-[#6d4a24]",
        )}
        href="/play"
      >
        <X className="size-4" aria-hidden="true" />
      </Link>
      <div className="relative overflow-hidden border-b border-[#9b7544] bg-[#dbc491] px-6 py-7 text-center">
        <div className="absolute inset-x-8 top-0 h-24 rounded-full bg-[#a77a35]/25 blur-3xl" />
        <div className="relative mx-auto flex size-16 items-center justify-center rounded-full bg-[#563819] text-[#fff4d6] shadow-lg">
          <Trophy className="size-8 animate-pulse" aria-hidden="true" />
        </div>
        <Dialog.Title className="relative mt-4 text-3xl font-semibold tracking-tight">
          Game over
        </Dialog.Title>
        <p className="relative mt-2 text-sm text-[#5b4329]">
          {sortedScores.length === 0
            ? "This game has ended."
            : winnersHeading(winnerNames)}
        </p>
      </div>

      <div className="min-h-0 space-y-5 overflow-y-auto p-4 sm:p-6">
        {sortedScores.length === 0 ? (
          <div className="rounded-2xl border border-dashed p-8 text-center">
            <p className="font-medium">No final scores</p>
            <p className="mt-1 text-sm text-[#644a2d]">
              No final scores were saved for this game.
            </p>
            <Button
              className="mt-4"
              onClick={onRetry}
              type="button"
              variant="outline"
            >
              Try again
            </Button>
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              {podiumScores.map((score) => (
                <ScorePodiumCard key={score.id} score={score} />
              ))}
            </div>
            {remainingScores.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#644a2d]">
                  Final standings
                </p>
                {remainingScores.map((score, index) => (
                  <ScoreRow key={score.id} score={score} index={index} />
                ))}
              </div>
            )}
          </>
        )}
        <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
          <Link className={buttonVariants()} href="/play">
            Choose another room
          </Link>
        </div>
      </div>
    </>
  );
}

function ScorePodiumCard({ score }: { score: NamedScore }) {
  const revealDelay = Math.max(0, 3 - score.final_rank) * 160 + 120;

  return (
    <div
      className={`panel-enter rounded-2xl border p-4 text-center ${
        score.is_winner
          ? "border-[#9a6a22] bg-[#e0c482]"
          : "border-[#a98758] bg-[#f7edda]"
      }`}
      style={{ animationDelay: `${revealDelay}ms` }}
    >
      <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-[#5a3a1c] text-base font-bold text-[#fff2d0]">
        #{score.final_rank}
      </div>
      <p className="mt-3 truncate font-semibold text-[#241609]">
        {score.name}
      </p>
      <ScoreMarks score={score} />
      <p className="mt-3 text-2xl font-bold tabular-nums text-[#241609]">
        {score.final_score}
      </p>
      <p className="text-xs text-[#644a2d]">points</p>
    </div>
  );
}

function ScoreRow({
  index,
  score,
}: {
  index: number;
  score: NamedScore;
}) {
  return (
    <div
      className="panel-enter flex items-center gap-3 rounded-xl border border-[#a98758] bg-[#f7edda] p-3 text-[#241609]"
      style={{ animationDelay: `${560 + index * 70}ms` }}
    >
      <span className="w-8 text-center text-sm font-bold text-[#644a2d]">
        #{score.final_rank}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-[#241609]">
          {score.name}
        </p>
        <p className="text-xs text-[#644a2d]">
          {score.principal === null
            ? "Player"
            : PLAYER_TYPE_LABELS[score.principal.type]}
        </p>
      </div>
      <ScoreMarks score={score} />
      <p className="font-bold tabular-nums">{score.final_score} pts</p>
    </div>
  );
}

/** The page is always in dark mode, but this dialog is light: fixed colors. */
function ScoreMarks({ score }: { score: NamedScore }) {
  if (!score.is_winner && !score.isCurrentPlayer) {
    return null;
  }

  return (
    <div className="mt-1 flex shrink-0 flex-wrap justify-center gap-1 text-xs font-semibold">
      {score.is_winner && (
        <span className="rounded-full bg-[#563819] px-2 py-0.5 text-[#fff4d6]">
          Winner
        </span>
      )}
      {score.isCurrentPlayer && (
        <span className="rounded-full bg-[#fff4d6] px-2 py-0.5 text-[#563819]">
          You
        </span>
      )}
    </div>
  );
}

function winnersHeading(names: string[]): string {
  switch (names.length) {
    case 0:
      return "Final rankings are ready.";
    case 1:
      return `${names[0]} takes the crown.`;
    case 2:
      return `${names[0]} and ${names[1]} share the crown.`;
    case 3:
      return `${names[0]}, ${names[1]} and ${names[2]} share the crown.`;
    default:
      return `${names[0]}, ${names[1]} and ${names.length - 2} others share the crown.`;
  }
}

function savedName(score: ResolvedGameFinalScore): string {
  return (
    score.principal?.display_name ??
    `Participant ${score.participant_id.slice(0, 8)}`
  );
}
