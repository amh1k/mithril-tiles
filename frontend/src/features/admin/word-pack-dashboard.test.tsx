import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { WordPackDashboard } from "@/features/admin/word-pack-dashboard";
import type { WordPack } from "@/features/rooms/word-pack";

const fetchMock = vi.fn<typeof fetch>();

const fantasy: WordPack = {
  created_at: "2026-07-07T00:00:00Z",
  description: "Fantasy words",
  id: "550e8400-e29b-41d4-a716-446655440001",
  is_active: true,
  name: "Fantasy",
  slug: "fantasy",
  updated_at: "2026-07-07T00:00:00Z",
};
const animals: WordPack = {
  ...fantasy,
  description: "",
  id: "550e8400-e29b-41d4-a716-446655440002",
  name: "Animals",
  slug: "animals",
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function renderDashboard(wordPacks: WordPack[]) {
  render(<WordPackDashboard initialWordPacks={wordPacks} />);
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

it("shows the loaded packs", () => {
  renderDashboard([fantasy, animals]);

  expect(screen.getByText("Fantasy words")).toBeInTheDocument();
  expect(screen.getByText("/animals")).toBeInTheDocument();
  expect(
    screen.getByText("No description has been recorded."),
  ).toBeInTheDocument();
});

it("says when there are no packs and offers no word form", () => {
  renderDashboard([]);

  expect(
    screen.getByText("No word packs have been created yet."),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add word" })).toBeDisabled();
});

it("creates a pack", async () => {
  const user = renderDashboard([fantasy]);
  await user.click(screen.getByRole("button", { name: "Create word pack" }));
  await user.type(screen.getByLabelText("Name"), "Animals");
  await user.type(screen.getByLabelText("Slug"), "animals");
  fetchMock.mockResolvedValueOnce(
    Response.json({ word_pack: animals }, { status: 201 }),
  );
  await user.click(screen.getByRole("button", { name: "Create pack" }));

  expect(await screen.findByText("Animals")).toBeInTheDocument();
  expect(lastRequest()).toEqual({
    body: { description: "", is_active: true, name: "Animals", slug: "animals" },
    method: "POST",
    url: "/api/admin/word-packs",
  });
  expect(
    screen.queryByRole("button", { name: "Create pack" }),
  ).not.toBeInTheDocument();
});

it("edits a pack", async () => {
  const user = renderDashboard([fantasy, animals]);
  await user.click(screen.getByRole("button", { name: "Edit Fantasy" }));
  expect(screen.getByLabelText("Description")).toHaveValue("Fantasy words");
  await user.clear(screen.getByLabelText("Name"));
  await user.type(screen.getByLabelText("Name"), "Legends");
  fetchMock.mockResolvedValueOnce(
    Response.json({ word_pack: { ...fantasy, name: "Legends" } }),
  );
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  expect(await screen.findByText("Legends")).toBeInTheDocument();
  expect(screen.queryByText("Fantasy")).not.toBeInTheDocument();
  expect(screen.getByText("Animals")).toBeInTheDocument();
  expect(lastRequest()).toMatchObject({
    body: { name: "Legends", slug: "fantasy" },
    method: "PATCH",
    url: `/api/admin/word-packs/${fantasy.id}`,
  });
});

it("deletes a pack only after confirmation", async () => {
  const user = renderDashboard([fantasy]);
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
  const deleteButton = screen.getByRole("button", { name: "Delete Fantasy" });

  await user.click(deleteButton);
  expect(fetchMock).not.toHaveBeenCalled();

  confirm.mockReturnValueOnce(true);
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await user.click(deleteButton);

  await waitFor(() =>
    expect(screen.queryByText("Fantasy")).not.toBeInTheDocument(),
  );
  expect(lastRequest()).toMatchObject({
    method: "DELETE",
    url: `/api/admin/word-packs/${fantasy.id}`,
  });
});

it("adds a word to the chosen pack", async () => {
  const user = renderDashboard([fantasy, animals]);
  await user.click(screen.getByRole("button", { name: "Add word" }));
  const form = screen.getByLabelText("Word").closest("form")!;
  await user.selectOptions(screen.getByLabelText("Word pack"), animals.id);
  await user.type(screen.getByLabelText("Word"), " otter ");
  await user.selectOptions(screen.getByLabelText("Difficulty"), "hard");
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 201 }));
  await user.click(within(form).getByRole("button", { name: "Add word" }));

  await waitFor(() => expect(form).not.toBeInTheDocument());
  expect(lastRequest()).toEqual({
    body: { difficulty: "hard", text: "otter" },
    method: "POST",
    url: `/api/admin/word-packs/${animals.id}/words`,
  });
});

it("keeps the form and shows the reason when saving is refused", async () => {
  const user = renderDashboard([]);
  await user.click(screen.getByRole("button", { name: "Create word pack" }));
  await user.type(screen.getByLabelText("Name"), "Animals");
  await user.type(screen.getByLabelText("Slug"), "Not a slug");
  const submit = screen.getByRole("button", { name: "Create pack" });

  await user.click(submit);
  expect(screen.getByRole("alert")).toHaveTextContent("Use lowercase letters");
  expect(fetchMock).not.toHaveBeenCalled();

  await user.clear(screen.getByLabelText("Slug"));
  await user.type(screen.getByLabelText("Slug"), "animals");
  fetchMock.mockResolvedValueOnce(
    Response.json(
      { code: "conflict", message: "slug is already in use", status: 409 },
      { status: 409 },
    ),
  );
  await user.click(submit);
  expect(await screen.findByText("slug is already in use")).toBeInTheDocument();
  expect(screen.getByLabelText("Slug")).toHaveValue("animals");

  fetchMock.mockRejectedValueOnce(new TypeError("network"));
  await user.click(submit);
  expect(
    await screen.findByText(
      "The word pack service is temporarily unavailable.",
    ),
  ).toBeInTheDocument();
  expect(submit).toBeEnabled();
});

it("keeps a pack that could not be deleted", async () => {
  const user = renderDashboard([fantasy]);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 500 }));

  await user.click(screen.getByRole("button", { name: "Delete Fantasy" }));

  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.getByText("Fantasy")).toBeInTheDocument();
});
