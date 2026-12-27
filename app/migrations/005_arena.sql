-- 005_arena.sql — human-vs-machine reading arena. Owned by src/arena.js.
-- Additive only: no existing table is touched.

CREATE TABLE IF NOT EXISTS arena_rounds (
  id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL,
  bank_version TEXT NOT NULL,
  mode TEXT NOT NULL,
  sits TEXT NOT NULL,
  rooms TEXT NOT NULL,
  picks INTEGER NOT NULL,
  swaps INTEGER NOT NULL,
  size INTEGER NOT NULL,
  order_json TEXT NOT NULL,
  salt TEXT NOT NULL,
  seal TEXT NOT NULL,
  status TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  machine_points INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_arena_rounds_identity ON arena_rounds (identity_id, status);

CREATE TABLE IF NOT EXISTS arena_answers (
  round_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  identity_id TEXT NOT NULL,
  bank_version TEXT NOT NULL,
  question_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  sit TEXT NOT NULL,
  room TEXT NOT NULL,
  picks INTEGER NOT NULL,
  answer_json TEXT NOT NULL,
  points INTEGER NOT NULL,
  machine_points INTEGER NOT NULL,
  swapped INTEGER NOT NULL DEFAULT 0,
  machine_dropped INTEGER NOT NULL DEFAULT 0,
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  answered_at TEXT NOT NULL,
  PRIMARY KEY (round_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_arena_answers_identity ON arena_answers (identity_id, mode);
