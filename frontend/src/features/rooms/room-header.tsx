"use client";

import {
  Check,
  Clock,
  Copy,
  MessageSquareText,
  Palette,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { RoomCode } from "@/features/rooms/room-code";
import type { RoomSnapshot } from "@/features/rooms/room-state";

type RoomHeaderProps = {
  displayName: string;
  isCurrentPlayerHost: boolean;
  roomCode: RoomCode;
  roomSnapshot: RoomSnapshot;
  socketStatusLabel: string;
};

export function RoomHeader({
  displayName,
  isCurrentPlayerHost,
  roomCode,
  roomSnapshot,
  socketStatusLabel,
}: RoomHeaderProps) {
  const [roomCodeCopied, setRoomCodeCopied] = useState(false);

  async function handleCopyRoomCode() {
    try {
      await navigator.clipboard.writeText(roomCode);
      setRoomCodeCopied(true);
    } catch {
      setRoomCodeCopied(false);
    }
  }

  return (
    <section className="grid gap-6 overflow-hidden rounded-[1.75rem] border border-[#946440]/65 bg-[#21160e] p-5 text-[#f4ead7] shadow-[0_22px_60px_rgba(43,30,18,0.3)] sm:p-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[0.65rem] font-bold uppercase tracking-[0.24em] text-[#a98d63]">
            Room charter
          </span>
          <span className="rounded-full border border-[#bba88d]/20 bg-[#bba88d]/5 px-3 py-1 font-mono text-sm font-semibold tracking-[0.2em] text-[#e4d4bc]">
            {roomCode}
          </span>
          <Button
            className="h-8 gap-1.5 rounded-full border-[#946440]/60 bg-transparent px-3 text-xs text-[#cdbb9f] hover:bg-[#946440] hover:text-[#2b1e12]"
            onClick={handleCopyRoomCode}
            size="sm"
            type="button"
            variant="outline"
          >
            {roomCodeCopied ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            {roomCodeCopied ? "Copied" : "Copy code"}
          </Button>
        </div>
        <h1 className="mt-5 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
          {roomSnapshot.phase === "lobby"
            ? "Game lobby"
            : roomSnapshot.phase === "ended"
              ? "Game over"
              : "Game in progress"}
        </h1>
        <p className="mt-2 text-sm leading-6 text-[#cdbb9f]/75">
          Playing as{" "}
          <span className="font-semibold text-[#f4ead7]">
            {displayName}
          </span>
          {roomSnapshot.phase !== "lobby"
            ? "."
            : isCurrentPlayerHost
              ? ". You control the game setup."
              : ". Waiting for the host to start the game."}
        </p>
      </div>

      <div className="grid min-w-0 grid-cols-2 gap-2.5 text-sm sm:grid-cols-4 lg:min-w-[30rem]">
        <StatusTile
          icon={Users}
          label="Players"
          value={`${roomSnapshot.players.filter((player) => player.isConnected).length} online`}
        />
        <StatusTile
          icon={Clock}
          label="Round"
          value={roomSnapshot.roundLabel}
        />
        <StatusTile
          icon={Palette}
          label={roomSnapshot.drawerName === null ? "Mode" : "Drawer"}
          value={roomSnapshot.drawerName ?? roomSnapshot.modeLabel}
        />
        <StatusTile
          icon={MessageSquareText}
          label="Socket"
          value={socketStatusLabel}
        />
      </div>
    </section>
  );
}

type StatusTileProps = {
  icon: LucideIcon;
  label: string;
  value: string;
};

function StatusTile({ icon: Icon, label, value }: StatusTileProps) {
  return (
    <div className="min-w-0 rounded-xl border border-[#bba88d]/15 bg-[#bba88d]/5 p-3 shadow-[inset_0_1px_0_rgba(244,234,215,0.04)]">
      <div className="flex items-center gap-2 text-[#a98d63]">
        <Icon className="size-3.5" aria-hidden="true" />
        <span className="text-[0.62rem] font-bold uppercase tracking-[0.16em]">
          {label}
        </span>
      </div>
      <p className="mt-2 truncate font-semibold text-[#f4ead7]" title={value}>
        {value}
      </p>
    </div>
  );
}
