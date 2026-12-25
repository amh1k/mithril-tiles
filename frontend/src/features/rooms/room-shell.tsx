"use client";

import { useEffect, useMemo, useRef } from "react";

import { useMapPlace } from "@/components/map/use-map-place";
import type { Principal } from "@/features/auth/schemas";
import { useRoomSocket } from "@/features/realtime/use-room-socket";
import { CanvasPanel } from "@/features/rooms/canvas-panel";
import { ChatPanel } from "@/features/rooms/chat-panel";
import {
  BackNotice,
  ConnectionNotice,
  RoomSynchronizingPanel,
} from "@/features/rooms/connection-notice";
import { FlipGroup } from "@/features/rooms/flip-group";
import { GameEndOverlay } from "@/features/rooms/game-end-overlay";
import { LobbySetup } from "@/features/rooms/lobby-setup";
import { PlayersPanel } from "@/features/rooms/players-panel";
import type { RoomCode } from "@/features/rooms/room-code";
import { RoomHeader } from "@/features/rooms/room-header";
import {
  createPlaceholderRoomSnapshot,
  rankPlayers,
  realtimeSnapshotToRoomSnapshot,
  type GameOutcome,
  type RoomSnapshot,
} from "@/features/rooms/room-state";
import { useBotControls } from "@/features/rooms/use-bot-controls";
import { useFinalScores } from "@/features/rooms/use-final-scores";
import { useLeaveByLink } from "@/features/rooms/use-leave-by-link";
import { usePointsFlight } from "@/features/rooms/use-points-flight";
import { useRoomEntrance } from "@/features/rooms/use-room-entrance";
import { useRoundWord } from "@/features/rooms/use-round-word";
import { useStartGame } from "@/features/rooms/use-start-game";
import { useWordPacks } from "@/features/rooms/use-word-packs";

type RoomShellProps = {
  principal: Principal;
  roomCode: RoomCode;
};

type RoomTableProps = RoomShellProps & {
  socket: ReturnType<typeof useRoomSocket>;
  wordPackControls: ReturnType<typeof useWordPacks>;
};

/** The key gives every room its own state when the player changes rooms. */
export function RoomShell(props: RoomShellProps) {
  return <Room key={props.roomCode} {...props} />;
}

function Room({ principal, roomCode }: RoomShellProps) {
  const socket = useRoomSocket({ principalId: principal.id, roomCode });
  useLeaveByLink(socket.leave);
  const wordPackControls = useWordPacks(
    socket.roomSnapshot?.game?.word_pack_id,
  );

  if (socket.hasReceivedSnapshot === false) {
    return (
      <EntranceHall>
        <RoomSynchronizingPanel
          errorMessage={socket.errorMessage}
          onReconnect={socket.canReconnect ? socket.reconnect : undefined}
          retryAttempt={socket.retryAttempt}
          socketStatus={socket.status}
        />
      </EntranceHall>
    );
  }

  // Mounted with the first snapshot, so that whatever its parts find in the
  // beginning is known to be old, and only later changes are celebrated.
  return (
    <RoomTable
      principal={principal}
      roomCode={roomCode}
      socket={socket}
      wordPackControls={wordPackControls}
    />
  );
}

function EntranceHall({ children }: { children: React.ReactNode }) {
  useMapPlace("rivendell");
  return children;
}

