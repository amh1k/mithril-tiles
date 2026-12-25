"use client";

import { CircleAlert, LoaderCircle, Wifi, WifiOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { RoomSocketStatus } from "@/features/realtime/use-room-socket";

export function RoomSynchronizingPanel({
  errorMessage,
  onReconnect,
  socketStatus,
}: {
  errorMessage?: string;
  onReconnect?: () => void;
  socketStatus: RoomSocketStatus;
}) {
  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-6 sm:px-6">
      <section className="panel-enter flex h-[calc(100vh-8rem)] min-h-[30rem] items-center justify-center rounded-3xl border border-[#946440]/60 bg-[#2b1e12]/85 p-6 text-center text-[#f4ead7] shadow-[0_18px_42px_rgba(43,30,18,0.3)]">
        <div className="max-w-md">
          <LoaderCircle
            className="mx-auto size-9 animate-spin text-[#bba88d]"
            aria-hidden="true"
          />
          <p className="mt-5 text-xs font-semibold uppercase tracking-[0.25em] text-[#d7bd89]">
            Entering the room
          </p>
          <h1 className="mt-2 text-3xl font-semibold">Reading the room</h1>
          <p className="mt-3 text-sm leading-6 text-[#f4ead7]/85">
            Waiting for the fellowship, host, and game state to be confirmed.
          </p>
          {socketStatus === "failed" && (
            <p
              className="mt-4 text-sm font-medium text-[#f0c39b]"
              role="alert"
            >
              {errorMessage ??
                "The room state could not be loaded. Re-enter the room to try again."}
            </p>
          )}
          {socketStatus === "failed" && onReconnect !== undefined && (
            <Button
              className="mt-4"
              onClick={onReconnect}
              size="sm"
              type="button"
              variant="outline"
            >
              Reconnect
            </Button>
          )}
        </div>
      </section>
    </main>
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
          {onReconnect !== undefined && (
            <Button
              className="mt-2"
              onClick={onReconnect}
              size="sm"
              type="button"
              variant="outline"
            >
              Reconnect
            </Button>
          )}
        </div>
      </div>
    );
  }

  return null;
}
