-- 007_arena_board.sql — results, the ladder and the players' numbers for the reading arena.
-- Rounds from before this file keep gain NULL: they never count and are never listed.

UPDATE arena_rounds SET status = 'void' WHERE status = 'active';

ALTER TABLE arena_rounds ADD COLUMN gain INTEGER;         -- ladder points won or lost in this round so far
ALTER TABLE arena_rounds ADD COLUMN result TEXT;          -- win, draw, loss, resigned; NULL while live or void
ALTER TABLE arena_rounds ADD COLUMN issued_at TEXT;       -- when the current question was handed out
ALTER TABLE arena_rounds ADD COLUMN net_key TEXT;         -- keyed hash of the client address, for the daily cap

ALTER TABLE arena_answers ADD COLUMN gain INTEGER NOT NULL DEFAULT 0;       -- ladder points for this question
ALTER TABLE arena_answers ADD COLUMN forfeited INTEGER NOT NULL DEFAULT 0;  -- the question a player resigned on
ALTER TABLE arena_answers ADD COLUMN counted INTEGER NOT NULL DEFAULT 1;    -- 0: somebody else had been dealt this question, so it moved nothing

-- The database itself refuses a second live round for the same player.
CREATE UNIQUE INDEX IF NOT EXISTS idx_arena_rounds_live ON arena_rounds (identity_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_arena_rounds_net ON arena_rounds (net_key, started_at);

-- One row per player: a fixed number, the
-- ladder and the tally of rounds. Number 0 is the machine team.
CREATE TABLE IF NOT EXISTS arena_players (
  number INTEGER PRIMARY KEY AUTOINCREMENT,
  identity_id TEXT NOT NULL UNIQUE,
  person INTEGER,                                         -- the lowest number of the same person, decided with the first round
  created_at TEXT NOT NULL,
  skill REAL NOT NULL,                                    -- the level behind the points
  state TEXT NOT NULL,                                    -- levels by kind of question, see makeLadder in public/arena-core.js
  ledger TEXT NOT NULL,                                   -- the account against the machine team, see newLedger there
  beaten INTEGER NOT NULL DEFAULT 0,                      -- after how many questions it was clear that this player reads better than the machine team; 0: it is not
  answered INTEGER NOT NULL DEFAULT 0,                    -- answers that moved the ladder
  won INTEGER NOT NULL DEFAULT 0,
  drawn INTEGER NOT NULL DEFAULT 0,
  lost INTEGER NOT NULL DEFAULT 0,
  resigned INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT,
  review TEXT                                             -- NULL; 'auto': taken off by the check; 'clear' or 'hide': decided by the site owner
);

-- To how many players each question has been dealt. Only the first one plays it for points.
CREATE TABLE IF NOT EXISTS arena_dealt (
  question_id TEXT PRIMARY KEY,
  times INTEGER NOT NULL
) WITHOUT ROWID;
