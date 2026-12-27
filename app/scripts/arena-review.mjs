// What the owner of the reading arena looks at, and how to decide about an account, without a
// browser. The admin pages of the site show and do the same, names included.
//   DB_PATH=... node scripts/arena-review.mjs                 the strongest accounts, and every decision made so far
//   DB_PATH=... node scripts/arena-review.mjs clear 137       put number 137 back on the board for good
//   DB_PATH=... node scripts/arena-review.mjs hide 137        take number 137 off the board
//   DB_PATH=... node scripts/arena-review.mjs auto 137        leave it to the automatic check again
//   DB_PATH=... node scripts/arena-review.mjs split 137       number 137 is somebody else, not a second account of another player
// With ARENA_BANK_ROOT=... as well:
//   ... node scripts/arena-review.mjs stock                   how many questions of each kind nobody has seen yet
//   ... node scripts/arena-review.mjs beaten [data/beaten.json]  where people were right and the machine team was not; the file gets the questions, with their answers
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

const require = createRequire(import.meta.url);
const { pointsOf } = require("../public/arena-core.js");
const { DECISIONS, beatenList, decide } = require("../src/arena-admin.js");
const [action = "list", what] = process.argv.slice(2);
if (!process.env.DB_PATH) throw new Error("DB_PATH is required");
const db = new DatabaseSync(process.env.DB_PATH);
const openBank = () => {
  if (!process.env.ARENA_BANK_ROOT) throw new Error("ARENA_BANK_ROOT is required");
  return new DatabaseSync(path.join(process.env.ARENA_BANK_ROOT, "arena-bank.sqlite"), { readOnly: true });
};

if (action === "list") {
  const rows = db.prepare(`
    SELECT p.*, (SELECT ROUND(AVG(a.elapsed_ms) / 1000.0, 1) FROM arena_answers a WHERE a.identity_id = p.identity_id AND a.swapped = 0 AND a.forfeited = 0) AS seconds
    FROM arena_players p WHERE p.number > 0 AND p.answered > 0 ORDER BY p.review IS NULL, p.skill DESC LIMIT 60
  `).all();
  console.table(rows.map((row) => ({ number: row.number, points: pointsOf(row.skill), answered: row.answered, "seconds a question": row.seconds, "off the board": row.review === "auto" ? "automatic" : row.review === "hide" ? "your decision" : "", cleared: row.review === "clear" ? "yes" : "", "same person as": row.person === row.number ? "" : row.person })));
} else if ((action === "split" || Object.hasOwn(DECISIONS, action)) && /^\d+$/.test(what || "") && Number(what) > 0) {
  // the same function as the admin pages, so it is in the audit log too
  const done = decide({ db, id: (prefix) => `${prefix}_${crypto.randomBytes(12).toString("hex")}`, nowIso: () => new Date().toISOString(), actor: "arena-review.mjs" }, Number(what), action);
  console.log(done ? `number ${what}: ${action}` : `no player ${what}`);
} else if (action === "stock") {
  // a question asked again under a new number has been dealt if either of its numbers has
  const store = openBank(), roots = new Map(store.prepare("SELECT 1 FROM sqlite_master WHERE name = 'roots'").get() ? store.prepare("SELECT id, root FROM roots").all().map((row) => [row.id, row.root]) : []), rootOf = (id) => roots.get(id) || id;
  const dealt = new Set(db.prepare("SELECT question_id FROM arena_dealt WHERE times > 0").all().map((row) => rootOf(row.question_id)));
  const cells = {};
  for (const { id, cell } of store.prepare("SELECT id, cell FROM items WHERE kept = 1").all()) {
    const count = (cells[cell] ||= { questions: 0, "never dealt": 0 });
    count.questions += 1;
    count["never dealt"] += dealt.has(rootOf(id)) ? 0 : 1;
  }
  console.table(cells);
} else if (action === "beaten") {
  const one = openBank().prepare("SELECT q, a FROM items WHERE id = ?");
  const list = beatenList(db, (id) => { const item = one.get(id); return item && { q: JSON.parse(item.q), a: JSON.parse(item.a) }; });
  const kinds = {};
  for (const { question } of list) (kinds[`${question.mode} ${question.sit}`] ||= { questions: 0 }).questions += 1;
  console.table(kinds);
  if (what) {
    fs.writeFileSync(what, JSON.stringify(list, null, 1));
    console.log(`${list.length} questions written to ${what}`);
  }
} else throw new Error("usage: arena-review.mjs [list | clear N | hide N | auto N | split N | stock | beaten [file.json]]");
