"use client";

import { Icon } from "@/components/ui/icon";
import { BotLobbyControls } from "@/features/rooms/bot-lobby-controls";
import { PlayerCard } from "@/features/rooms/player-card";
import type { RoomCode } from "@/features/rooms/room-code";
import {
  rankPlayers,
  type PointsInFlight,
  type RoomSnapshot,
} from "@/features/rooms/room-state";
import type { useBotControls } from "@/features/rooms/use-bot-controls";
import { useCopy } from "@/features/rooms/use-copy";

type PlayersPanelProps = {
  botControls: ReturnType<typeof useBotControls>;
  currentPlayerId: string;
  isCurrentPlayerHost: boolean;
  pointsInFlight?: PointsInFlight;
  roomCode: RoomCode;
  roomSnapshot: RoomSnapshot;
};

/** The pennon at the left: the invitation while waiting, then the scores. */
export function PlayersPanel({
  botControls,
  currentPlayerId,
  isCurrentPlayerHost,
  pointsInFlight,
  roomCode,
  roomSnapshot,
}: PlayersPanelProps) {
  const { phase, players } = roomSnapshot;
  const isLobby = phase === "lobby";
  const canManageBots = isLobby && isCurrentPlayerHost;

  return (
    <aside aria-label="Players" className="rm-side">
      <div aria-hidden="true" className="rm-pennon" data-flip="scale" />
      {isLobby && <Invitation roomCode={roomCode} />}
      <ul className="rm-players">
        {rankPlayers(players, pointsInFlight).map((player) => (
          <PlayerCard
            key={player.id}
            isCurrentPlayer={player.id === currentPlayerId}
            isLobby={isLobby}
            isRemoveDisabled={botControls.pendingBotProfileId !== null}
            isRemoving={botControls.pendingBotProfileId === player.id}
            isRoundActive={phase === "active_round"}
            onRemove={
              canManageBots && player.principalType === "bot"
                ? () => botControls.removeBot(player.id)
                : undefined
            }
            player={player}
          />
        ))}
      </ul>
      {canManageBots && (
        <BotLobbyControls
          botProfiles={botControls.botProfiles}
          errorMessage={botControls.errorMessage}
          onAdd={botControls.addBot}
          pendingBotProfileId={botControls.pendingBotProfileId}
          players={players}
          status={botControls.status}
        />
      )}
    </aside>
  );
}

function Invitation({ roomCode }: { roomCode: RoomCode }) {
  const code = useCopy(() => roomCode);
  const link = useCopy(
    () => `${window.location.origin}/room/${encodeURIComponent(roomCode)}`,
  );

  return (
    <div className="rm-invite">
      <p>Friends join with this code</p>
      <button className="rm-bigcode" onClick={code.copy} type="button">
        <span>{roomCode}</span>
        <small>{code.label("Copy code")}</small>
      </button>
      <button
        className="btn btn--quiet rm-link"
        onClick={link.copy}
        type="button"
      >
        <Icon name="copy" />
        <span>{link.label("Copy invite link")}</span>
      </button>
    </div>
  );
}
