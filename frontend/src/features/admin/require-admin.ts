import "server-only";

import { redirect } from "next/navigation";

import { lookupSession } from "@/features/auth/server/session";
import { getSessionToken } from "@/lib/auth/session-cookie";

/** Returns the session token of an admin and sends everybody else away. */
export async function requireAdmin(): Promise<string> {
  const token = await getSessionToken();
  if (!token) {
    redirect("/login");
  }

  const session = await lookupSession(token);
  if (!session.ok) {
    redirect(session.error.status === 401 ? "/login" : "/");
  }

  if (session.principal.type !== "user" || session.principal.role !== "admin") {
    redirect("/");
  }

  return token;
}
