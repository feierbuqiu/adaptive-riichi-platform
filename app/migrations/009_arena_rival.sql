-- 009_arena_rival.sql — the machine team starts where the player starts.
-- For every player it keeps an account of its own: same start, same questions, same formula.

ALTER TABLE arena_players ADD COLUMN rival TEXT;          -- the machine team's levels on this player's questions; NULL: not started
