"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import type { Principal } from "@/features/auth/schemas";
import { useRoomSocket } from "@/features/realtime/use-room-socket";
import { CanvasPanel } from "@/features/rooms/canvas-panel";
import { ChatPanel } from "@/features/rooms/chat-panel";
import {
  ConnectionNotice,
  RoomSynchronizingPanel,
  formatSocketStatus,
} from "@/features/rooms/connection-notice";
import { FinalScoresOverlay } from "@/features/rooms/final-scores-overlay";
import { PlayersPanel } from "@/features/rooms/players-panel";
import type { RoomCode } from "@/features/rooms/room-code";
import { RoomHeader } from "@/features/rooms/room-header";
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
} from "@/features/rooms/word-pack-selection-panel";
import { useRoomStore } from "@/stores/room-store";

type RoomShellProps = {
  principal: Principal;
  roomCode: RoomCode;
};

export function RoomShell({ principal, roomCode }: RoomShellProps) {
  const socket = useRoomSocket({ roomCode });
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
      <RoomHeader
        displayName={principal.display_name}
        isCurrentPlayerHost={isCurrentPlayerHost}
        roomCode={roomCode}
        roomSnapshot={roomSnapshot}
        socketStatusLabel={socketStatusLabel}
      />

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
        <PlayersPanel
          botControls={botControls}
          canStartGame={canStartGame}
          isConnected={socket.status === "connected"}
          isCurrentPlayerHost={isCurrentPlayerHost}
          onStartGame={startGame}
          roomSnapshot={roomSnapshot}
          socketStatusLabel={socketStatusLabel}
          startGameError={startGameError}
          startGameStatus={startGameStatus}
          wordPack={wordPack}
          wordPackStatus={wordPackStatus}
        />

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
