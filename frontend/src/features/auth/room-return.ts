import { roomCodeInputSchema, type RoomCode } from "@/features/rooms/room-code";

/** What `?room=` may hold. Anything that is not a room code is ignored. */
export type RoomSearchParams = Promise<{ room?: string | string[] }>;

export async function readRoomParam(
  searchParams: RoomSearchParams,
): Promise<RoomCode | null> {
  const parsed = roomCodeInputSchema.safeParse((await searchParams).room);
  return parsed.success ? parsed.data : null;
}

/** Where a player continues: the room they were invited to, or home. */
export function entryPath(roomCode: RoomCode | null): string {
  return roomCode === null ? "/" : `/room/${roomCode}`;
}

/** Keeps the invitation while the player visits another page. */
export function withRoom(path: string, roomCode: RoomCode | null): string {
  return roomCode === null ? path : `${path}?room=${roomCode}`;
}
