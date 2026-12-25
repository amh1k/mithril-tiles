import type { Metadata } from "next";
import Link from "next/link";

import { AdminPage } from "@/features/admin/admin-page";
import { requireAdmin } from "@/features/admin/require-admin";

export const metadata: Metadata = {
  title: "Admin | Mithril Tiles",
};

const sections = [
  {
    href: "/admin/word-packs",
    title: "Word packs",
    description: "Create, change and switch off the word packs hosts can pick.",
  },
  {
    href: "/admin/bot-profiles",
    title: "Bot profiles",
    description: "Create and tune the computer players hosts can add.",
  },
];

export default async function AdminDashboardPage() {
  await requireAdmin();

  return (
    <AdminPage
      back={{ href: "/", label: "Back to the game" }}
      description="Look after the words and the bots."
      title="Admin"
    >
      <ul className="admin__sections">
        {sections.map(({ description, href, title }) => (
          <li key={href}>
            <Link className="admin__section" href={href}>
              <span className="ledger__name">{title}</span>
              <span className="muted">{description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </AdminPage>
  );
}
