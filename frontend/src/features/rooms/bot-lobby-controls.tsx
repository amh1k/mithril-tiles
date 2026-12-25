"use client";

import { useState } from "react";

import { Icon } from "@/components/ui/icon";
import type { BotProfile } from "@/features/rooms/bot-profiles";
import type { RoomPlayer } from "@/features/rooms/room-state";

/** The server gives a room this many seats. */
const MAX_PLAYERS = 5;

type BotLobbyControlsProps = {
  botProfiles: BotProfile[];
  errorMessage: string | null;
  onAdd: (botProfileId: string) => void;
  pendingBotProfileId: string | null;
  players: RoomPlayer[];
  status: "idle" | "loading" | "ready" | "failed";
};

export function BotLobbyControls({
  botProfiles,
  errorMessage,
  onAdd,
  pendingBotProfileId,
  players,
  status,
}: BotLobbyControlsProps) {
  const [isOpen, setIsOpen] = useState(false);
  const freeSeats = MAX_PLAYERS - players.length;
  const seatedIds = new Set(players.map((player) => player.id));
  const available = botProfiles.filter(
    (profile) => !seatedIds.has(profile.id),
  );

  return (
    <div className="rm-bots">
      <p>{seatsLabel(freeSeats)}</p>
      {freeSeats > 0 && (
        <button
          aria-expanded={isOpen}
          className="btn btn--quiet rm-addbot"
          onClick={() => setIsOpen(!isOpen)}
          type="button"
        >
          <Icon name="bot" />
          {isOpen ? "Close bot list" : "Add a bot"}
        </button>
      )}
      {freeSeats > 0 && isOpen && available.length > 0 && (
        <ul aria-label="Bots" className="rm-botlist">
          {available.map((profile) => (
            <li key={profile.id}>
              <button
                aria-label={`Add ${profile.name}, ${profile.difficulty}`}
                disabled={pendingBotProfileId !== null}
                onClick={() => onAdd(profile.id)}
                type="button"
              >
                <b>{profile.name}</b>
                <small>
                  {pendingBotProfileId === profile.id
                    ? "Adding…"
                    : profile.difficulty}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {isOpen && status === "loading" && <p>Looking for bots…</p>}
      {isOpen && status === "ready" && available.length === 0 && (
        <p>No bots are available.</p>
      )}
      {errorMessage !== null && (
        <p className="rm-bad" role="alert">
          {errorMessage}
        </p>
      )}
    </div>
  );
}

function seatsLabel(freeSeats: number): string {
  if (freeSeats <= 0) {
    return "All seats are taken.";
  }
  return freeSeats === 1 ? "One seat is free." : `${freeSeats} seats are free.`;
}
