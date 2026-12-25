-- Gives a fresh install one playable pack. Does nothing if any pack exists. The
-- fixed ID lets the down migration recognise this pack.
WITH starter_pack AS (
    INSERT INTO word_packs (id, name, slug, description)
    SELECT
        '6d1c7a52-0b4e-4f5e-9a39-5b1f0c8e2d10',
        'Starter Pack',
        'starter-pack',
        'Everyday things that are fun to draw.'
    WHERE NOT EXISTS (SELECT 1 FROM word_packs)
    RETURNING id
)
INSERT INTO words (word_pack_id, text, difficulty)
SELECT starter_pack.id, starter_word.text, starter_word.difficulty
FROM starter_pack
CROSS JOIN (
    VALUES
        ('apple', 'easy'),
        ('banana', 'easy'),
        ('balloon', 'easy'),
        ('bird', 'easy'),
        ('boat', 'easy'),
        ('book', 'easy'),
        ('chair', 'easy'),
        ('cloud', 'easy'),
        ('fish', 'easy'),
        ('flower', 'easy'),
        ('house', 'easy'),
        ('ladder', 'easy'),
        ('moon', 'easy'),
        ('pizza', 'easy'),
        ('snowman', 'easy'),
        ('tree', 'easy'),
        ('bicycle', 'medium'),
        ('bridge', 'medium'),
        ('butterfly', 'medium'),
        ('cactus', 'medium'),
        ('camera', 'medium'),
        ('campfire', 'medium'),
        ('candle', 'medium'),
        ('dragon', 'medium'),
        ('elephant', 'medium'),
        ('guitar', 'medium'),
        ('penguin', 'medium'),
        ('pirate', 'medium'),
        ('rainbow', 'medium'),
        ('robot', 'medium'),
        ('rocket', 'medium'),
        ('sandwich', 'medium'),
        ('turtle', 'medium'),
        ('umbrella', 'medium'),
        ('volcano', 'medium'),
        ('windmill', 'medium'),
        ('castle', 'hard'),
        ('lighthouse', 'hard'),
        ('octopus', 'hard'),
        ('treasure', 'hard')
) AS starter_word (text, difficulty);
