"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useState } from "react";

import { SealLink } from "@/components/ui/seal-button";
import { ShieldBadge } from "@/components/ui/shield-badge";
import type { ResolvedGameFinalScore } from "@/features/rooms/final-scores";
import { prefersReducedMotion } from "@/features/rooms/motion";
import type { RoomPlayer } from "@/features/rooms/room-state";

const PLAYER_TYPE_LABELS = {
  bot: "Bot",
  guest: "Guest",
  user: "Registered player",
};
const PLACES = ["Winner", "Second", "Third"];
/** When the banners come down, the best one last. As in room.css. */
const COUNT_DELAYS_MS = [1_570, 1_140, 770];
const COUNT_MS = 700;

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
  const winners = sortedScores.filter((score) => score.is_winner);
  const podiumScores = sortedScores.slice(0, 3);
  const remainingScores = sortedScores.slice(3);

  if (sortedScores.length === 0) {
    return (
      <div className="rm-ending">
        <Dialog.Title className="display">Game over</Dialog.Title>
        <p>
          <b>No final scores</b>
        </p>
        <p>No final scores were saved for this game.</p>
        <div className="rm-lost-actions">
          <button className="btn" onClick={onRetry} type="button">
            Try again
          </button>
          <SealLink href="/">Choose another room</SealLink>
        </div>
      </div>
    );
  }

  return (
    <>
      <ol className="rm-banners" data-shared={winners.length > 1 || undefined}>
        {podiumScores.map((score) => (
          <Banner
            key={score.id}
            isShared={winners.length > 1}
            score={score}
          />
        ))}
      </ol>
      <div className="rm-after panel">
        <div>
          <Dialog.Title className="sr-only">Game over</Dialog.Title>
          <h2 className="display">{winnersHeading(winners)}</h2>
        </div>
        {remainingScores.length > 0 && (
          <ul aria-label="Other players">
            {remainingScores.map((score) => (
              <li key={score.id}>
                <span className="rm-place">#{score.final_rank}</span>
                <ShieldBadge
                  name={score.name}
                  seed={score.principal?.id}
                  size={30}
                  winner={score.is_winner}
                />
                <span className="rm-rest">
                  <span>{score.name}</span>
                  <small>
                    {score.is_winner && <span>Winner</span>}
                    {score.isCurrentPlayer && <span>You</span>}
                    <span>
                      {score.principal === null
                        ? "Player"
                        : PLAYER_TYPE_LABELS[score.principal.type]}
                    </span>
                  </small>
                </span>
                <b>{score.final_score}</b>
              </li>
            ))}
          </ul>
        )}
        <SealLink className="rm-again" href="/">
          Choose another room
        </SealLink>
      </div>
    </>
  );
}

function Banner({
  isShared,
  score,
}: {
  isShared: boolean;
  score: NamedScore;
}) {
  // Three banners at most, but ranks may skip numbers after a tie.
  const rank = Math.min(3, score.final_rank);

  return (
    <li className="rm-banner" data-rank={score.is_winner ? 1 : Math.max(2, rank)}>
      <div aria-hidden="true" className="rm-cloth" />
      <div className="rm-on">
        <ShieldBadge
          name={score.name}
          seed={score.principal?.id}
          size={score.is_winner ? 132 : 92}
          winner={score.is_winner}
        />
        <p className="display" title={score.name}>
          {score.name}
        </p>
        {score.isCurrentPlayer && <p className="rm-you">You</p>}
        <p className="rm-pts">
          <CountUp
            delayMs={COUNT_DELAYS_MS[rank - 1]}
            value={score.final_score}
          />{" "}
          {score.final_score === 1 ? "point" : "points"}
        </p>
        <p className="rm-place">
          <span className="rm-rank">#{score.final_rank}</span>{" "}
          <span>
            {score.is_winner
              ? isShared
                ? "Shared win"
                : PLACES[0]
              : PLACES[Math.max(2, rank) - 1]}
          </span>
        </p>
      </div>
    </li>
  );
}

/** Counts for the eyes only. Everything else reads the final number at once. */
function CountUp({ delayMs, value }: { delayMs: number; value: number }) {
  const [shown, setShown] = useState<number | null>(null);

  useEffect(() => {
    if (prefersReducedMotion() || value <= 0) {
      return;
    }

    let frame = 0;
    const startsAt = performance.now() + delayMs;
    function count(now: number) {
      const progress = Math.min(1, Math.max(0, (now - startsAt) / COUNT_MS));
      setShown(progress === 1 ? null : Math.floor(progress * value));
      if (progress < 1) {
        frame = requestAnimationFrame(count);
      }
    }

    frame = requestAnimationFrame(count);
    return () => {
      cancelAnimationFrame(frame);
      setShown(null);
    };
  }, [delayMs, value]);

  return (
    <b>
      <span className={shown === null ? undefined : "sr-only"}>{value}</span>
      {shown !== null && <span aria-hidden="true">{shown}</span>}
    </b>
  );
}

function winnersHeading(winners: NamedScore[]): string {
  if (winners.length === 1 && winners[0].isCurrentPlayer) {
    return "You win";
  }

  const names = winners.map((score) => score.name);
  switch (names.length) {
    case 0:
      return "Final rankings are ready";
    case 1:
      return `${names[0]} wins`;
    case 2:
      return `${names[0]} and ${names[1]} share the win`;
    case 3:
      return `${names[0]}, ${names[1]} and ${names[2]} share the win`;
    default:
      return `${names[0]}, ${names[1]} and ${names.length - 2} others share the win`;
  }
}

function savedName(score: ResolvedGameFinalScore): string {
  return (
    score.principal?.display_name ??
    `Participant ${score.participant_id.slice(0, 8)}`
  );
}
