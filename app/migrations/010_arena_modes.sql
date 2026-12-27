-- 010_arena_modes.sql — what is read and how it is answered are chosen apart from each other.
-- A round of one kind of question keeps that kind in `mode`. A round of several kinds is 'mix',
-- with the kinds in `modes`, separated by commas; `modes` is empty when it was all of them.

ALTER TABLE arena_rounds ADD COLUMN modes TEXT NOT NULL DEFAULT '';
