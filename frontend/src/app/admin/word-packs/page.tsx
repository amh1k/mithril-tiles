import type { Metadata } from "next";

import { AdminPage } from "@/features/admin/admin-page";
import { requireAdmin } from "@/features/admin/require-admin";
import { WordPackDashboard } from "@/features/admin/word-pack-dashboard";
import {
  backendWordPacksResponseSchema,
  type WordPack,
} from "@/features/rooms/word-pack";
import { requestBackend } from "@/lib/api/backend";

export const metadata: Metadata = {
  title: "Word packs | Mithril Tiles",
};

export default async function AdminWordPacksPage() {
  const result = await loadWordPacks(await requireAdmin());

  return (
    <AdminPage
      back={{ href: "/admin", label: "Back to admin" }}
      description="The words hosts can choose for their games."
      title="Word packs"
    >
      {result.ok ? (
        <WordPackDashboard initialWordPacks={result.wordPacks} />
      ) : (
        <p className="ledger__empty" role="alert">
          The word packs could not be loaded. Please try again shortly.
        </p>
      )}
    </AdminPage>
  );
}

async function loadWordPacks(
  token: string,
): Promise<{ ok: true; wordPacks: WordPack[] } | { ok: false }> {
  try {
    const response = await requestBackend("/v1/word-packs-getall", {
      method: "GET",
      bearerToken: token,
    });
    if (!response.ok) {
      return { ok: false };
    }

    const parsedResponse = backendWordPacksResponseSchema.safeParse(
      await response.json().catch(() => undefined),
    );
    if (!parsedResponse.success) {
      return { ok: false };
    }

    return { ok: true, wordPacks: parsedResponse.data.word_packs };
  } catch {
    return { ok: false };
  }
}
