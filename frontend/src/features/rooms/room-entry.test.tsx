import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { authSessionQueryKey } from "@/features/auth/api-client";
import { renderWithQueryClient } from "@/test/render-with-query-client";
import { RoomEntry } from "./room-entry";

const router = vi.hoisted(() => ({
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

const principal = {
  type: "guest" as const,
  id: "1a34b2da-1280-4f70-aeca-08c8f34426c6",
  display_name: "Player One",
};

describe("RoomEntry", () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  describe("with a session", () => {
    it("creates a secure room code and navigates to it", async () => {
      const user = userEvent.setup();
      renderWithQueryClient(<RoomEntry principal={principal} />);

      expect(screen.getByText("Player One")).toBeInTheDocument();
      expect(screen.queryByLabelText("Your name")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Create room" }));

      expect(router.push).toHaveBeenCalledWith(
        expect.stringMatching(/^\/room\/[A-HJ-NP-Z2-9]{6}$/),
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("normalizes a join code before navigating", async () => {
      const user = userEvent.setup();
      renderWithQueryClient(<RoomEntry principal={principal} />);

      await user.type(screen.getByLabelText("Have a room code?"), " room-01 ");
      await user.click(screen.getByRole("button", { name: "Join room" }));

      expect(router.push).toHaveBeenCalledWith("/room/ROOM01");
    });

    it("shows validation errors without navigating", async () => {
      const user = userEvent.setup();
      renderWithQueryClient(<RoomEntry principal={principal} />);

      await user.type(screen.getByLabelText("Have a room code?"), "abc");
      await user.click(screen.getByRole("button", { name: "Join room" }));

      expect(
        await screen.findByText(
          "Room code must contain at least 4 characters",
        ),
      ).toBeInTheDocument();
      expect(router.push).not.toHaveBeenCalled();
    });
  });

  describe("as a visitor", () => {
    it("creates the guest session and the room in one step", async () => {
      const user = userEvent.setup();
      fetchMock.mockResolvedValue(
        Response.json({ principal }, { status: 201 }),
      );
      const { queryClient } = renderWithQueryClient(
        <RoomEntry principal={null} />,
      );

      await user.type(screen.getByLabelText("Your name"), "Player One{Enter}");

      await waitFor(() => {
        expect(router.push).toHaveBeenCalledWith(
          expect.stringMatching(/^\/room\/[A-HJ-NP-Z2-9]{6}$/),
        );
      });
      expect(queryClient.getQueryData(authSessionQueryKey)).toEqual(principal);
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
        "/api/auth/guest",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ display_name: "Player One" }),
        }),
      );
    });

    it("asks for the name when only a code was given", async () => {
      const user = userEvent.setup();
      renderWithQueryClient(<RoomEntry principal={null} />);

      await user.type(
        screen.getByLabelText("Have a room code?"),
        "ROOM01{Enter}",
      );

      expect(
        await screen.findByText("Enter a name with at least 3 letters."),
      ).toBeInTheDocument();
      expect(screen.getByLabelText("Your name")).toHaveFocus();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(router.push).not.toHaveBeenCalled();
    });

    it("lets the player try again after a server error", async () => {
      const user = userEvent.setup();
      fetchMock.mockResolvedValue(
        Response.json(
          { status: 429, code: "rate_limited", message: "Too many requests." },
          { status: 429 },
        ),
      );
      renderWithQueryClient(<RoomEntry principal={null} />);

      await user.type(screen.getByLabelText("Your name"), "Player One{Enter}");

      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.getByLabelText("Your name")).toHaveValue("Player One");
      expect(
        screen.getByRole("button", { name: "Create room" }),
      ).toBeEnabled();
      expect(router.push).not.toHaveBeenCalled();
    });
  });
});
