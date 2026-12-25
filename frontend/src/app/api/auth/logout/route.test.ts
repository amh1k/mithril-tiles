// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

const requestBackend = vi.hoisted(() => vi.fn());
const getSessionToken = vi.hoisted(() => vi.fn());
const clearSessionCookie = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/backend", () => ({ requestBackend }));
vi.mock("@/lib/auth/session-cookie", () => ({
  clearSessionCookie,
  getSessionToken,
}));
vi.mock("@/lib/env/server", () => ({
  serverEnv: { APP_ORIGIN: "http://localhost:3000" },
}));

function logoutRequest(origin = "http://localhost:3000"): Request {
  return new Request("http://localhost:3000/api/auth/logout", {
    headers: { Origin: origin },
    method: "POST",
  });
}

describe("POST /api/auth/logout", () => {
  beforeEach(() => {
    requestBackend.mockReset();
    clearSessionCookie.mockReset().mockResolvedValue(undefined);
    getSessionToken.mockReset().mockResolvedValue("session-token");
  });

  it("revokes the token and clears the cookie", async () => {
    requestBackend.mockResolvedValue(new Response(null, { status: 204 }));

    const response = await POST(logoutRequest());

    expect(response.status).toBe(204);
    expect(requestBackend).toHaveBeenCalledWith(
      "/v1/session",
      expect.objectContaining({
        bearerToken: "session-token",
        method: "DELETE",
      }),
    );
    expect(clearSessionCookie).toHaveBeenCalledOnce();
  });

  it.each([401, 404, 405, 500])(
    "clears the cookie when the backend answers %i",
    async (status) => {
      requestBackend.mockResolvedValue(new Response(null, { status }));

      expect((await POST(logoutRequest())).status).toBe(204);
      expect(clearSessionCookie).toHaveBeenCalledOnce();
    },
  );

  it("clears the cookie when the backend is unreachable", async () => {
    requestBackend.mockRejectedValue(new TypeError("fetch failed"));

    expect((await POST(logoutRequest())).status).toBe(204);
    expect(clearSessionCookie).toHaveBeenCalledOnce();
  });

  it("does not call the backend without a session", async () => {
    getSessionToken.mockResolvedValue(undefined);

    expect((await POST(logoutRequest())).status).toBe(204);
    expect(requestBackend).not.toHaveBeenCalled();
  });

  it("does nothing for an untrusted origin", async () => {
    const response = await POST(logoutRequest("https://attacker.example"));

    expect(response.status).toBe(403);
    expect(requestBackend).not.toHaveBeenCalled();
    expect(clearSessionCookie).not.toHaveBeenCalled();
  });
});
