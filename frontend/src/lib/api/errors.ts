import { z } from "zod";

const backendErrorSchema = z.object({
  error: z.union([z.string(), z.record(z.string(), z.string())]),
});

export type FrontendApiErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "validation_failed"
  | "rate_limited"
  | "server_error"
  | "room_limit"
  | "server_full"
  | "server_restarting";

export const frontendApiErrorSchema = z.object({
  status: z.number().int(),
  code: z.enum([
    "bad_request",
    "unauthorized",
    "forbidden",
    "not_found",
    "conflict",
    "validation_failed",
    "rate_limited",
    "server_error",
    "room_limit",
    "server_full",
    "server_restarting",
  ]),
  message: z.string(),
  fieldErrors: z.record(z.string(), z.string()).optional(),
  retryAfterSeconds: z.number().nonnegative().optional(),
});

export type FrontendApiError = z.infer<typeof frontendApiErrorSchema>;

export function normalizeValidationError(
  error: z.ZodError,
): FrontendApiError {
  const fieldErrors: Record<string, string> = {};

  for (const issue of error.issues) {
    const field = issue.path[0];

    if (typeof field === "string" && fieldErrors[field] === undefined) {
      fieldErrors[field] = issue.message;
    }
  }

  return {
    status: 422,
    code: "validation_failed",
    message: "One or more fields are invalid.",
    fieldErrors,
  };
}

export function frontendApiErrorResponse(
  error: FrontendApiError,
): Response {
  const headers = new Headers({
    "Cache-Control": "no-store",
  });

  if (error.retryAfterSeconds !== undefined) {
    headers.set("Retry-After", String(error.retryAfterSeconds));
  }

  return Response.json(error, {
    status: error.status,
    headers,
  });
}

const fallbackMessages = {
  bad_request: "The request could not be processed.",
  unauthorized: "Authentication is required.",
  forbidden: "You do not have permission to perform this action.",
  not_found: "The requested resource could not be found.",
  conflict: "The request conflicts with the current state.",
  validation_failed: "One or more fields are invalid.",
  rate_limited: "Too many requests. Please try again later.",
  server_error: "The server encountered an unexpected error.",
} satisfies Partial<Record<FrontendApiErrorCode, string>>;

/** Longer texts are not written for players. */
const MAX_BACKEND_MESSAGE_LENGTH = 200;

/** Refusals that players should understand, by status and backend message. */
const knownRefusals = new Map<
  string,
  Pick<FrontendApiError, "code" | "message">
>([
  [
    "429 you have too many open rooms; leave one or try again in a minute",
    {
      code: "room_limit",
      message:
        "You have too many open rooms. Leave one or try again in a minute.",
    },
  ],
  [
    "503 there is no space for another room right now; try again later",
    {
      code: "server_full",
      message: "There is no space for another room right now. Try again later.",
    },
  ],
  [
    "503 the server is restarting; try again in a moment",
    {
      code: "server_restarting",
      message: "The server is restarting. Try again in a moment.",
    },
  ],
  [
    "504 the room took too long to respond; check its state before trying again",
    {
      code: "server_error",
      message:
        "The room took too long to respond. Check its state before trying again.",
    },
  ],
]);

function codeForStatus(status: number): keyof typeof fallbackMessages {
  switch (status) {
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 422:
      return "validation_failed";
    case 429:
      return "rate_limited";
    default:
      return status >= 500 ? "server_error" : "bad_request";
  }
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) {
    return undefined;
  }

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds);
  }

  const retryAt = Date.parse(value);
  if (Number.isNaN(retryAt)) {
    return undefined;
  }

  return Math.max(0, Math.ceil((retryAt - Date.now()) / 1_000));
}

/** One line of plain text, or the fallback if the text cannot be that. */
function playerMessage(text: string, fallback: string): string {
  const line = text.replace(/[\p{C}\s]+/gu, " ").trim();
  return line === "" || line.length > MAX_BACKEND_MESSAGE_LENGTH
    ? fallback
    : line;
}

/**
 * Passes on why the backend refused a request. The text of a server error can
 * come from a proxy or name internals, so only known ones are shown.
 */
export async function normalizeBackendError(
  response: Response,
): Promise<FrontendApiError> {
  const code = codeForStatus(response.status);
  const parsedBody = backendErrorSchema.safeParse(
    await response.json().catch(() => undefined),
  );

  const backendError =
    parsedBody.success && response.status < 500
      ? parsedBody.data.error
      : fallbackMessages[code];
  const knownRefusal = knownRefusals.get(
    `${response.status} ${parsedBody.data?.error}`,
  );

  const error: FrontendApiError = {
    status: response.status,
    code,
    message:
      typeof backendError === "string"
        ? playerMessage(backendError, fallbackMessages[code])
        : fallbackMessages.validation_failed,
    ...knownRefusal,
  };

  if (typeof backendError !== "string") {
    error.fieldErrors = Object.fromEntries(
      Object.entries(backendError).map(([field, message]) => [
        field,
        playerMessage(message, "is invalid"),
      ]),
    );
  }

  if (response.status === 429) {
    const retryAfterSeconds = parseRetryAfter(
      response.headers.get("Retry-After"),
    );

    if (retryAfterSeconds !== undefined) {
      error.retryAfterSeconds = retryAfterSeconds;
    }
  }

  return error;
}

/**
 * The message to show for an error body returned by a BFF route. Field errors
 * carry the actual reason, so they replace the generic validation message.
 */
export function apiErrorMessage(body: unknown, fallback: string): string {
  const parsedError = frontendApiErrorSchema.safeParse(body);
  if (!parsedError.success) {
    return fallback;
  }

  const fieldMessages = Object.entries(parsedError.data.fieldErrors ?? {}).map(
    ([field, message]) => `${field.replaceAll("_", " ")}: ${message}`,
  );
  return fieldMessages.length > 0
    ? fieldMessages.join(". ")
    : parsedError.data.message;
}
