// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { MAX_JSON_BODY_BYTES, readJsonBody } from "./json-body";

function streamingRequest(stream: ReadableStream<Uint8Array>): Request {
  return new Request("http://localhost/api/test", {
    body: stream,
    duplex: "half",
    method: "POST",
  } as RequestInit);
}

function textRequest(body: string, headers?: HeadersInit): Request {
  return new Request("http://localhost/api/test", {
    body,
    headers,
    method: "POST",
  });
}

describe("readJsonBody", () => {
  it("parses JSON whose characters are split across chunks", async () => {
    const bytes = new TextEncoder().encode('{"name":"Éowyn"}');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) {
          controller.enqueue(Uint8Array.of(byte));
        }
        controller.close();
      },
    });

    await expect(readJsonBody(streamingRequest(stream))).resolves.toEqual({
      ok: true,
      value: { name: "Éowyn" },
    });
  });

  it("accepts a body of exactly the limit and rejects one byte more", async () => {
    const atLimit = JSON.stringify("a".repeat(MAX_JSON_BODY_BYTES - 2));

    await expect(readJsonBody(textRequest(atLimit))).resolves.toMatchObject({
      ok: true,
    });
    await expect(readJsonBody(textRequest(`${atLimit} `))).resolves.toMatchObject(
      { ok: false, error: { status: 413 } },
    );
  });

  it("stops reading an undeclared oversized stream", async () => {
    const cancel = vi.fn();
    const pull = vi.fn(
      (controller: ReadableStreamDefaultController<Uint8Array>) => {
        controller.enqueue(new Uint8Array(8 * 1024).fill(0x20));
      },
    );

    await expect(
      readJsonBody(streamingRequest(new ReadableStream({ cancel, pull }))),
    ).resolves.toMatchObject({ ok: false, error: { status: 413 } });
    expect(cancel).toHaveBeenCalled();
    expect(pull.mock.calls.length).toBeLessThan(6);
  });

  it("rejects an oversized declared length without reading the body", async () => {
    const request = textRequest("{}", {
      "Content-Length": String(MAX_JSON_BODY_BYTES + 1),
    });

    await expect(readJsonBody(request)).resolves.toMatchObject({
      ok: false,
      error: { status: 413 },
    });
    expect(request.bodyUsed).toBe(false);
  });

  it.each(["{", "", "not json"])("rejects invalid JSON %j", async (body) => {
    await expect(readJsonBody(textRequest(body))).resolves.toMatchObject({
      ok: false,
      error: { status: 400, code: "bad_request" },
    });
  });

  it("rejects a missing body", async () => {
    await expect(
      readJsonBody(new Request("http://localhost/api/test", { method: "POST" })),
    ).resolves.toMatchObject({ ok: false, error: { status: 400 } });
  });
});
