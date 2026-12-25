"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { RoomSocketStatus } from "@/features/realtime/use-room-socket";
import { riseIn } from "@/features/rooms/motion";

const SYNCHRONIZING_MESSAGES: Record<RoomSocketStatus, string> = {
  closed: "The connection to the room is closed.",
  connected: "Connected. Waiting for the players and the state of the game…",
  connecting: "Connecting to the room…",
  failed: "The room could not be entered.",
  idle: "Preparing to enter the room…",
  reconnecting: "The room did not answer yet. Trying again…",
  requesting_ticket: "Asking the server to let you in…",
};

type RoomSynchronizingPanelProps = {
  errorMessage?: string;
  /** Given only when trying again by hand can help. */
  onReconnect?: () => void;
  retryAttempt: number;
  socketStatus: RoomSocketStatus;
};

/** Stands in for the room until the first snapshot arrives. */
export function RoomSynchronizingPanel({
  errorMessage,
  onReconnect,
  retryAttempt,
  socketStatus,
}: RoomSynchronizingPanelProps) {
  const hasFailed = socketStatus === "failed";

  return (
    <main className="rm-entering">
      <NoticeCard
        heading="h1"
        isSearching={!hasFailed}
        title={hasFailed ? "Could not enter the room" : "Entering the room"}
      >
        {hasFailed ? (
          <p role="alert">
            {errorMessage ?? SYNCHRONIZING_MESSAGES.failed}
          </p>
        ) : (
          <p role="status">
            {SYNCHRONIZING_MESSAGES[socketStatus]}
            {retryAttempt > 0 && ` Attempt ${retryAttempt}.`}
          </p>
        )}
        <NoticeActions onReconnect={hasFailed ? onReconnect : undefined} />
      </NoticeCard>
    </main>
  );
}

const BACK_NOTICE_MS = 3_000;

type ConnectionNoticeProps = {
  errorMessage?: string;
  onReconnect?: () => void;
  retryAttempt: number;
  status: RoomSocketStatus;
};

/** Lies on the sheet while the connection is away, and says when it is back. */
export function ConnectionNotice({
  errorMessage,
  onReconnect,
  retryAttempt,
  status,
}: ConnectionNoticeProps) {
  if (status === "failed") {
    return (
      <NoticeCard title="You are out of the room">
        <p role="alert">
          {errorMessage ??
            "Chat and drawing are unavailable. Refresh the page to try again."}
        </p>
        <NoticeActions onReconnect={onReconnect} />
      </NoticeCard>
    );
  }

  if (
    status === "requesting_ticket" ||
    status === "connecting" ||
    status === "reconnecting"
  ) {
    const isOffline = errorMessage?.toLowerCase().includes("offline") ?? false;

    return (
      <NoticeCard
        isSearching={!isOffline}
        title={isOffline ? "You are offline" : "Connection lost"}
      >
        <div role="status">
          <p>{errorMessage ?? "Trying to get you back into the room."}</p>
          {retryAttempt > 0 && !isOffline && (
            <p className="rm-attempt">Attempt {retryAttempt}</p>
          )}
        </div>
      </NoticeCard>
    );
  }

  return null;
}

/** Shown for a moment after a lost connection, but not when first entering. */
export function BackNotice({ isConnected }: { isConnected: boolean }) {
  const [wasConnected, setWasConnected] = useState(isConnected);
  const [isVisible, setIsVisible] = useState(false);
  if (wasConnected !== isConnected) {
    setWasConnected(isConnected);
    setIsVisible(isConnected);
  }

  useEffect(() => {
    if (!isVisible) {
      return;
    }
    const timeout = window.setTimeout(
      () => setIsVisible(false),
      BACK_NOTICE_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [isVisible]);

  return isVisible ? (
    <p className="rm-toast" role="status">
      You are back in the room.
    </p>
  ) : null;
}

type NoticeCardProps = {
  children: ReactNode;
  heading?: "h1" | "h2";
  isSearching?: boolean;
  title: string;
};

function NoticeCard({
  children,
  heading: Heading = "h2",
  isSearching = false,
  title,
}: NoticeCardProps) {
  const cardRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const entrance = riseIn(cardRef.current);
    return () => entrance?.cancel();
  }, []);

  return (
    <section ref={cardRef} className="rm-lost">
      <Heading className="display">{title}</Heading>
      {isSearching && <div aria-hidden="true" className="rm-search" />}
      {children}
    </section>
  );
}

function NoticeActions({ onReconnect }: { onReconnect?: () => void }) {
  return (
    <div className="rm-lost-actions">
      {onReconnect !== undefined && (
        <button className="btn btn--vellum" onClick={onReconnect} type="button">
          Reconnect
        </button>
      )}
      <Link className="btn" href="/">
        Choose another room
      </Link>
    </div>
  );
}
