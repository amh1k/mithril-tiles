import { describe, expect, it } from "vitest";

import { roomCodeInputSchema } from "@/features/rooms/room-code";
import { entryPath, readRoomParam, withRoom } from "./room-return";

describe("return to a room", () => {
  it("reads and normalizes a room code", async () => {
    expect(await readRoomParam(Promise.resolve({ room: "room-01" }))).toBe(
      "ROOM01",
    );
  });

  it.each([
    undefined,
    "",
    "//evil.example",
    "https://evil.example",
    "../admin",
    "ABC123?x=1",
    ["ABC123", "DEF456"],
  ])("ignores %s", async (room) => {
    expect(await readRoomParam(Promise.resolve({ room }))).toBeNull();
  });

  it("builds paths with and without a room", () => {
    const roomCode = roomCodeInputSchema.parse("ABC123");

    expect(entryPath(roomCode)).toBe("/room/ABC123");
    expect(entryPath(null)).toBe("/");
    expect(withRoom("/login", roomCode)).toBe("/login?room=ABC123");
    expect(withRoom("/login", null)).toBe("/login");
  });
});
