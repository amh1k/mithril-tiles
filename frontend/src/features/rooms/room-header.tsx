"use client";

import Image from "next/image";
import Link from "next/link";

import { Icon } from "@/components/ui/icon";
import type { RoomCode } from "@/features/rooms/room-code";
import type { RoomSnapshot } from "@/features/rooms/room-state";
import { useCopy } from "@/features/rooms/use-copy";

type RoomHeaderProps = {
  isOver: boolean;
  roomCode: RoomCode;
  roomSnapshot: RoomSnapshot;
  wordPackName: string | null;
};

/** The slim bar of the room, which replaces the header of the site. */
export function RoomHeader({
  isOver,
  roomCode,
  roomSnapshot,
  wordPackName,
}: RoomHeaderProps) {
  const { copy, label } = useCopy(() => roomCode);
  const isLobby = !isOver && roomSnapshot.phase === "lobby";
  const isPlaying = !isOver && !isLobby;

  return (
    <header className="rm-head">
      <h1 className="sr-only">
        {isLobby
          ? "Game lobby"
          : isOver
            ? "Game over"
            : "Game in progress"}
      </h1>
      <Image
        alt="Mithril Tiles"
        className="rm-logo"
        height={76}
        src="/images/logo-gold.png"
        width={131}
      />
      {/* The lobby shows the code in large letters. */}
      {isPlaying && (
        <button className="rm-code" onClick={copy} type="button">
          <span className="sr-only">Room code </span>
          <b>{roomCode}</b>
          <span className="rm-code-label">
            <Icon name="copy" />
            <span>{label("Copy code")}</span>
          </span>
        </button>
      )}
      <p aria-live="polite" className="rm-round">
        {isOver ? "The game is over" : roomSnapshot.roundLabel}
        {isPlaying && wordPackName !== null && (
          <small>{wordPackName}</small>
        )}
      </p>
      {/* The end has its own way out, inside the dialog that covers this. */}
      {!isOver && (
        <Link className="rm-leave" href="/">
          <Icon name="leave" />
          <span>Leave room</span>
        </Link>
      )}
    </header>
  );
}
