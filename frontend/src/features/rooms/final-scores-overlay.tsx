"use client";

import { Trophy, X } from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import type { ResolvedGameFinalScore } from "@/features/rooms/final-scores";
import type { FinalScoresStatus } from "@/features/rooms/use-final-scores";

type FinalScoresOverlayProps = {
  finalScores: ResolvedGameFinalScore[];
  status: FinalScoresStatus;
};

export function FinalScoresOverlay({
  finalScores,
  status,
}: FinalScoresOverlayProps) {
  if (status === "idle") {
    return null;
  }

  if (status === "loading") {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/85 px-4 backdrop-blur-sm animate-in fade-in duration-300">
        <div
          aria-labelledby="final-scores-loading-title"
          aria-modal="true"
          className="panel-enter w-full max-w-md rounded-3xl border bg-card p-6 text-center shadow-2xl"
          role="dialog"
        >
          <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Trophy className="size-7 animate-pulse" aria-hidden="true" />
          </div>
          <h2
            className="mt-4 text-2xl font-semibold tracking-tight"
            id="final-scores-loading-title"
          >
            Game over
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Loading final scores…
          </p>
        </div>
      </div>
    );
  }

  if (status === "failed") {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/85 px-4 backdrop-blur-sm animate-in fade-in duration-300">
        <div
          aria-labelledby="final-scores-error-title"
          aria-modal="true"
          className="panel-enter w-full max-w-md rounded-3xl border border-amber-500/30 bg-card p-6 text-center shadow-2xl"
          role="dialog"
        >
          <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-300">
            <Trophy className="size-7" aria-hidden="true" />
          </div>
          <h2
            className="mt-4 text-2xl font-semibold tracking-tight"
            id="final-scores-error-title"
          >
            Game over
          </h2>
          <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
            Final scores could not be loaded yet. They may still be saving.
          </p>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Link className={buttonVariants()} href="/play">
              Choose another room
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const sortedScores = [...finalScores].sort(
    (left, right) => left.final_rank - right.final_rank,
  );
  const winner = sortedScores.find((score) => score.is_winner);
  const podiumScores = sortedScores.slice(0, 3);
  const remainingScores = sortedScores.slice(3);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#160f09]/90 px-4 py-6 backdrop-blur-sm animate-in fade-in duration-300">
      <div
        aria-labelledby="final-scores-title"
        aria-modal="true"
        className="panel-enter relative flex max-h-[calc(100vh-3rem)] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-[#8a6538] bg-[#efe2c2] text-[#2b1b0d] shadow-2xl"
        role="dialog"
      >
        <Link
          aria-label="Leave completed room"
          className={`${buttonVariants({ variant: "secondary", size: "icon" })} absolute right-3 top-3 z-10 rounded-full`}
          href="/play"
        >
          <X className="size-4" aria-hidden="true" />
        </Link>
        <div className="relative overflow-hidden border-b border-[#9b7544] bg-[#dbc491] px-6 py-7 text-center">
          <div className="absolute inset-x-8 top-0 h-24 rounded-full bg-[#a77a35]/25 blur-3xl" />
          <div className="relative mx-auto flex size-16 items-center justify-center rounded-full bg-[#563819] text-[#fff4d6] shadow-lg">
            <Trophy className="size-8 animate-pulse" aria-hidden="true" />
          </div>
          <h2
            className="relative mt-4 text-3xl font-semibold tracking-tight"
            id="final-scores-title"
          >
            Game over
          </h2>
          <p className="relative mt-2 text-sm text-[#5b4329]">
            {winner === undefined
              ? "Final rankings are ready."
              : `${finalScoreDisplayName(winner)} takes the crown.`}
          </p>
        </div>

        <div className="min-h-0 space-y-5 overflow-y-auto p-4 sm:p-6">
          {sortedScores.length === 0 ? (
            <div className="rounded-2xl border border-dashed p-8 text-center">
              <p className="font-medium">Scores are still being prepared</p>
              <p className="mt-1 text-sm text-[#644a2d]">
                The game ended successfully, but no persisted scores were
                returned yet.
              </p>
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
      </div>
    </div>
  );
}

function ScorePodiumCard({ score }: { score: ResolvedGameFinalScore }) {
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
        {finalScoreDisplayName(score)}
      </p>
      {score.is_winner && (
        <span className="mt-1 inline-block rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
          Winner
        </span>
      )}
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
  score: ResolvedGameFinalScore;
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
          {finalScoreDisplayName(score)}
        </p>
        <p className="text-xs text-[#644a2d]">
          {score.principal?.type === "user" ? "Registered player" : "Guest"}
        </p>
      </div>
      <p className="font-bold tabular-nums">{score.final_score} pts</p>
    </div>
  );
}

function finalScoreDisplayName(score: ResolvedGameFinalScore): string {
  return (
    score.principal?.display_name ??
    `Participant ${shortParticipantId(score.participant_id)}`
  );
}

function shortParticipantId(participantId: string): string {
  return participantId.slice(0, 8);
}
