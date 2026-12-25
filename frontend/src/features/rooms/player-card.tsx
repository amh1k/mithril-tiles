"use client";

import {
  Bot,
  Crown,
  Palette,
  ShieldCheck,
  WifiOff,
  User,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties } from "react";

import type { RoomPlayer } from "@/features/rooms/room-state";

type PlayerCardProps = {
  isCurrentPlayer: boolean;
  player: RoomPlayer;
  rank: number;
  showRoundScore: boolean;
};

export function PlayerCard({
  isCurrentPlayer,
  player,
  rank,
  showRoundScore,
}: PlayerCardProps) {
  const mainScore = player.totalScore ?? player.score;

  return (
    <div
      className="player-card-enter rounded-xl border border-[#8f6a43]/55 bg-[#352318] p-3 text-[#f6e8d0] transition-[border-color,background-color,box-shadow] duration-200 hover:border-[#c19a62] hover:bg-[#3d291c] hover:shadow-sm dark:bg-[#352318] dark:text-[#f6e8d0] data-[connected=false]:opacity-60"
      data-connected={player.isConnected}
      style={{ "--player-index": rank - 1 } as CSSProperties}
    >
      <div className="flex items-center gap-3">
        <div className="relative">
          <div className="flex size-10 items-center justify-center rounded-full border border-[#946440]/45 bg-[#2b1e12] font-heading text-xs font-semibold text-[#e4d4bc]">
            {player.displayName.slice(0, 2).toUpperCase()}
          </div>
          <span className="absolute -bottom-1 -right-1 flex size-4 items-center justify-center rounded-full border border-[#946440] bg-[#bba88d] text-[0.6rem] font-bold text-[#2b1e12]">
            {rank}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-sm font-semibold text-[#fff1d6]">{player.displayName}</p>
            <span
              key={mainScore}
              className="score-pop inline-block shrink-0 text-xs font-bold text-[#d7bd89]"
            >
              {mainScore} pts
            </span>
          </div>
          {showRoundScore && player.totalScore !== null && (
            <p className="text-right text-[0.65rem] text-[#cdbb9f]">
              +{player.score} this round
            </p>
          )}
          <div className="mt-1 flex flex-wrap gap-1.5">
            {isCurrentPlayer && <PlayerBadge icon={User} label="You" />}
            {!player.isConnected && (
              <PlayerBadge icon={WifiOff} label="Reconnecting" />
            )}
            {player.isHost && <PlayerBadge icon={Crown} label="Host" />}
            {player.isDrawer && <PlayerBadge icon={Palette} label="Drawer" />}
            <PlayerBadge
              icon={player.principalType === "bot" ? Bot : ShieldCheck}
              label={player.principalType === "bot" ? "Bot" : player.principalType}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

type PlayerBadgeProps = {
  icon: LucideIcon;
  label: string;
};

function PlayerBadge({ icon: Icon, label }: PlayerBadgeProps) {
  return (
    <span className="status-enter inline-flex items-center gap-1 rounded-full border border-[#a98252]/45 bg-[#24170f] px-2 py-0.5 text-[0.65rem] font-semibold capitalize text-[#e0cda9]">
      <Icon className="size-3" aria-hidden="true" />
      {label}
    </span>
  );
}
