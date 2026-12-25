// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const incomingHeaders = vi.hoisted(() => ({ current: new Headers() }));

vi.mock("next/headers", () => ({
  headers: async () => incomingHeaders.current,
}));

const secret = "s".repeat(32);
const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>(
  async () => new Response(null),
);

async function sentHeaders(
  env: Record<string, string>,
  requestHeaders?: HeadersInit,
): Promise<Headers> {
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value);
  }
  const { requestBackend } = await import("@/lib/api/backend");
  await requestBackend("/v1/session", { headers: requestHeaders });
  return new Headers(fetchMock.mock.calls[0][1].headers);
}

describe("requestBackend client address", () => {
  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("BACKEND_API_URL", "http://localhost:4000");
    vi.stubEnv("APP_ORIGIN", "http://localhost:3000");
    vi.stubEnv("BFF_SHARED_SECRET", "");
    vi.stubEnv("CLIENT_IP_HEADER", "");
    incomingHeaders.current = new Headers({
      "x-forwarded-for": "198.51.100.9",
      "x-mithril-bff-secret": "forged",
      "x-mithril-client-ip": "198.51.100.9",
      "x-real-ip": "203.0.113.7",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("forwards the configured platform address with the shared secret", async () => {
    const headers = await sentHeaders({
      BFF_SHARED_SECRET: secret,
      CLIENT_IP_HEADER: "x-real-ip",
    });

    expect(headers.get("X-Mithril-Client-IP")).toBe("203.0.113.7");
    expect(headers.get("X-Mithril-BFF-Secret")).toBe(secret);
  });

  it.each([
    ["neither variable", {}],
    ["only the secret", { BFF_SHARED_SECRET: secret }],
    ["only the header name", { CLIENT_IP_HEADER: "x-real-ip" }],
  ])("sends nothing with %s set", async (_name, env) => {
    const headers = await sentHeaders(env, {
      "X-Mithril-BFF-Secret": "forged",
      "X-Mithril-Client-IP": "198.51.100.9",
    });

    expect(headers.has("X-Mithril-Client-IP")).toBe(false);
    expect(headers.has("X-Mithril-BFF-Secret")).toBe(false);
  });

  it.each(["", "unknown", "203.0.113.7, 198.51.100.9", "fe80::1%eth0", "1.2.3"])(
    "sends nothing for the unusable address %j",
    async (address) => {
      incomingHeaders.current = new Headers({ "x-real-ip": address });

      const headers = await sentHeaders({
        BFF_SHARED_SECRET: secret,
        CLIENT_IP_HEADER: "x-real-ip",
      });

      expect(headers.has("X-Mithril-Client-IP")).toBe(false);
      expect(headers.has("X-Mithril-BFF-Secret")).toBe(false);
    },
  );

  it.each<Record<string, string>>([
    { BFF_SHARED_SECRET: "too-short" },
    { CLIENT_IP_HEADER: "x-real-ip, x-forwarded-for" },
  ])("rejects invalid configuration %j", async (env) => {
    await expect(sentHeaders(env)).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
