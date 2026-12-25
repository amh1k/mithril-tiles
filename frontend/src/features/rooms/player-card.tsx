"use client";

import { Icon } from "@/components/ui/icon";
import { ShieldBadge } from "@/components/ui/shield-badge";
import { FoundSeal } from "@/features/rooms/found-seal";
import type { RankedPlayer } from "@/features/rooms/room-state";

type PlayerCardProps = {
  isCurrentPlayer: boolean;
  isLobby: boolean;
  /** Given for bots that this player may send away. */
  onRemove?: () => void;
  isRemoving?: boolean;
  isRemoveDisabled?: boolean;
  /** Whether a round is running, in which players draw and find the word. */
  isRoundActive: boolean;
  player: RankedPlayer;
};

export function PlayerCard({
  isCurrentPlayer,
  isLobby,
  isRemoveDisabled = false,
  isRemoving = false,
  isRoundActive,
  onRemove,
  player,
}: PlayerCardProps) {
  const isDrawing = isRoundActive && player.isDrawer;
  const hasFound =
    isRoundActive && !player.isDrawer && player.shownRoundScore > 0;
  const state = !player.isConnected
    ? "Reconnecting"
    : isDrawing
      ? "Drawing"
      : hasFound
        ? "Found it"
        : player.isHost
          ? "Host"
          : player.principalType === "bot"
            ? "Bot"
            : isLobby && player.principalType === "guest" && !isCurrentPlayer
              ? "Guest"
              : null;

  return (
    <li
      className={[
        "rm-player",
        isDrawing ? "is-drawing" : "",
        hasFound ? "is-found" : "",
        player.isConnected ? "" : "is-away",
      ].join(" ")}
      data-flip="row"
      data-player={player.id}
    >
      <span className="rm-badge">
        <ShieldBadge
          host={player.isHost}
          name={player.displayName}
          seed={player.id}
          size={40}
        />
        <span className="rm-quill">
          <Icon name="quill" />
        </span>
        <span className="rm-mini">
          <FoundSeal />
        </span>
      </span>
      <span className="rm-name">
        <b title={player.displayName}>{player.displayName}</b>
        <small>
          {isCurrentPlayer
            ? ["You", state?.toLowerCase()].filter(Boolean).join(", ")
            : state}
        </small>
      </span>
      {!isLobby && (
        <span className="rm-score">
          <b>
            {player.shownScore}
            <span className="sr-only"> points</span>
          </b>
          {player.totalScore !== null && player.shownRoundScore > 0 && (
            <small>
              +{player.shownRoundScore}
              <span className="sr-only"> this round</span>
            </small>
          )}
        </span>
      )}
      {onRemove !== undefined && (
        <button
          aria-busy={isRemoving || undefined}
          aria-label={`Remove ${player.displayName}`}
          className="rm-remove"
          disabled={isRemoveDisabled}
          onClick={onRemove}
          type="button"
        >
          <Icon name="close" />
        </button>
      )}
    </li>
  );
}
