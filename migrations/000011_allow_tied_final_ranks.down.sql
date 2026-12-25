-- Give tied players different ranks, in the order in which they are listed,
-- before ranks become unique again. The winners stay as they are.
UPDATE game_final_scores AS score
SET final_rank = renumbered.new_rank
FROM (
    SELECT
        id,
        row_number() OVER (
            PARTITION BY game_id
            ORDER BY final_rank, participant_id
        ) AS new_rank
    FROM game_final_scores
) AS renumbered
WHERE renumbered.id = score.id
    AND renumbered.new_rank <> score.final_rank;

ALTER TABLE game_final_scores
    ADD CONSTRAINT game_final_scores_game_rank_key
    UNIQUE (game_id, final_rank);
