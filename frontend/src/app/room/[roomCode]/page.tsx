import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SessionUnavailable } from "@/components/ui/notice-banner";
import { RoomInvite } from "@/features/auth/room-invite";
import { lookupSession } from "@/features/auth/server/session";
import { roomCodeInputSchema } from "@/features/rooms/room-code";
import { RoomShell } from "@/features/rooms/room-shell";
import { getSessionToken } from "@/lib/auth/session-cookie";

type RoomPageProps = {
  params: Promise<{
    roomCode: string;
  }>;
};

export async function generateMetadata({
  params,
}: RoomPageProps): Promise<Metadata> {
  const parsedRoomCode = roomCodeInputSchema.safeParse(
    (await params).roomCode,
  );

  return {
    title: parsedRoomCode.success
      ? `Room ${parsedRoomCode.data} | Mithril Tiles`
      : "Room | Mithril Tiles",
  };
}

export default async function RoomPage({ params }: RoomPageProps) {
  const parsedRoomCode = roomCodeInputSchema.safeParse(
    (await params).roomCode,
  );

  if (!parsedRoomCode.success) {
    notFound();
  }

  const token = await getSessionToken();
  const session = token ? await lookupSession(token) : null;

  if (session && !session.ok && session.error.status !== 401) {
    return <SessionUnavailable />;
  }

  if (!session?.ok) {
    return <RoomInvite roomCode={parsedRoomCode.data} />;
  }

  return (
    <RoomShell
      principal={session.principal}
      roomCode={parsedRoomCode.data}
    />
  );
}
