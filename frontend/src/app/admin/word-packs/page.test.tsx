import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import AdminWordPacksPage from "./page";

const requestBackend = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/backend", () => ({ requestBackend }));
vi.mock("@/lib/auth/session-cookie", () => ({
  getSessionToken: async () => "session-token",
}));
vi.mock("@/features/auth/server/session", () => ({
  lookupSession: async () => ({
    ok: true,
    principal: { type: "user", role: "admin" },
  }),
}));

it.each([null, []])(
  "offers the create form when the backend returns %j packs",
  async (wordPacks) => {
    requestBackend.mockResolvedValue(
      Response.json({ "word-packs": wordPacks }),
    );

    render(await AdminWordPacksPage());

    expect(
      screen.getByText("No word packs have been created yet."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create word pack" }),
    ).toBeEnabled();
  },
);
