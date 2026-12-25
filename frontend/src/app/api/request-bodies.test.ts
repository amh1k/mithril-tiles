// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as botProfile from "@/app/api/admin/bot-profiles/[botProfileId]/route";
import * as botProfiles from "@/app/api/admin/bot-profiles/route";
import * as wordPack from "@/app/api/admin/word-packs/[wordPackId]/route";
import * as words from "@/app/api/admin/word-packs/[wordPackId]/words/route";
import * as wordPacks from "@/app/api/admin/word-packs/route";
import * as guest from "@/app/api/auth/guest/route";
import * as login from "@/app/api/auth/login/route";
import * as register from "@/app/api/auth/register/route";
import * as bots from "@/app/api/rooms/[roomCode]/bots/route";
import * as start from "@/app/api/rooms/[roomCode]/start/route";
import { MAX_JSON_BODY_BYTES } from "@/lib/api/json-body";

const requestBackend = vi.hoisted(() => vi.fn());
const getSessionToken = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/backend", () => ({ requestBackend }));
vi.mock("@/lib/auth/session-cookie", () => ({
  getSessionToken,
  setSessionCookie: vi.fn(),
}));
vi.mock("@/lib/env/server", () => ({
  serverEnv: { APP_ORIGIN: "http://localhost:3000" },
}));

const id = "550e8400-e29b-41d4-a716-446655440000";
const params = Promise.resolve({
  botProfileId: id,
  roomCode: "ROOM01",
  wordPackId: id,
});

type Handler = (request: Request) => Promise<Response>;

const publicRoutes: Array<[string, Handler]> = [
  ["POST auth/guest", guest.POST],
  ["POST auth/login", login.POST],
  ["POST auth/register", register.POST],
];

const authenticatedRoutes: Array<[string, Handler]> = [
  ["POST admin/bot-profiles", botProfiles.POST],
  ["PATCH admin/bot-profiles/:id", (r) => botProfile.PATCH(r, { params })],
  ["POST admin/word-packs", wordPacks.POST],
  ["PATCH admin/word-packs/:id", (r) => wordPack.PATCH(r, { params })],
  ["POST admin/word-packs/:id/words", (r) => words.POST(r, { params })],
  ["POST rooms/:code/bots", (r) => bots.POST(r, { params })],
  ["DELETE rooms/:code/bots", (r) => bots.DELETE(r, { params })],
  ["POST rooms/:code/start", (r) => start.POST(r, { params })],
];

function jsonRequest(body: string): Request {
  return new Request("http://localhost:3000/api/test", {
    body,
    headers: {
      "Content-Type": "application/json",
      Origin: "http://localhost:3000",
    },
    method: "POST",
  });
}

describe("BFF request bodies", () => {
  beforeEach(() => {
    requestBackend.mockReset();
    getSessionToken.mockReset().mockResolvedValue("session-token");
  });

  it.each([...publicRoutes, ...authenticatedRoutes])(
    "%s rejects oversized and malformed bodies",
    async (_name, handler) => {
      const oversized = await handler(
        jsonRequest(JSON.stringify("a".repeat(MAX_JSON_BODY_BYTES))),
      );
      expect(oversized.status).toBe(413);

      const malformed = await handler(jsonRequest("{"));
      expect(malformed.status).toBe(400);
      expect(requestBackend).not.toHaveBeenCalled();
    },
  );

  it.each(authenticatedRoutes)(
    "%s requires a session before reading the body",
    async (_name, handler) => {
      getSessionToken.mockResolvedValue(undefined);
      const request = jsonRequest("{");

      const response = await handler(request);

      expect(response.status).toBe(401);
      expect(request.bodyUsed).toBe(false);
    },
  );
});
