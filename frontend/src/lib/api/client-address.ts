import "server-only";

import { isIP } from "node:net";
import { headers } from "next/headers";

import { serverEnv } from "@/lib/env/server";

export const BFF_SECRET_HEADER = "X-Mithril-BFF-Secret";
export const CLIENT_IP_HEADER = "X-Mithril-Client-IP";

/**
 * Tells the backend which visitor a proxied request belongs to, so rate limits
 * are not shared by everyone behind this server. Nothing is sent unless the
 * operator named a header that the hosting platform itself sets.
 */
export async function clientAddressHeaders(): Promise<Record<string, string>> {
  const { BFF_SHARED_SECRET: secret, CLIENT_IP_HEADER: sourceHeader } =
    serverEnv;
  if (secret === undefined || sourceHeader === undefined) {
    return {};
  }

  const address = (await headers()).get(sourceHeader)?.trim() ?? "";
  // isIP also accepts scoped addresses such as fe80::1%eth0, which are only
  // meaningful on the host that saw them.
  if (isIP(address) === 0 || address.includes("%")) {
    return {};
  }

  return { [BFF_SECRET_HEADER]: secret, [CLIENT_IP_HEADER]: address };
}
