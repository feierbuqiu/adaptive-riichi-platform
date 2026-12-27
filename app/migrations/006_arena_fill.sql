-- 006_arena_fill.sql — rounds no longer fix how many tiles are picked per question
-- (fill-in replaced pick-N-of-eight). arena_answers.picks keeps the number of tiles picked.

ALTER TABLE arena_rounds DROP COLUMN picks;
