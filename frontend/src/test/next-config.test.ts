import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function configuredHeaders(nodeEnv: string) {
  vi.stubEnv("NODE_ENV", nodeEnv);
  const { default: config } = await import("../../next.config");
  const [rule, ...rest] = (await config.headers?.()) ?? [];

  expect(rest).toEqual([]);
  expect(rule.source).toBe("/:path*");
  return new Headers(
    rule.headers.map(({ key, value }): [string, string] => [key, value]),
  );
}

it("sends the security headers on every path", async () => {
  const headers = await configuredHeaders("production");

  expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(headers.get("X-Frame-Options")).toBe("DENY");
  expect(headers.get("Referrer-Policy")).toBe(
    "strict-origin-when-cross-origin",
  );
  expect(headers.get("Permissions-Policy")).toContain("camera=()");
  expect(headers.get("Strict-Transport-Security")).toMatch(/^max-age=\d+$/);
  for (const directive of [
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
  ]) {
    expect(headers.get("Content-Security-Policy")).toContain(directive);
  }
});

it("does not pin HTTPS during development", async () => {
  const headers = await configuredHeaders("development");

  expect(headers.has("Strict-Transport-Security")).toBe(false);
});
