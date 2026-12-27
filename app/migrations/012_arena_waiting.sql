-- 012_arena_waiting.sql — the next question is handed out when the player asks for it, and
-- why a round was lost is written down.

ALTER TABLE arena_rounds ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0;  -- 1: the last answer has been told, the next question has not been asked for yet: nobody has seen it
ALTER TABLE arena_rounds ADD COLUMN late INTEGER;                        -- a round that was lost without being played to the end: 1 the time ran out, 0 he gave up. NULL for all others, and for those from before this file until src/arena.js has filled it in

-- Rounds that are open when this runs: whether anybody has looked at the question on the table cannot be told,
-- so nobody is taken to have. After a pass, and at the beginning of a round, it was on the screen at once.
UPDATE arena_rounds SET waiting = 1
WHERE status = 'active' AND (SELECT a.swapped FROM arena_answers a WHERE a.round_id = arena_rounds.id ORDER BY a.seq DESC LIMIT 1) = 0;
