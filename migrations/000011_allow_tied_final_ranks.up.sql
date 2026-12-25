-- Players with equal points share a rank (1, 1, 3). The unique index on
-- (game_id, participant_id) still serves the lookup by game.
ALTER TABLE game_final_scores
    DROP CONSTRAINT game_final_scores_game_rank_key;
