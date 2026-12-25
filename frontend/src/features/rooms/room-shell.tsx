"use client";

import {
  Check,
  Clock,
  Copy,
  Crown,
  MessageSquareText,
  Palette,
  Play,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { Principal } from "@/features/auth/schemas";
import { useRoomSocket } from "@/features/realtime/use-room-socket";
import { BotLobbyControls } from "@/features/rooms/bot-lobby-controls";
import { CanvasPanel } from "@/features/rooms/canvas-panel";
import { ChatPanel } from "@/features/rooms/chat-panel";
import {
  ConnectionNotice,
  RoomSynchronizingPanel,
  formatSocketStatus,
} from "@/features/rooms/connection-notice";
import { FinalScoresOverlay } from "@/features/rooms/final-scores-overlay";
import { PlayerCard } from "@/features/rooms/player-card";
import type { RoomCode } from "@/features/rooms/room-code";
import {
  createPlaceholderRoomSnapshot,
  realtimeSnapshotToRoomSnapshot,
} from "@/features/rooms/room-state";
import { RoundTimer, useRoundTimer } from "@/features/rooms/round-timer";
import {
  RoundTransitionOverlay,
  useRoundTransition,
} from "@/features/rooms/round-transition";
import { useBotControls } from "@/features/rooms/use-bot-controls";
import { useFinalScores } from "@/features/rooms/use-final-scores";
import { useStartGame } from "@/features/rooms/use-start-game";
import { useWordPacks } from "@/features/rooms/use-word-packs";
import {
  WordPackSelectionPanel,
  WordPackStatus,
} from "@/features/rooms/word-pack-selection-panel";
import { useRoomStore } from "@/stores/room-store";

type RoomShellProps = {
  principal: Principal;
  roomCode: RoomCode;
};

export function RoomShell({ principal, roomCode }: RoomShellProps) {
  const socket = useRoomSocket({ roomCode });
  const [roomCodeCopied, setRoomCodeCopied] = useState(false);
  const [showConnectionSuccess, setShowConnectionSuccess] = useState(false);
  const hasConnectedRef = useRef(false);
  const placeholderRoomSnapshot = useMemo(
    () => createPlaceholderRoomSnapshot(principal),
    [principal],
  );
  const storedRoomSnapshot = useRoomStore((state) => state.snapshot);
  const roomSnapshot = storedRoomSnapshot ?? placeholderRoomSnapshot;
  const setRoomSnapshot = useRoomStore((state) => state.setSnapshot);
  const socketStatusLabel = formatSocketStatus(socket.status);
  const roundTimer = useRoundTimer(roomSnapshot);
  const roundTransition = useRoundTransition(roomSnapshot);
  const canvasResetKey =
    roomSnapshot.phase === "active_round"
      ? `${roomSnapshot.gameId ?? "game"}:${roomSnapshot.roundStartedAt ?? roomSnapshot.roundLabel}`
      : "lobby";
  const rankedPlayers = useMemo(
    () =>
      [...roomSnapshot.players].sort(
        (firstPlayer, secondPlayer) => secondPlayer.score - firstPlayer.score,
      ),
    [roomSnapshot.players],
  );
  const isCurrentPlayerHost = roomSnapshot.players.some(
    (player) => player.id === principal.id && player.isHost,
  );

  useEffect(() => {
    if (storedRoomSnapshot === null) {
      setRoomSnapshot(placeholderRoomSnapshot);
    }
  }, [placeholderRoomSnapshot, setRoomSnapshot, storedRoomSnapshot]);

  useEffect(() => {
    if (socket.roomSnapshot === null) {
      return;
    }

    setRoomSnapshot(
      realtimeSnapshotToRoomSnapshot(socket.roomSnapshot, principal.id),
    );
  }, [principal.id, setRoomSnapshot, socket.roomSnapshot]);

  const botControls = useBotControls({
    enabled: isCurrentPlayerHost && roomSnapshot.phase === "lobby",
    roomCode,
  });

  useEffect(() => {
    if (socket.status !== "connected") {
      hasConnectedRef.current = false;
      const clearNotice = window.setTimeout(() => {
        setShowConnectionSuccess(false);
      }, 0);

      return () => window.clearTimeout(clearNotice);
    }

    if (hasConnectedRef.current) {
      return;
    }

    hasConnectedRef.current = true;
    const showNotice = window.setTimeout(() => {
      setShowConnectionSuccess(true);
    }, 0);
    const hideNotice = window.setTimeout(() => {
      setShowConnectionSuccess(false);
    }, 3_000);

    return () => {
      window.clearTimeout(showNotice);
      window.clearTimeout(hideNotice);
    };
  }, [socket.status]);

  const { finalScores, status: finalScoresStatus } = useFinalScores(
    roomSnapshot.gameId ?? null,
    socket.gameEndedAt,
  );
  const {
    confirmWordPack,
    selectWordPack,
    selectedWordPackId,
    status: wordPackStatus,
    wordPack,
    wordPacks,
  } = useWordPacks(socket.roomSnapshot?.game?.word_pack_id);
  const {
    errorMessage: startGameError,
    startGame,
    status: startGameStatus,
  } = useStartGame(roomCode, wordPack);

  async function handleCopyRoomCode() {
    try {
      await navigator.clipboard.writeText(roomCode);
      setRoomCodeCopied(true);
    } catch {
      setRoomCodeCopied(false);
    }
  }

  const canStartGame =
    (socket.roomSnapshot === null || roomSnapshot.canStartGame) &&
    wordPackStatus === "ready" &&
    wordPack !== null &&
    startGameStatus === "idle" &&
    socket.status === "connected";
  const isCurrentPlayerDrawer =
    roomSnapshot.drawerName === principal.display_name;
  const guesserWord =
    roomSnapshot.phase === "active_round" &&
    socket.guesserWord != null &&
    socket.guesserWord.round_number === socket.roomSnapshot?.game?.round_number
      ? socket.guesserWord.word
      : null;
  const shouldSendDrawStrokes =
    isCurrentPlayerDrawer &&
    roomSnapshot.phase === "active_round" &&
    socket.status === "connected";

  if (socket.hasReceivedSnapshot === false) {
    return (
      <RoomSynchronizingPanel
        errorMessage={socket.errorMessage}
        onReconnect={socket.canReconnect ? socket.reconnect : undefined}
        socketStatus={socket.status}
      />
    );
  }

  if (wordPack === null && isCurrentPlayerHost) {
    return (
      <main className="relative isolate mx-auto flex w-full max-w-7xl flex-1 flex-col overflow-hidden px-4 py-6 sm:px-6">
        <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_12%_12%,rgba(148,100,64,0.16),transparent_25%),radial-gradient(circle_at_88%_82%,rgba(110,108,52,0.12),transparent_28%)]" aria-hidden="true" />
        <WordPackSelectionPanel
          selectedWordPackId={selectedWordPackId}
          status={wordPackStatus}
          wordPacks={wordPacks}
          isHost={isCurrentPlayerHost}
          onConfirm={confirmWordPack}
          onSelect={selectWordPack}
        />
      </main>
    );
  }

  return (
    <main className="relative isolate mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 overflow-hidden px-3 py-4 text-[#2b1e12] sm:px-6 sm:py-6">
      {roomSnapshot.phase === "lobby" && (
        <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_10%_8%,rgba(148,100,64,0.16),transparent_24%),radial-gradient(circle_at_90%_88%,rgba(110,108,52,0.12),transparent_28%)]" aria-hidden="true" />
      )}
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
            {roomSnapshot.phase === "lobby" ? "Game lobby" : "Game in progress"}
          </h1>
          <p className="mt-2 text-sm leading-6 text-[#cdbb9f]/75">
            Playing as{" "}
            <span className="font-semibold text-[#f4ead7]">
              {principal.display_name}
            </span>
            {isCurrentPlayerHost
              ? ". You control the game setup."
              : ". Waiting for the host to start the game."}
          </p>
        </div>

        <div className="grid min-w-0 grid-cols-2 gap-2.5 text-sm sm:grid-cols-4 lg:min-w-[30rem]">
          <StatusTile
            icon={Users}
            label="Players"
            value={`${roomSnapshot.players.length} online`}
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

      <ConnectionNotice
        errorMessage={socket.errorMessage}
        onReconnect={socket.canReconnect ? socket.reconnect : undefined}
        retryAttempt={socket.retryAttempt}
        status={
          socket.status === "connected" && !showConnectionSuccess
            ? "idle"
            : socket.status
        }
      />

      <RoundTimer timer={roundTimer} />

      <RoundTransitionOverlay transition={roundTransition} />

      <section className="grid min-h-0 gap-4 lg:h-[42rem] lg:grid-cols-[15rem_minmax(0,1fr)_19rem] xl:h-[46rem] xl:grid-cols-[17rem_minmax(0,1fr)_21rem]">
        <Card className="order-2 min-h-0 gap-0 overflow-hidden border-[#9b7449]/70 bg-[#24170f] py-0 text-[#f8ecd8] shadow-[0_18px_46px_rgba(24,14,8,0.4)] lg:order-1">
          <CardHeader className="border-b border-[#9b7449]/45 bg-[#1b100a] py-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle className="text-[#fff7e7]">Players</CardTitle>
                <CardDescription className="text-[#d8c7aa]">
                  {roomSnapshot.phase === "active_round"
                    ? "Current players and round scores."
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
                <PlayerCard key={player.id} player={player} rank={index + 1} />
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
                  onClick={startGame}
                  size="lg"
                  type="button"
                >
                  <Play className="size-4" aria-hidden="true" />
                  {startGameStatus === "starting"
                    ? "Starting game…"
                    : "Start game"}
                </Button>
                <p className="text-xs leading-relaxed text-[#ded3bd]">
                  {startGameStatus === "started"
                    ? "The game has started."
                    : socket.status !== "connected"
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
            ) : (
              <div className="rounded-2xl border border-dashed border-[#9b7449]/65 bg-[#352318] p-3.5 text-sm">
                <p className="font-heading font-semibold text-[#fff1d6]">Awaiting the host’s command</p>
                <p className="mt-1 text-xs leading-5 text-[#d4c0a0]">
                  The host will start the game when everyone is ready.
                </p>
              </div>
            )}

            <WordPackStatus wordPack={wordPack} status={wordPackStatus} />

            <StartGameStatus
              errorMessage={startGameError}
              status={startGameStatus}
            />
          </CardContent>
        </Card>

        <CanvasPanel
          drawerWord={socket.drawerWord?.word ?? null}
          guesserWord={guesserWord}
          isCurrentPlayerDrawer={isCurrentPlayerDrawer}
          onStroke={shouldSendDrawStrokes ? socket.sendDrawStroke : undefined}
          remoteStrokes={socket.drawStrokes}
          resetKey={`${canvasResetKey}:${socket.canvasRevision}`}
          roomSnapshot={roomSnapshot}
        />

        <ChatPanel
          guessResults={socket.guessResults}
          isConnected={socket.status === "connected"}
          isCurrentPlayerDrawer={isCurrentPlayerDrawer}
          messages={socket.messages}
          onSend={socket.sendChatMessage}
          phase={roomSnapshot.phase}
        />
      </section>

      <FinalScoresOverlay finalScores={finalScores} status={finalScoresStatus} />
    </main>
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

type StartGameStatusProps = {
  errorMessage: string | null;
  status: "idle" | "starting" | "started";
};

function StartGameStatus({ errorMessage, status }: StartGameStatusProps) {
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
