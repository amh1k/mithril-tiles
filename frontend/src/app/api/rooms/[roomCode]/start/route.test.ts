// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

const requestBackend = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/backend", () => ({ requestBackend }));
vi.mock("@/lib/auth/session-cookie", () => ({
  getSessionToken: async () => "session-token",
}));
vi.mock("@/lib/env/server", () => ({
  serverEnv: { APP_ORIGIN: "http://localhost:3000" },
}));

const id = "550e8400-e29b-41d4-a716-446655440000";
const startedAt = "2026-07-07T00:00:00Z";
const round = {
  id,
  game_id: id,
  round_number: 1,
  drawer_participant_id: id,
  status: "started",
  duration_seconds: 60,
  started_at: startedAt,
};
const started = {
  game: {
    id,
    room_code: "ROOM01",
    host_participant_id: id,
    word_pack_id: id,
    status: "started",
    settings_snapshot: {},
    started_at: startedAt,
  },
  game_participants: [],
  round,
};

function start(): Promise<Response> {
  return POST(
    new Request("http://localhost:3000/api/rooms/ROOM01/start", {
      body: JSON.stringify({ word_pack_id: id }),
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
      },
      method: "POST",
    }),
    { params: Promise.resolve({ roomCode: "ROOM01" }) },
  );
}

describe("POST /api/rooms/[roomCode]/start", () => {
  beforeEach(() => {
    requestBackend.mockReset();
  });

  it("accepts a round without its word", async () => {
    requestBackend.mockResolvedValue(Response.json(started, { status: 201 }));

    const response = await start();

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual(started);
    expect(requestBackend).toHaveBeenCalledWith(
      "/v1/rooms/ROOM01/start",
      expect.objectContaining({ timeoutMs: 15_000 }),
    );
  });

  it("does not pass on a word sent by an older backend", async () => {
    requestBackend.mockResolvedValue(
      Response.json(
        {
          ...started,
          round: { ...round, word_id: id, word_text_snapshot: "castle" },
        },
        { status: 201 },
      ),
    );

    const body = await (await start()).text();

    expect(body).not.toContain("castle");
    expect(body).not.toContain("word_id");
  });

  it("explains a request that timed out", async () => {
    requestBackend.mockRejectedValue(
      new DOMException("The operation timed out.", "TimeoutError"),
    );

    const response = await start();

    expect(response.status).toBe(504);
    await expect(response.json()).resolves.toMatchObject({
      message: expect.stringContaining("took too long"),
    });
  });

  it("explains a backend 504 whose body is not JSON", async () => {
    requestBackend.mockResolvedValue(new Response("", { status: 504 }));

    const response = await start();

    expect(response.status).toBe(504);
    await expect(response.json()).resolves.toMatchObject({
      message: expect.stringContaining("took too long"),
    });
  });

  it("reports other failures as unavailable", async () => {
    requestBackend.mockRejectedValue(new TypeError("fetch failed"));

    expect((await start()).status).toBe(502);
  });

  it.each([403, 404, 409, 422, 429])(
    "passes on the backend's reason for status %i",
    async (status) => {
      requestBackend.mockResolvedValue(
        Response.json({ error: "the reason" }, { status }),
      );

      const response = await start();

      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toMatchObject({
        message: "the reason",
      });
    },
  );
});
