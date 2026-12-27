// Switches an administrator can set while the site is running.
//
// They are kept in the database, so that they outlive a restart and a new version, and are read
// from it every time: two processes that overlap during a deployment always agree. Every change
// goes to the audit log together with the setting itself.

function createSettings({ db, nowIso, id }) {
  const one = db.prepare("SELECT value FROM site_settings WHERE name = ?");

  function get(name, fallback) {
    const row = one.get(name);
    return row ? JSON.parse(row.value) : fallback;
  }

  function set(name, value, { adminId, action }) {
    const now = nowIso();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT INTO site_settings (name, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by")
        .run(name, JSON.stringify(value), now, adminId);
      db.prepare("INSERT INTO audit_logs (id, actor_type, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, 'admin', ?, ?, 'site_setting', ?, ?, ?)")
        .run(id("aud"), adminId, action, name, JSON.stringify({ value }), now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return { get, set };
}

module.exports = { createSettings };
