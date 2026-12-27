-- 008_arena_expected.sql — how good the chosen answer was, whatever came of it, what a player
-- of this level usually chooses, and which rules the stored points were worked out with.

-- Both are shares of the full points, 0 to 1. NULL: passed, given up, or the bank does not
-- know the question any more.
ALTER TABLE arena_answers ADD COLUMN chance REAL;
ALTER TABLE arena_answers ADD COLUMN expected REAL;

-- 'rules': a hash of the formula's constants and of every question's difficulty. When it does
-- not match at start-up, all points are worked out again from the stored answers.
CREATE TABLE IF NOT EXISTS arena_meta (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
