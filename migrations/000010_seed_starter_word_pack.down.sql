-- Keep the pack if a game used it, because game history refers to it.
DELETE FROM word_packs
WHERE id = '6d1c7a52-0b4e-4f5e-9a39-5b1f0c8e2d10'
    AND NOT EXISTS (
        SELECT 1 FROM games WHERE games.word_pack_id = word_packs.id
    );
