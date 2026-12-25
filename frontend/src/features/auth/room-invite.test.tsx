import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { roomCodeInputSchema } from "@/features/rooms/room-code";
import { renderWithQueryClient } from "@/test/render-with-query-client";
import { RoomInvite } from "./room-invite";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

const roomCode = roomCodeInputSchema.parse("ABC123");

describe("RoomInvite", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("joins with a name and renders the room at the same address", async () => {
    const user = userEvent.setup();
    const principal = {
      type: "guest" as const,
      id: "1a34b2da-1280-4f70-aeca-08c8f34426c6",
      display_name: "Guest One",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ principal }, { status: 201 })),
    );
    renderWithQueryClient(<RoomInvite roomCode={roomCode} />);

    await user.type(screen.getByLabelText("Your name"), "Guest One");
    await user.click(screen.getByRole("button", { name: "Join room" }));

    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
  });

  it("does not join without a name", async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<RoomInvite roomCode={roomCode} />);

    await user.click(screen.getByRole("button", { name: "Join room" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("keeps the room for players who sign in instead", () => {
    renderWithQueryClient(<RoomInvite roomCode={roomCode} />);

    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login?room=ABC123",
    );
  });
});