function RoomTable({
  principal,
  roomCode,
  socket,
  wordPackControls,
}: RoomTableProps) {
  const roomRef = useRef<HTMLElement | null>(null);
  // Derived from the socket alone, so nothing of another room can be shown.
  const roomSnapshot = useMemo(
    () =>
      socket.roomSnapshot === null
        ? createPlaceholderRoomSnapshot(principal)
        : realtimeSnapshotToRoomSnapshot(socket.roomSnapshot, principal.id),
    [principal, socket.roomSnapshot],
  );
  const { phase, players } = roomSnapshot;
  const isConnected = socket.status === "connected";
  const currentPlayer = players.find((player) => player.id === principal.id);
  const isCurrentPlayerHost = currentPlayer?.isHost ?? false;
  const isCurrentPlayerDrawer = roomSnapshot.drawerId === principal.id;
  const roundKey = `${roomSnapshot.gameId}:${roomSnapshot.roundStartedAt}`;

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

  const botControls = useBotControls({
    enabled: isCurrentPlayerHost && phase === "lobby",
    roomCode,
  });
  const { wordPack } = wordPackControls;
  const {
    errorMessage: startGameError,
    startGame,
    status: startGameStatus,
  } = useStartGame(roomCode, wordPack);
  const hasEnoughPlayers =
    socket.roomSnapshot === null || roomSnapshot.canStartGame;

  const roundWord = useRoundWord({
    drawerWord: socket.drawerWord,
    isConnected,
    messages: socket.messages,
    roundKey,
  });
  const ownResult = socket.guessResults.find(
    ({ result }) => result.participant_id === principal.id,
  );
  const foundPoints =
    ownResult?.result.points_awarded ??
    (currentPlayer !== undefined && currentPlayer.score > 0
      ? currentPlayer.score
      : null);
  const guesserWord =
    phase === "active_round" &&
    socket.guesserWord != null &&
    socket.guesserWord.round_number === roomSnapshot.roundNumber
      ? socket.guesserWord.word
      : null;

  const pointsInFlight = usePointsFlight({
    currentPlayerId: principal.id,
    guessResults: socket.guessResults,
    roomRef,
  });
  const playerOrder = rankPlayers(players, pointsInFlight)
    .map((player) => player.id)
    .join();
  const isOver = outcome !== null;
  const screen = isOver
    ? "results"
    : phase === "lobby"
      ? "lobby"
      : phase === "round_cooldown"
        ? "break"
        : isCurrentPlayerDrawer
          ? "draw"
          : "guess";
  useMapPlace(
    isOver ? "minas" : phase === "lobby" ? "rivendell" : "rohan",
  );
  useRoomEntrance(roomRef);
  useVisibleHeight(roomRef);

  return (
    <main
      ref={roomRef}
      className={isConnected ? "rm" : "rm is-offline"}
      data-screen={screen}
    >
      <RoomHeader
        isOver={isOver}
        roomCode={roomCode}
        roomSnapshot={roomSnapshot}
        wordPackName={wordPack?.name ?? null}
      />

      <FlipGroup
        className="rm-table"
        flipKey={`${phase === "lobby" ? "lobby" : "game"}:${playerOrder}`}
      >
        <PlayersPanel
          botControls={botControls}
          currentPlayerId={principal.id}
          isCurrentPlayerHost={isCurrentPlayerHost}
          pointsInFlight={pointsInFlight}
          roomCode={roomCode}
          roomSnapshot={roomSnapshot}
        />

        <CanvasPanel
          canDraw={
            isCurrentPlayerDrawer && phase === "active_round" && isConnected
          }
          currentPlayerId={principal.id}
          drawerWord={socket.drawerWord?.word ?? null}
          foundPoints={isCurrentPlayerDrawer ? null : foundPoints}
          guesserWord={guesserWord}
          isConnected={isConnected}
          isCurrentPlayerDrawer={isCurrentPlayerDrawer}
          isFindLive={
            ownResult !== undefined &&
            pointsInFlight[principal.id] !== undefined
          }
          knownWord={roundWord.word}
          onStroke={socket.sendDrawStroke}
          roomSnapshot={roomSnapshot}
          strokeStore={socket.strokeStore}
        />

        {phase === "lobby" && (
          <LobbySetup
            canStartGame={
              hasEnoughPlayers &&
              wordPackControls.status === "ready" &&
              wordPack !== null &&
              isConnected
            }
            hasEnoughPlayers={hasEnoughPlayers}
            isConnected={isConnected}
            isHost={isCurrentPlayerHost}
            onRetryWordPacks={wordPackControls.reload}
            onSelectWordPack={wordPackControls.selectWordPack}
            onStartGame={startGame}
            selectedWordPackId={wordPackControls.selectedWordPackId}
            startGameError={startGameError}
            startGameStatus={startGameStatus}
            wordPackStatus={wordPackControls.status}
            wordPacks={wordPackControls.wordPacks}
          />
        )}

        <ChatPanel
          guessResults={socket.guessResults}
          hasGuessed={foundPoints !== null}
          isConnected={isConnected}
          isCurrentPlayerDrawer={isCurrentPlayerDrawer}
          messages={socket.messages}
          onGuessSent={roundWord.noteGuess}
          onSend={socket.sendChatMessage}
          phase={phase}
          roundKey={roundKey}
          wrongGuess={roundWord.wrongGuess}
        />

        <ConnectionNotice
          errorMessage={socket.errorMessage}
          onReconnect={socket.canReconnect ? socket.reconnect : undefined}
          retryAttempt={socket.retryAttempt}
          status={socket.status}
        />
      </FlipGroup>

      <BackNotice isConnected={isConnected} />
      <div aria-hidden="true" className="rm-fly" />

      <GameEndOverlay
        currentPlayerId={principal.id}
        finalScores={finalScores}
        finalScoresStatus={finalScoresStatus}
        onRetry={retryFinalScores}
        outcome={wasInterrupted ? "abandoned" : outcome}
        players={players}
      />
    </main>
  );
}

/** Keeps the guess box above the keyboard of a phone. */
function useVisibleHeight(roomRef: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return;
    }

    const fit = () =>
      roomRef.current?.style.setProperty("--vv", `${viewport.height}px`);
    fit();
    viewport.addEventListener("resize", fit);
    return () => viewport.removeEventListener("resize", fit);
  }, [roomRef]);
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
