import { describe, expect, it } from "vitest";

import {
  backendWordPacksResponseSchema,
  playableWordPacks,
  wordPacksResponseSchema,
  type WordPack,
} from "./word-pack";

const pack: WordPack = {
  created_at: "2026-07-07T00:00:00Z",
  description: "",
  id: "550e8400-e29b-41d4-a716-446655440001",
  is_active: true,
  name: "Fantasy Pack",
  slug: "fantasy-pack",
  updated_at: "2026-07-07T00:00:00Z",
};

describe("word pack responses", () => {
  it.each([{ "word-packs": null }, { word_packs: null }, { word_packs: [] }])(
    "reads %j as no packs",
    (body) => {
      expect(backendWordPacksResponseSchema.parse(body)).toEqual({
        word_packs: [],
      });
    },
  );

  it("accepts null from the BFF and still rejects a missing list", () => {
    expect(wordPacksResponseSchema.parse({ word_packs: null })).toEqual({
      word_packs: [],
    });
    expect(backendWordPacksResponseSchema.safeParse({}).success).toBe(false);
  });

  it("keeps the optional word count", () => {
    expect(
      backendWordPacksResponseSchema.parse({
        "word-packs": [pack, { ...pack, word_count: 12 }],
      }).word_packs.map((parsed) => parsed.word_count),
    ).toEqual([undefined, 12]);
  });
});

describe("playableWordPacks", () => {
  it("drops inactive and empty packs but keeps unknown counts", () => {
    const counted = { ...pack, word_count: 1 };

    expect(
      playableWordPacks([
        pack,
        counted,
        { ...pack, word_count: 0 },
        { ...pack, is_active: false },
      ]),
    ).toEqual([pack, counted]);
  });
});
