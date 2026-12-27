-- 013_site_settings.sql — switches set in the admin pages while the site is running.
-- A switch that has never been touched has no row and keeps its default.

CREATE TABLE IF NOT EXISTS site_settings (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL,      -- JSON
  updated_at TEXT NOT NULL,
  updated_by TEXT           -- admin_users.id
) WITHOUT ROWID;
