"use client";

import { CircleAlert, LoaderCircle, Wifi, WifiOff } from "lucide-react";
import Link from "next/link";

import { Button, buttonVariants } from "@/components/ui/button";
import type { RoomSocketStatus } from "@/features/realtime/use-room-socket";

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
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-6 sm:px-6">
      <section className="panel-enter flex h-[calc(100vh-8rem)] min-h-[30rem] items-center justify-center rounded-3xl border border-[#946440]/60 bg-[#2b1e12]/85 p-6 text-center text-[#f4ead7] shadow-[0_18px_42px_rgba(43,30,18,0.3)]">
        <div className="max-w-md">
          {hasFailed ? (
            <CircleAlert
              className="mx-auto size-9 text-[#f0c39b]"
              aria-hidden="true"
            />
          ) : (
            <LoaderCircle
              className="mx-auto size-9 animate-spin text-[#bba88d]"
              aria-hidden="true"
            />
          )}
          <p className="mt-5 text-xs font-semibold uppercase tracking-[0.25em] text-[#d7bd89]">
            Entering the room
          </p>
          <h1 className="mt-2 text-3xl font-semibold">
            {hasFailed ? "Could not enter the room" : "Reading the room"}
          </h1>
          {hasFailed ? (
            <p
              className="mt-3 text-sm font-medium leading-6 text-[#f0c39b]"
              role="alert"
            >
              {errorMessage ?? SYNCHRONIZING_MESSAGES.failed}
            </p>
          ) : (
            <p
              className="mt-3 text-sm leading-6 text-[#f4ead7]/85"
              role="status"
            >
              {SYNCHRONIZING_MESSAGES[socketStatus]}
              {retryAttempt > 0 && ` Attempt ${retryAttempt}.`}
            </p>
          )}
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {hasFailed && onReconnect !== undefined && (
              <Button onClick={onReconnect} type="button" variant="outline">
                Reconnect
              </Button>
            )}
            <LeaveLink />
          </div>
        </div>
      </section>
    </main>
  );
}

function LeaveLink() {
  return (
    <Link className={buttonVariants({ variant: "outline" })} href="/play">
      Choose another room
    </Link>
  );
}

export function formatSocketStatus(status: string): string {
  switch (status) {
    case "requesting_ticket":
      return "Ticket";
    case "connecting":
      return "Connecting";
    case "connected":
      return "Connected";
    case "reconnecting":
      return "Reconnecting";
    case "closed":
      return "Closed";
    case "failed":
      return "Failed";
    default:
      return "Idle";
  }
}

type ConnectionNoticeProps = {
  errorMessage?: string;
  onReconnect?: () => void;
  retryAttempt: number;
  status: string;
};

export function ConnectionNotice({
  errorMessage,
  onReconnect,
  retryAttempt,
  status,
}: ConnectionNoticeProps) {
  if (status === "connected") {
    return (
      <div
        className="status-enter flex items-center gap-2 rounded-xl border border-[#bba88d]/55 bg-[#5d542b]/85 px-4 py-2 text-sm font-medium text-[#f4ead7] shadow-sm"
        role="status"
      >
        <Wifi className="size-4" aria-hidden="true" />
        <span>Realtime connection established.</span>
      </div>
    );
  }

  if (
    status === "requesting_ticket" ||
    status === "connecting" ||
    status === "reconnecting"
  ) {
    const isOffline = errorMessage?.toLowerCase().includes("offline") ?? false;
    const Icon = isOffline ? WifiOff : LoaderCircle;

    return (
      <div
        aria-live="polite"
        className="status-enter flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200"
        role="status"
      >
        <Icon
          className={`mt-0.5 size-4 shrink-0 ${isOffline ? "" : "animate-spin"}`}
          aria-hidden="true"
        />
        <div>
          <p className="font-medium">
            {isOffline ? "You are offline" : "Restoring realtime connection"}
          </p>
          <p className="mt-0.5 text-xs opacity-80">
            {errorMessage ??
              "Chat and drawing will become available once connected."}
            {retryAttempt > 0 && !isOffline
              ? ` Retry attempt ${retryAttempt}.`
              : ""}
          </p>
        </div>
      </div>
    );
  }

  if (status === "failed") {
    return (
      <div
        aria-live="assertive"
        className="status-enter flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        role="alert"
      >
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium">Realtime connection unavailable</p>
          <p className="mt-0.5 text-xs opacity-80">
            {errorMessage ??
              "Chat and drawing are unavailable. Refresh the page to try again."}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {onReconnect !== undefined && (
              <Button onClick={onReconnect} type="button" variant="outline">
                Reconnect
              </Button>
            )}
            <LeaveLink />
          </div>
        </div>
      </div>
    );
  }

  return null;
}
