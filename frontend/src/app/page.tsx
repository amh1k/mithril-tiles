import { SessionUnavailable } from "@/components/ui/notice-banner";
import { lookupSession } from "@/features/auth/server/session";
import { RoomEntry } from "@/features/rooms/room-entry";
import { getSessionToken } from "@/lib/auth/session-cookie";

export default async function HomePage() {
  const token = await getSessionToken();
  const session = token ? await lookupSession(token) : null;

  if (session && !session.ok && session.error.status !== 401) {
    return <SessionUnavailable />;
  }

  return <RoomEntry principal={session?.ok ? session.principal : null} />;
}
