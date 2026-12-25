import { requestBackend } from "@/lib/api/backend";
import { frontendApiErrorResponse } from "@/lib/api/errors";
import { hasTrustedMutationOrigin } from "@/lib/api/mutation-request";
import { clearSessionCookie, getSessionToken } from "@/lib/auth/session-cookie";
import { serverEnv } from "@/lib/env/server";

const REVOKE_TIMEOUT_MS = 3_000;

export async function POST(request: Request): Promise<Response> {
  if (!hasTrustedMutationOrigin(request, serverEnv.APP_ORIGIN)) {
    return frontendApiErrorResponse({
      status: 403,
      code: "forbidden",
      message: "The request origin is not allowed.",
    });
  }

  const token = await getSessionToken();
  if (token) {
    await revokeSession(token);
  }

  try {
    await clearSessionCookie();
  } catch {
    return frontendApiErrorResponse({
      status: 500,
      code: "server_error",
      message: "The session could not be cleared.",
    });
  }

  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Best effort: an expired token, an older backend without this endpoint or a
 * network failure must not keep the visitor signed in on this device.
 */
async function revokeSession(token: string): Promise<void> {
  try {
    await requestBackend("/v1/session", {
      bearerToken: token,
      method: "DELETE",
      timeoutMs: REVOKE_TIMEOUT_MS,
    });
  } catch {
    // The cookie is cleared regardless.
  }
}
