"use client";


import { Button } from "@/components/ui/button";
import type { BotProfile } from "@/features/rooms/bot-profiles";
import type { RoomPlayer } from "@/features/rooms/room-state";

type BotLobbyControlsProps = {
  botProfiles: BotProfile[];
  errorMessage: string | null;
  onAdd: (botProfileId: string) => void;
  onRemove: (botProfileId: string) => void;
  onSelect: (botProfileId: string) => void;
  pendingBotProfileId: string | null;
  players: RoomPlayer[];
  selectedBotProfileId: string;
  status: "idle" | "loading" | "ready" | "failed";
};

export function BotLobbyControls({
  botProfiles,
  errorMessage,
  onAdd,
  onRemove,
  onSelect,
  pendingBotProfileId,
  players,
  selectedBotProfileId,
  status,
}: BotLobbyControlsProps) {
  const roomBotIDs = new Set(
    players.filter((player) => player.principalType === "bot").map((player) => player.id),
  );
  const availableProfiles = botProfiles.filter((profile) => !roomBotIDs.has(profile.id));
  const roomBots = players.filter((player) => player.principalType === "bot");
  const isPending = pendingBotProfileId !== null;
  const selectedAvailableProfileId = availableProfiles.some(
    (profile) => profile.id === selectedBotProfileId,
  )
    ? selectedBotProfileId
    : (availableProfiles[0]?.id ?? "");

  return (
    <div className="space-y-2.5 border-t border-[#bba88d]/15 pt-3">
      <p className="text-[0.65rem] font-bold uppercase tracking-[0.18em] text-[#a98d63]">Bot retainers</p>
      <div className="flex gap-2">
        <select
          aria-label="Bot profile"
          className="h-9 min-w-0 flex-1 rounded-lg border border-[#c89b52]/60 bg-[#3a281b] px-2 text-sm font-medium text-[#f6e8d0] outline-none focus:border-[#e0b66f] focus:ring-2 focus:ring-[#c89b52]/30"
          disabled={status !== "ready" || isPending || availableProfiles.length === 0}
          onChange={(event) => onSelect(event.target.value)}
          value={selectedAvailableProfileId}
        >
          {availableProfiles.length === 0 ? (
            <option value="">No bots available</option>
          ) : (
            availableProfiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name} ({profile.difficulty})
              </option>
            ))
          )}
        </select>
        <Button
          className="border border-[#f1d59a]/55 bg-[#c89b52] font-semibold text-[#21160e] hover:bg-[#e0b66f]"
          disabled={isPending || selectedAvailableProfileId === "" || status !== "ready"}
          onClick={() => onAdd(selectedAvailableProfileId)}
          size="sm"
          type="button"
        >
          {pendingBotProfileId === selectedAvailableProfileId ? "Adding..." : "Add bot"}
        </Button>
      </div>
      {status === "loading" && <p className="text-xs text-[#cdbb9f]/65">Consulting the bot roster...</p>}
      {errorMessage !== null && <p className="text-xs text-[#f0c39b]">{errorMessage}</p>}
      {roomBots.map((bot) => (
        <div key={bot.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#bba88d]/15 bg-[#bba88d]/5 px-2.5 py-2 text-sm">
          <span className="truncate text-[#e4d4bc]">{bot.displayName}</span>
          <Button
            className="border border-[#c46f64]/55 bg-[#4a1f1b] text-[#ffd9d4] hover:bg-[#642b25]"
            disabled={isPending}
            onClick={() => onRemove(bot.id)}
            size="xs"
            type="button"
          >
            {pendingBotProfileId === bot.id ? "Removing..." : "Remove"}
          </Button>
        </div>
      ))}
    </div>
  );
}
