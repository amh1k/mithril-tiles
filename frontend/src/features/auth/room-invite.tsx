"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

import { useMapPlace } from "@/components/map/use-map-place";
import { Banner } from "@/components/ui/banner";
import { SealButton } from "@/components/ui/seal-button";
import { TextField } from "@/components/ui/text-field";
import type { RoomCode } from "@/features/rooms/room-code";
import { withRoom } from "./room-return";
import { useGuestName } from "./use-guest-name";

/** What a visitor sees at the address of a room: a name lets them in. */
export function RoomInvite({ roomCode }: { roomCode: RoomCode }) {
  useMapPlace("bree");
  const router = useRouter();
  const guest = useGuestName();
  const [isJoining, setIsJoining] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const pending = isJoining || isRefreshing;

  async function join(event: FormEvent) {
    event.preventDefault();
    if (pending) {
      return;
    }
    setIsJoining(true);
    if (await guest.createGuest()) {
      // The server renders the same address again, now with a session: the room.
      startRefresh(() => router.refresh());
    }
    setIsJoining(false);
  }

  return (
    <main className="screen">
      <Banner logo>
        <h1 className="banner__title display">
          You are invited to room{" "}
          <span className="invite-code">{roomCode}</span>
        </h1>
        <form className="stack" noValidate onSubmit={join}>
          <TextField {...guest.fieldProps} readOnly={pending} />
          <SealButton pending={pending} type="submit">
            {pending ? "Joining…" : "Join room"}
          </SealButton>
        </form>
        <nav aria-label="Other ways" className="banner__links">
          <Link className="text-link" href={withRoom("/login", roomCode)}>
            Sign in
          </Link>
          <Link className="text-link" href={withRoom("/rules", roomCode)}>
            How to play
          </Link>
          <Link className="text-link" href="/">
            Create my own room
          </Link>
        </nav>
      </Banner>
    </main>
  );
}
