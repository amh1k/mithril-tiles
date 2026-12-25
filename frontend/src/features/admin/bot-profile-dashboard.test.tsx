import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { BotProfileDashboard } from "@/features/admin/bot-profile-dashboard";
import type { BotProfile } from "@/features/rooms/bot-profiles";

const fetchMock = vi.fn<typeof fetch>();

const gimli: BotProfile = {
  avatar_url: null,
  behavior_style: "stubborn",
  created_at: "2026-07-07T00:00:00Z",
  difficulty: "hard",
  id: "550e8400-e29b-41d4-a716-446655440001",
  is_active: true,
  name: "Gimli",
  updated_at: "2026-07-07T00:00:00Z",
};
const bilbo: BotProfile = {
  ...gimli,
  behavior_style: "balanced",
  difficulty: "normal",
  id: "550e8400-e29b-41d4-a716-446655440002",
  name: "Bilbo",
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

async function renderDashboard(botProfiles: BotProfile[]) {
  fetchMock.mockResolvedValueOnce(Response.json({ bot_profiles: botProfiles }));
  render(<BotProfileDashboard />);
  await waitFor(() =>
    expect(screen.queryByText("Loading bot profiles…")).not.toBeInTheDocument(),
  );
  return userEvent.setup();
}

function lastRequest() {
  const [url, init] = fetchMock.mock.lastCall!;
  return {
    body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    method: init?.method,
    url,
  };
}

it("loads the bots", async () => {
  await renderDashboard([gimli]);

  expect(screen.getByText("Gimli")).toBeInTheDocument();
  expect(screen.getByText("stubborn")).toBeInTheDocument();
});

it("says when there are no bots", async () => {
  await renderDashboard([]);

  expect(
    screen.getByText("No bot profiles have been created yet."),
  ).toBeInTheDocument();
});

it("says when loading failed", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 502 }));
  render(<BotProfileDashboard />);

  expect(
    await screen.findByText(/Bot profiles could not be loaded/),
  ).toBeInTheDocument();
});

it("creates a bot and lists it by name", async () => {
  const user = await renderDashboard([gimli]);
  await user.click(screen.getByRole("button", { name: "Create bot" }));
  await user.type(screen.getByLabelText("Name"), " Bilbo ");
  fetchMock.mockResolvedValueOnce(
    Response.json({ bot_profile: bilbo }, { status: 201 }),
  );
  await user.click(screen.getAllByRole("button", { name: "Create bot" })[1]);

  expect(await screen.findByText("Bilbo")).toBeInTheDocument();
  expect(lastRequest()).toEqual({
    body: {
      avatar_url: null,
      behavior_style: "balanced",
      difficulty: "normal",
      is_active: true,
      name: "Bilbo",
    },
    method: "POST",
    url: "/api/admin/bot-profiles",
  });
  expect(
    screen
      .getAllByRole("button", { name: /^Edit/ })
      .map((button) => button.getAttribute("aria-label")),
  ).toEqual(["Edit Bilbo", "Edit Gimli"]);
  expect(screen.queryByText("Create bot profile")).not.toBeInTheDocument();
});

it("edits a bot", async () => {
  const user = await renderDashboard([gimli]);
  await user.click(screen.getByRole("button", { name: "Edit Gimli" }));
  expect(screen.getByLabelText("Difficulty")).toHaveValue("hard");
  await user.selectOptions(screen.getByLabelText("Difficulty"), "easy");
  await user.click(screen.getByRole("checkbox"));
  fetchMock.mockResolvedValueOnce(
    Response.json({
      bot_profile: { ...gimli, difficulty: "easy", is_active: false },
    }),
  );
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  expect(await screen.findByText("Inactive")).toBeInTheDocument();
  expect(lastRequest()).toMatchObject({
    body: { difficulty: "easy", is_active: false, name: "Gimli" },
    method: "PATCH",
    url: `/api/admin/bot-profiles/${gimli.id}`,
  });
});

it("deletes a bot only after confirmation", async () => {
  const user = await renderDashboard([gimli]);
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
  const deleteButton = screen.getByRole("button", { name: "Delete Gimli" });

  await user.click(deleteButton);
  expect(fetchMock).toHaveBeenCalledOnce();

  confirm.mockReturnValueOnce(true);
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await user.click(deleteButton);

  await waitFor(() =>
    expect(screen.queryByText("Gimli")).not.toBeInTheDocument(),
  );
  expect(lastRequest()).toMatchObject({
    method: "DELETE",
    url: `/api/admin/bot-profiles/${gimli.id}`,
  });
});

it("keeps the form and shows the reason when saving is refused", async () => {
  const user = await renderDashboard([]);
  await user.click(screen.getByRole("button", { name: "Create bot" }));
  const submit = screen.getAllByRole("button", { name: "Create bot" })[1];

  await user.click(submit);
  expect(screen.getByRole("alert")).toHaveTextContent("Name is required");
  expect(fetchMock).toHaveBeenCalledOnce();

  await user.type(screen.getByLabelText("Name"), "Gimli");
  fetchMock.mockResolvedValueOnce(
    Response.json(
      { code: "conflict", message: "name is already in use", status: 409 },
      { status: 409 },
    ),
  );
  await user.click(submit);
  expect(await screen.findByText("name is already in use")).toBeInTheDocument();
  expect(screen.getByLabelText("Name")).toHaveValue("Gimli");

  fetchMock.mockRejectedValueOnce(new TypeError("network"));
  await user.click(submit);
  expect(
    await screen.findByText(
      "The bot profile service is temporarily unavailable.",
    ),
  ).toBeInTheDocument();
  expect(submit).toBeEnabled();
});

it("keeps a bot that could not be deleted", async () => {
  const user = await renderDashboard([gimli]);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 500 }));

  await user.click(screen.getByRole("button", { name: "Delete Gimli" }));

  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.getByText("Gimli")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Delete Gimli" })).toBeEnabled();
});
