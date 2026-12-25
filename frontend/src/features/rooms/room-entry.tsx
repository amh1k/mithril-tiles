"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { useMapPlace } from "@/components/map/use-map-place";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { SealButton } from "@/components/ui/seal-button";
import { ShieldBadge } from "@/components/ui/shield-badge";
import { TextField } from "@/components/ui/text-field";
import {
  authSessionQueryKey,
  getCurrentSession,
} from "@/features/auth/api-client";
import type { Principal } from "@/features/auth/schemas";
import { useGuestName } from "@/features/auth/use-guest-name";
import {
  generateRoomCode,
  roomCodeInputSchema,
  type RoomCode,
} from "./room-code";

type RoomEntryProps = {
  /** Who is signed in, as the server saw it; null for a visitor. */
  principal: Principal | null;
};

/** Home: a name and one press are enough to play. */
export function RoomEntry({ principal: initialPrincipal }: RoomEntryProps) {
  useMapPlace("home");
  const router = useRouter();
  const codeRef = useRef<HTMLInputElement>(null);
  const [roomCode, setRoomCode] = useState("");
  const [codeError, setCodeError] = useState<string>();
  const [entering, setEntering] = useState<"create" | "join" | null>(null);
  const guest = useGuestName();
  const [isNewGuest, setIsNewGuest] = useState(false);
  // The cache also knows about signing out here and entering as a guest.
  const { data: principal } = useQuery({
    queryKey: authSessionQueryKey,
    queryFn: getCurrentSession,
    initialData: initialPrincipal,
    retry: false,
    staleTime: 30_000,
  });

  async function enter(action: "create" | "join", code: RoomCode) {
    if (entering) {
      return;
    }
    setEntering(action);
    if (!principal) {
      // The form keeps its shape until the room replaces it.
      setIsNewGuest(true);
      if (!(await guest.createGuest())) {
        setIsNewGuest(false);
        setEntering(null);
        return;
      }
    }
    router.push(`/room/${code}`);
  }

  function createRoom(event: FormEvent) {
    event.preventDefault();
    void enter("create", generateRoomCode());
  }

  function joinRoom(event: FormEvent) {
    event.preventDefault();
    const parsed = roomCodeInputSchema.safeParse(roomCode);
    if (!parsed.success) {
      setCodeError(parsed.error.issues[0].message);
      codeRef.current?.focus();
      return;
    }
    void enter("join", parsed.data);
  }

  return (
    <main className="screen">
      <Banner logo>
        <h1 className="banner__title display">One draws. Everyone guesses.</h1>
        <form className="stack" noValidate onSubmit={createRoom}>
          {principal && !isNewGuest ? (
            <PlayingAs principal={principal} />
          ) : (
            <TextField {...guest.fieldProps} readOnly={entering !== null} />
          )}
          <SealButton
            disabled={entering !== null}
            pending={entering === "create"}
            type="submit"
          >
            {entering === "create" ? "Opening the room…" : "Create room"}
          </SealButton>
        </form>
        <form className="join-row" noValidate onSubmit={joinRoom}>
          <TextField
            autoCapitalize="characters"
            autoComplete="off"
            className="input--code"
            error={codeError}
            label="Have a room code?"
            onChange={(event) => {
              setRoomCode(event.target.value);
              setCodeError(undefined);
            }}
            placeholder="Room code"
            readOnly={entering !== null}
            ref={codeRef}
            spellCheck={false}
            value={roomCode}
          />
          <Button
            aria-busy={entering === "join" || undefined}
            disabled={entering !== null}
            type="submit"
            variant="secondary"
          >
            {entering === "join" ? "Joining…" : "Join room"}
          </Button>
        </form>
      </Banner>
    </main>
  );
}

function PlayingAs({ principal }: { principal: Principal }) {
  return (
    <p className="playing-as">
      <ShieldBadge
        name={principal.display_name}
        seed={principal.id}
        size={44}
      />
      <span>
        Playing as{" "}
        <strong className="playing-as__name">{principal.display_name}</strong>
      </span>
    </p>
  );
}
