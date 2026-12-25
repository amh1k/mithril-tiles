import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  apiErrorMessage,
  normalizeBackendError,
  normalizeValidationError,
} from "./errors";

describe("normalizeBackendError", () => {
  it("normalizes backend validation errors", async () => {
    const response = Response.json(
      {
        error: {
          email: "must be a valid email address",
        },
      },
      { status: 422 },
    );

    await expect(normalizeBackendError(response)).resolves.toEqual({
      status: 422,
      code: "validation_failed",
      message: "One or more fields are invalid.",
      fieldErrors: {
        email: "must be a valid email address",
      },
    });
  });
});

describe("messages from the backend", () => {
  const messageFor = async (status: number, error: unknown) =>
    (await normalizeBackendError(Response.json({ error }, { status }))).message;

  it.each([
    [429, "you have too many open rooms; leave one or try again in a minute", "room_limit", "You have too many open rooms. Leave one or try again in a minute."],
    [503, "there is no space for another room right now; try again later", "server_full", "There is no space for another room right now. Try again later."],
    [503, "the server is restarting; try again in a moment", "server_restarting", "The server is restarting. Try again in a moment."],
    [504, "the room took too long to respond; check its state before trying again", "server_error", "The room took too long to respond. Check its state before trying again."],
  ])("explains the known refusal %i %s", async (status, error, code, message) => {
    await expect(
      normalizeBackendError(Response.json({ error }, { status })),
    ).resolves.toEqual({ code, message, status });
  });

  it.each([500, 502, 503, 504])("hides the text of error %i", async (status) => {
    const error = "dial tcp 10.0.0.1:5432: connection refused";

    await expect(messageFor(status, error)).resolves.toBe(
      "The server encountered an unexpected error.",
    );
  });

  it("does not take a known text from another status", async () => {
    await expect(
      messageFor(500, "the server is restarting; try again in a moment"),
    ).resolves.toBe("The server encountered an unexpected error.");
  });

  it("passes on one bounded line of text", async () => {
    await expect(messageFor(409, " room\n\tis\u0000 full ")).resolves.toBe(
      "room is full",
    );
    await expect(messageFor(409, "x".repeat(201))).resolves.toBe(
      "The request conflicts with the current state.",
    );
    await expect(messageFor(409, "\n")).resolves.toBe(
      "The request conflicts with the current state.",
    );
  });
});

describe("normalizeValidationError", () => {
  it("keeps the first validation message for each field", () => {
    const result = z
      .object({
        display_name: z.string().min(3).regex(/^player/),
      })
      .safeParse({ display_name: "" });

    expect(result.success).toBe(false);

    if (result.success) {
      return;
    }

    expect(normalizeValidationError(result.error)).toEqual({
      status: 422,
      code: "validation_failed",
      message: "One or more fields are invalid.",
      fieldErrors: {
        display_name: "Too small: expected string to have >=3 characters",
      },
    });
  });
});

describe("apiErrorMessage", () => {
  it.each([403, 404, 409, 422, 429])(
    "keeps the backend's own message for status %i",
    async (status) => {
      const normalized = await normalizeBackendError(
        Response.json({ error: "the reason" }, { status }),
      );

      expect(normalized.status).toBe(status);
      expect(apiErrorMessage(normalized, "fallback")).toBe("the reason");
    },
  );

  it("shows field errors instead of the generic validation message", async () => {
    const normalized = await normalizeBackendError(
      Response.json(
        { error: { word_pack_id: "must contain at least one word" } },
        { status: 422 },
      ),
    );

    expect(apiErrorMessage(normalized, "fallback")).toBe(
      "word pack id: must contain at least one word",
    );
  });

  it("uses the fallback for an unrecognised body", () => {
    expect(apiErrorMessage(undefined, "fallback")).toBe("fallback");
  });
});
