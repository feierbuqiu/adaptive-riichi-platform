-- 011_arena_desk.sql — the site owner's page asks for the latest answers and rounds every few seconds.

CREATE INDEX IF NOT EXISTS idx_arena_answers_time ON arena_answers (answered_at);
CREATE INDEX IF NOT EXISTS idx_arena_rounds_time ON arena_rounds (started_at);
CREATE INDEX IF NOT EXISTS idx_arena_rounds_done ON arena_rounds (completed_at);
