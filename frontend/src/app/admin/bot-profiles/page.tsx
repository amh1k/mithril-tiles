import type { Metadata } from "next";

import { AdminPage } from "@/features/admin/admin-page";
import { BotProfileDashboard } from "@/features/admin/bot-profile-dashboard";
import { requireAdmin } from "@/features/admin/require-admin";

export const metadata: Metadata = {
  title: "Bot profiles | Mithril Tiles",
};

export default async function AdminBotProfilesPage() {
  await requireAdmin();

  return (
    <AdminPage
      back={{ href: "/admin", label: "Back to admin" }}
      description="The computer players hosts can add to their rooms."
      title="Bot profiles"
    >
      <BotProfileDashboard />
    </AdminPage>
  );
}
