"use client";

import { Crown, Play } from "lucide-react";
import { useMemo } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { BotLobbyControls } from "@/features/rooms/bot-lobby-controls";
import { PlayerCard } from "@/features/rooms/player-card";
import type { RoomSnapshot } from "@/features/rooms/room-state";
import type { useBotControls } from "@/features/rooms/use-bot-controls";
import type { StartGameStatus } from "@/features/rooms/use-start-game";
import type { WordPackLoadStatus } from "@/features/rooms/use-word-packs";
import type { WordPack } from "@/features/rooms/word-pack";
import { WordPackStatus } from "@/features/rooms/word-pack-selection-panel";

type PlayersPanelProps = {
  botControls: ReturnType<typeof useBotControls>;
  canStartGame: boolean;
  currentPlayerId: string;
  isConnected: boolean;
  isCurrentPlayerHost: boolean;
  onRetryWordPacks: () => void;
  onStartGame: () => void;
  roomSnapshot: RoomSnapshot;
  socketStatusLabel: string;
  startGameError: string | null;
  startGameStatus: StartGameStatus;
  wordPack: WordPack | null;
  wordPackStatus: WordPackLoadStatus;
};

export function PlayersPanel({
  botControls,
  canStartGame,
  currentPlayerId,
  isConnected,
  isCurrentPlayerHost,
  onRetryWordPacks,
  onStartGame,
  roomSnapshot,
  socketStatusLabel,
  startGameError,
  startGameStatus,
  wordPack,
  wordPackStatus,
}: PlayersPanelProps) {
  const rankedPlayers = useMemo(
    () =>
      [...roomSnapshot.players].sort(
        (firstPlayer, secondPlayer) =>
          (secondPlayer.totalScore ?? secondPlayer.score) -
          (firstPlayer.totalScore ?? firstPlayer.score),
      ),
    [roomSnapshot.players],
  );

  const hasTotalScores = roomSnapshot.players.some(
    (player) => player.totalScore !== null,
  );

  return (
    <Card className="order-2 min-h-0 gap-0 overflow-hidden border-[#9b7449]/70 bg-[#24170f] py-0 text-[#f8ecd8] shadow-[0_18px_46px_rgba(24,14,8,0.4)] lg:order-1">
      <CardHeader className="border-b border-[#9b7449]/45 bg-[#1b100a] py-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="text-[#fff7e7]">Players</CardTitle>
            <CardDescription className="text-[#d8c7aa]">
              {roomSnapshot.phase === "active_round"
                ? hasTotalScores
                  ? "Total scores, with the points of this round."
                  : "Current players and round scores."
                : "Everyone currently in this room."}
            </CardDescription>
          </div>
          <span className="rounded-full border border-[#5d542b]/35 bg-[#2b1e12] px-2.5 py-1 text-[0.65rem] font-semibold uppercase tracking-wide text-[#e4d4bc] shadow-sm">
            {socketStatusLabel}
          </span>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 py-4">
        <div className="space-y-2">
          {rankedPlayers.map((player, index) => (
            <PlayerCard
              key={player.id}
              isCurrentPlayer={player.id === currentPlayerId}
              player={player}
              rank={index + 1}
              showRoundScore={
                roomSnapshot.phase === "active_round" ||
                roomSnapshot.phase === "round_cooldown"
              }
            />
          ))}
        </div>

        {isCurrentPlayerHost ? (
          <div className="space-y-3 rounded-2xl border border-[#9b7449]/50 bg-[#302016] p-3.5 text-[#f8ecd8] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <p className="flex items-center gap-2 text-[0.65rem] font-bold uppercase tracking-[0.2em] text-[#d3b878]">
              <Crown className="size-3.5" aria-hidden="true" />
              Host authority
            </p>
            <Button
              className="h-11 w-full gap-2 border border-[#f1d59a]/55 bg-[#c89b52] font-bold text-[#24160b] shadow-[0_8px_22px_rgba(0,0,0,0.24)] hover:bg-[#e0b66f]"
              disabled={!canStartGame}
              onClick={onStartGame}
              size="lg"
              type="button"
            >
              <Play className="size-4" aria-hidden="true" />
              {startGameStatus === "starting"
                ? "Starting game…"
                : "Start game"}
            </Button>
            <p className="text-xs leading-relaxed text-[#ded3bd]">
              {startGameStatus === "started" || roomSnapshot.phase !== "lobby"
                ? "The game has started."
                : !isConnected
                  ? "Reconnect to realtime before starting."
                  : "Start when everyone is ready."}
            </p>
            {roomSnapshot.phase === "lobby" && (
              <BotLobbyControls
                botProfiles={botControls.botProfiles}
                errorMessage={botControls.errorMessage}
                onAdd={botControls.addBot}
                onRemove={botControls.removeBot}
                onSelect={botControls.selectBotProfile}
                pendingBotProfileId={botControls.pendingBotProfileId}
                players={roomSnapshot.players}
                selectedBotProfileId={botControls.selectedBotProfileId}
                status={botControls.status}
              />
            )}
          </div>
        ) : roomSnapshot.phase !== "lobby" ? null : (
          <div className="rounded-2xl border border-dashed border-[#9b7449]/65 bg-[#352318] p-3.5 text-sm">
            <p className="font-heading font-semibold text-[#fff1d6]">Awaiting the host’s command</p>
            <p className="mt-1 text-xs leading-5 text-[#d4c0a0]">
              The host will start the game when everyone is ready.
            </p>
          </div>
        )}

        <WordPackStatus
          onRetry={onRetryWordPacks}
          status={wordPackStatus}
          wordPack={wordPack}
        />

        <StartGameNotice
          errorMessage={startGameError}
          status={startGameStatus}
        />
      </CardContent>
    </Card>
  );
}

type StartGameNoticeProps = {
  errorMessage: string | null;
  status: StartGameStatus;
};

function StartGameNotice({ errorMessage, status }: StartGameNoticeProps) {
  if (errorMessage !== null) {
    return (
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
        {errorMessage}
      </div>
    );
  }

  if (status === "started") {
    return (
      <div className="rounded-lg border border-[#bba88d]/55 bg-[#5d542b]/85 p-3 text-xs font-medium text-[#f4ead7] shadow-sm">
        Game start request accepted.
      </div>
    );
  }

  return null;
}
