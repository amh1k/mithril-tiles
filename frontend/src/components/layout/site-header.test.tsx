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
import { SiteHeader } from "./site-header";

const router = vi.hoisted(() => ({
  refresh: vi.fn(),
  replace: vi.fn(),
}));

const pathname = vi.hoisted(() => ({ current: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
  useRouter: () => router,
}));

describe("SiteHeader", () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.clearAllMocks();
    pathname.current = "/";
    vi.unstubAllGlobals();
  });

  it("shows authentication links when there is no session", async () => {
    fetchMock.mockResolvedValue(
      Response.json(
        {
          status: 401,
          code: "unauthorized",
          message: "Authentication is required.",
        },
        { status: 401 },
      ),
    );

    renderWithQueryClient(<SiteHeader />);

    expect(
      await screen.findByRole("link", { name: "Sign in" }),
    ).toHaveAttribute("href", "/login");
    expect(
      screen.queryByRole("link", { name: "Admin" }),
    ).not.toBeInTheDocument();
  });

  it("offers a retry when the session could not be checked", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(
        Response.json({
          principal: {
            type: "guest",
            id: "1a34b2da-1280-4f70-aeca-08c8f34426c6",
            display_name: "Guest One",
          },
        }),
      );
    renderWithQueryClient(<SiteHeader />);

    const retry = await screen.findByRole("button", { name: "Retry session" });
    expect(
      screen.queryByRole("link", { name: "Sign in" }),
    ).not.toBeInTheDocument();
    await user.click(retry);

    expect(
      await screen.findByRole("button", { name: "Sign out" }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("leaves rooms without a site header", () => {
    pathname.current = "/room/ABC123";
    renderWithQueryClient(<SiteHeader />);

    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("links admins to the admin pages", async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        principal: {
          type: "user",
          id: "1a34b2da-1280-4f70-aeca-08c8f34426c6",
          display_name: "Player One",
          handle: "player-one",
          role: "admin",
        },
      }),
    );
    renderWithQueryClient(<SiteHeader />);

    expect(
      await screen.findByRole("link", { name: "Admin" }),
    ).toHaveAttribute("href", "/admin");
  });

  it("says that the player is still signed in when sign out fails", async () => {
    const user = userEvent.setup();
    const principal = {
      type: "guest" as const,
      id: "1a34b2da-1280-4f70-aeca-08c8f34426c6",
      display_name: "Guest One",
    };
    fetchMock
      .mockResolvedValueOnce(Response.json({ principal }))
      .mockResolvedValueOnce(new Response(null, { status: 502 }));
    const { queryClient } = renderWithQueryClient(<SiteHeader />);

    await user.click(await screen.findByRole("button", { name: "Sign out" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You are still signed in.",
    );
    expect(queryClient.getQueryData(authSessionQueryKey)).toEqual(principal);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("clears the cached identity after sign out", async () => {
    const user = userEvent.setup();
    const principal = {
      type: "user" as const,
      id: "1a34b2da-1280-4f70-aeca-08c8f34426c6",
      display_name: "Player One",
      handle: "player-one",
    };
    fetchMock
      .mockResolvedValueOnce(Response.json({ principal }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const { queryClient } = renderWithQueryClient(<SiteHeader />);

    await user.click(await screen.findByRole("button", { name: "Sign out" }));

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith("/");
    });
    expect(router.refresh).toHaveBeenCalled();
    expect(queryClient.getQueryData(authSessionQueryKey)).toBeNull();
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/auth/logout",
      expect.objectContaining({
        method: "POST",
      }),
    );
  });
});
