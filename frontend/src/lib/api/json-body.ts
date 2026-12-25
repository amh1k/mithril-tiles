import type { FrontendApiError } from "@/lib/api/errors";

export const MAX_JSON_BODY_BYTES = 16 * 1024;

export type JsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; error: FrontendApiError };

const bodyTooLargeError: FrontendApiError = {
  status: 413,
  code: "bad_request",
  message: "The request body is too large.",
};

const invalidJsonError: FrontendApiError = {
  status: 400,
  code: "bad_request",
  message: "The request body must be valid JSON.",
};

/**
 * Reads a JSON body without ever buffering more than `maxBytes`. The declared
 * length is only a shortcut: the streamed byte count is what enforces the limit.
 */
export async function readJsonBody(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<JsonBodyResult> {
  if (Number(request.headers.get("Content-Length")) > maxBytes) {
    return { ok: false, error: bodyTooLargeError };
  }
  if (request.body === null) {
    return { ok: false, error: invalidJsonError };
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let receivedBytes = 0;
  let text = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      receivedBytes += value.byteLength;
      if (receivedBytes > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return { ok: false, error: bodyTooLargeError };
      }
      text += decoder.decode(value, { stream: true });
    }

    text += decoder.decode();
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, error: invalidJsonError };
  }
}
