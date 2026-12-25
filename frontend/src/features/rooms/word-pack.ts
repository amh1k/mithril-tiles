import { z } from "zod";

export const wordPackSchema = z.object({
  created_at: z.iso.datetime({ offset: true }),
  description: z.string(),
  id: z.uuid(),
  is_active: z.boolean(),
  name: z.string(),
  slug: z.string(),
  updated_at: z.iso.datetime({ offset: true }),
  word_count: z.number().int().nonnegative().optional(),
});

// Older backends encode an empty list as null.
const wordPackListSchema = z
  .array(wordPackSchema)
  .nullable()
  .transform((wordPacks) => wordPacks ?? []);

export const wordPackResponseSchema = z.object({
  word_pack: wordPackSchema,
});

export const wordPacksResponseSchema = z.object({
  word_packs: wordPackListSchema,
});

export const backendWordPacksResponseSchema = z
  .union([
    wordPacksResponseSchema,
    z.object({
      "word-packs": wordPackListSchema,
    }),
  ])
  .transform((response) => ({
    word_packs:
      "word_packs" in response ? response.word_packs : response["word-packs"],
  }));

export type WordPack = z.infer<typeof wordPackSchema>;
export type WordPacksResponse = z.infer<typeof wordPacksResponseSchema>;

/** Packs a host may start a game with. An unknown word count is allowed. */
export function playableWordPacks(wordPacks: WordPack[]): WordPack[] {
  return wordPacks.filter((pack) => pack.is_active && pack.word_count !== 0);
}
