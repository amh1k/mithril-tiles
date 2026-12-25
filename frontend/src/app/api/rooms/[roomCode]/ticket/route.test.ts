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

function requestTicket(): Promise<Response> {
  return POST(
    new Request("http://localhost:3000/api/rooms/ROOM01/ticket", {
      headers: { Origin: "http://localhost:3000" },
      method: "POST",
    }),
    { params: Promise.resolve({ roomCode: "ROOM01" }) },
  );
}

describe("POST /api/rooms/[roomCode]/ticket", () => {
  beforeEach(() => {
    requestBackend.mockReset();
  });

  it.each([
    [429, "you have too many open rooms; leave one or try again in a minute", "room_limit"],
    [503, "there is no space for another room right now; try again later", "server_full"],
    [503, "the server is restarting; try again in a moment", "server_restarting"],
  ])("tells why a ticket was refused: %i %s", async (status, error, code) => {
    requestBackend.mockResolvedValue(Response.json({ error }, { status }));

    const response = await requestTicket();

    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ code });
  });

  it("passes on when the rate limit allows another try", async () => {
    requestBackend.mockResolvedValue(
      Response.json(
        { error: "rate limit exceeded" },
        { headers: { "Retry-After": "3" }, status: 429 },
      ),
    );

    const response = await requestTicket();

    expect(response.headers.get("Retry-After")).toBe("3");
    await expect(response.json()).resolves.toMatchObject({
      code: "rate_limited",
      retryAfterSeconds: 3,
    });
  });

  it("does not pass on the page of a proxy", async () => {
    requestBackend.mockResolvedValue(
      new Response("<html>nginx at 10.0.0.1</html>", { status: 503 }),
    );

    const response = await requestTicket();

    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("nginx");
  });
});
