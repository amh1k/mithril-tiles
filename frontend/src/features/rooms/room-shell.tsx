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
import { GameEndOverlay } from "@/features/rooms/game-end-overlay";
import { PlayersPanel } from "@/features/rooms/players-panel";
import type { RoomCode } from "@/features/rooms/room-code";
import { RoomHeader } from "@/features/rooms/room-header";
import {
  createPlaceholderRoomSnapshot,
  realtimeSnapshotToRoomSnapshot,
  type GameOutcome,
  type RoomSnapshot,
} from "@/features/rooms/room-state";
import { RoundTimer } from "@/features/rooms/round-timer";
import {
  RoundTransitionOverlay,
  useRoundTransition,
} from "@/features/rooms/round-transition";
import { useBotControls } from "@/features/rooms/use-bot-controls";
import { useFinalScores } from "@/features/rooms/use-final-scores";
import { useLeaveByLink } from "@/features/rooms/use-leave-by-link";
import { useStartGame } from "@/features/rooms/use-start-game";
import { useWordPacks } from "@/features/rooms/use-word-packs";
import { WordPackSelectionPanel } from "@/features/rooms/word-pack-selection-panel";

type RoomShellProps = {
  principal: Principal;
  roomCode: RoomCode;
};

/** The key gives every room its own state when the player changes rooms. */
export function RoomShell(props: RoomShellProps) {
  return <Room key={props.roomCode} {...props} />;
}

function Room({ principal, roomCode }: RoomShellProps) {
  const socket = useRoomSocket({ principalId: principal.id, roomCode });
  useLeaveByLink(socket.leave);
  const [showConnectionSuccess, setShowConnectionSuccess] = useState(false);
  const hasConnectedRef = useRef(false);
  // Derived from the socket alone, so nothing of another room can be shown.
  const roomSnapshot = useMemo(
    () =>
      socket.roomSnapshot === null
        ? createPlaceholderRoomSnapshot(principal)
        : realtimeSnapshotToRoomSnapshot(socket.roomSnapshot, principal.id),
    [principal, socket.roomSnapshot],
  );
  const socketStatusLabel = formatSocketStatus(socket.status);
  const roundTransition = useRoundTransition(roomSnapshot);
  const isCurrentPlayerHost = roomSnapshot.players.some(
    (player) => player.id === principal.id && player.isHost,
  );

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

  const outcome = gameOutcome(roomSnapshot, socket);
  const {
    finalScores,
    retry: retryFinalScores,
    status: finalScoresStatus,
  } = useFinalScores(
    outcome === "completed" ? (roomSnapshot.gameId ?? null) : null,
  );
  // A game that had just finished before the restart still has its scores.
  const wasInterrupted =
    socket.failureReason === "game_interrupted" &&
    finalScoresStatus === "ready" &&
    finalScores.length === 0;
  const {
    confirmWordPack,
    reload: reloadWordPacks,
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
  const isCurrentPlayerDrawer = roomSnapshot.drawerId === principal.id;
  const hasGuessed =
    roomSnapshot.players.some(
      (player) => player.id === principal.id && player.score > 0,
    ) ||
    socket.guessResults.some(
      ({ result }) => result.participant_id === principal.id,
    );
  const guesserWord =
    roomSnapshot.phase === "active_round" &&
    socket.guesserWord != null &&
    socket.guesserWord.round_number === socket.roomSnapshot?.game?.round_number
      ? socket.guesserWord.word
      : null;
  const canDraw =
    isCurrentPlayerDrawer &&
    roomSnapshot.phase === "active_round" &&
    socket.status === "connected";

  if (socket.hasReceivedSnapshot === false) {
    return (
      <RoomSynchronizingPanel
        errorMessage={socket.errorMessage}
        onReconnect={socket.canReconnect ? socket.reconnect : undefined}
        retryAttempt={socket.retryAttempt}
        socketStatus={socket.status}
      />
    );
  }

  if (
    wordPack === null &&
    isCurrentPlayerHost &&
    roomSnapshot.phase === "lobby"
  ) {
    return (
      <main className="relative isolate mx-auto flex w-full max-w-7xl flex-1 flex-col overflow-hidden px-4 py-6 sm:px-6">
        <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_12%_12%,rgba(148,100,64,0.16),transparent_25%),radial-gradient(circle_at_88%_82%,rgba(110,108,52,0.12),transparent_28%)]" aria-hidden="true" />
        <WordPackSelectionPanel
          selectedWordPackId={selectedWordPackId}
          status={wordPackStatus}
          wordPacks={wordPacks}
          isHost={isCurrentPlayerHost}
          onConfirm={confirmWordPack}
          onRetry={reloadWordPacks}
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

      <RoundTimer roomSnapshot={roomSnapshot} />

      <RoundTransitionOverlay transition={roundTransition} />

      <section className="grid min-h-0 gap-4 lg:h-[42rem] lg:grid-cols-[15rem_minmax(0,1fr)_19rem] xl:h-[46rem] xl:grid-cols-[17rem_minmax(0,1fr)_21rem]">
        <PlayersPanel
          botControls={botControls}
          canStartGame={canStartGame}
          currentPlayerId={principal.id}
          isConnected={socket.status === "connected"}
          isCurrentPlayerHost={isCurrentPlayerHost}
          onRetryWordPacks={reloadWordPacks}
          onStartGame={startGame}
          roomSnapshot={roomSnapshot}
          socketStatusLabel={socketStatusLabel}
          startGameError={startGameError}
          startGameStatus={startGameStatus}
          wordPack={wordPack}
          wordPackStatus={wordPackStatus}
        />

        <CanvasPanel
          canDraw={canDraw}
          drawerWord={socket.drawerWord?.word ?? null}
          guesserWord={guesserWord}
          isCurrentPlayerDrawer={isCurrentPlayerDrawer}
          onStroke={socket.sendDrawStroke}
          roomSnapshot={roomSnapshot}
          strokeStore={socket.strokeStore}
        />

        <ChatPanel
          guessResults={socket.guessResults}
          hasGuessed={hasGuessed}
          isConnected={socket.status === "connected"}
          isCurrentPlayerDrawer={isCurrentPlayerDrawer}
          messages={socket.messages}
          onSend={socket.sendChatMessage}
          phase={roomSnapshot.phase}
          roundKey={`${roomSnapshot.gameId}:${roomSnapshot.roundStartedAt}`}
        />
      </section>

      <GameEndOverlay
        currentPlayerId={principal.id}
        finalScores={finalScores}
        finalScoresStatus={finalScoresStatus}
        onRetry={retryFinalScores}
        outcome={wasInterrupted ? "abandoned" : outcome}
        players={roomSnapshot.players}
      />
    </main>
  );
}

/** The snapshot decides. Other signs count only while it says nothing final. */
function gameOutcome(
  { gameId, outcome }: RoomSnapshot,
  {
    failureReason,
    gameEndedAt,
  }: Pick<ReturnType<typeof useRoomSocket>, "failureReason" | "gameEndedAt">,
): GameOutcome | null {
  if (outcome !== null && outcome !== "saving") {
    return outcome;
  }

  const missedTheEnd =
    (failureReason === "room_unavailable" ||
      failureReason === "game_interrupted") &&
    gameId != null;
  return gameEndedAt !== null || missedTheEnd ? "completed" : outcome;
}
