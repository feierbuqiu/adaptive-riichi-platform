// Before a release: does the new question bank go with the database it is going to meet?
//
//   DB_PATH=... ARENA_BANK_ROOT=... node scripts/arena-bank-check.mjs            changes nothing
//   DB_PATH=... node scripts/arena-bank-check.mjs points data/before.json          writes everybody's points down, and what they have played
//   DB_PATH=... node scripts/arena-bank-check.mjs points data/before.json compare  ... and later says whose points have changed
//
//   DB_PATH=... node scripts/arena-bank-check.mjs facts > data/facts.json          everything that has been played, from a copy made before the switch
//   DB_PATH=... node scripts/arena-bank-check.mjs kept < data/facts.json           ... is it all still there after the switch? People may have played on in between
//
// These files hold the answers of players. git ignores app/data; do not keep them anywhere else in the repository.
//
// Points may change with the formula. What was played may not: every answer, what it got, what the
// machine team got, passes, the score and the result of every round are compared one by one.
//
// Exits with 1 if a question somebody has answered or is playing is missing (his points would
// change and his round could not be opened any more), or if a live round would be void because the
// machine team's answers or the questions themselves are different (set ALLOW_VOID=1 if that is meant),
// or if anything that was played has changed.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

const core = createRequire(import.meta.url)("../public/arena-core.js"), sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const db = new DatabaseSync(process.env.DB_PATH, { readOnly: true }), [what, file, compare] = process.argv.slice(2);
const has = (table) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));

const ANSWER = ["round_id", "seq", "identity_id", "question_id", "answer_json", "points", "machine_points", "swapped", "forfeited", "answered_at"], ROUND = ["id", "identity_id", "mode", "sits", "rooms", "size", "swaps", "order_json", "salt", "seal", "started_at"], RESULT = ["status", "result", "points", "machine_points", "completed_at"];
if (!has("arena_rounds")) console.log(what === "facts" ? JSON.stringify({ answers: [], rounds: [] }) : "no arena in this database yet");
else if (what === "facts") console.log(JSON.stringify({ answers: db.prepare(`SELECT ${ANSWER.join(", ")}, machine_dropped FROM arena_answers`).all(), rounds: db.prepare(`SELECT ${ROUND.concat(RESULT).join(", ")} FROM arena_rounds`).all() }));
else if (what === "kept") {
  const { answers, rounds } = JSON.parse(fs.readFileSync(0, "utf8")), same = (now, was, keys) => Boolean(now) && keys.every((key) => now[key] === was[key]);
  // which question the machine team passed is settled once a round is over; in a live one a later pass may still change it
  const done = new Set(rounds.filter((x) => x.status !== "active").map((x) => x.id)), answer = db.prepare(`SELECT ${ANSWER.join(", ")}, machine_dropped FROM arena_answers WHERE round_id = ? AND seq = ?`), round = db.prepare(`SELECT ${ROUND.concat(RESULT).join(", ")} FROM arena_rounds WHERE id = ?`);
  const badAnswers = answers.filter((x) => !same(answer.get(x.round_id, x.seq), x, done.has(x.round_id) ? ANSWER.concat("machine_dropped") : ANSWER)), badRounds = rounds.filter((x) => !same(round.get(x.id), x, x.status === "active" ? ROUND : ROUND.concat(RESULT))); // a live round may have gone on
  console.log(`played before the switch: ${answers.length} answers, ${rounds.length} rounds; ${badAnswers.length + badRounds.length ? `CHANGED: ${badAnswers.length} answers, ${badRounds.length} rounds` : "all of them unchanged"}`);
  if (badAnswers.length + badRounds.length) process.exitCode = 1;
}
else if (what === "points") {
  // An older state has a "mu", and its points were 2000 times the level.
  const pointsOf = (x) => ("mu" in JSON.parse(x.state) ? Math.max(0, Math.round(2000 * x.skill)) : core.pointsOf(x.skill));
  const answers = db.prepare("SELECT round_id, seq, question_id, answer_json, points, machine_points, swapped, machine_dropped, forfeited, answered_at FROM arena_answers WHERE identity_id = ? ORDER BY round_id, seq");
  const rounds = db.prepare("SELECT id, mode, sits, rooms, size, swaps, order_json, seal, status, result, points, machine_points, started_at, completed_at FROM arena_rounds WHERE identity_id = ? ORDER BY id");
  const now = db.prepare("SELECT number, identity_id, skill, state, answered, won, drawn, lost, resigned FROM arena_players ORDER BY number").all().map((x) => {
    const said = answers.all(x.identity_id), played = rounds.all(x.identity_id);
    return { number: Number(x.number), points: pointsOf(x), counted: Number(x.answered), answers: said.length, rounds: played.length, facts: sha(JSON.stringify([said, played, x.won, x.drawn, x.lost, x.resigned])) };
  });
  if (!compare) fs.writeFileSync(file, JSON.stringify(now));
  else {
    const old = new Map(JSON.parse(fs.readFileSync(file, "utf8")).map((x) => [x.number, x])), both = now.filter((x) => old.has(x.number)), moved = both.filter((x) => old.get(x.number).points !== x.points || old.get(x.number).counted !== x.counted);
    const broken = [...old.keys()].filter((number) => old.get(number).facts !== now.find((x) => x.number === number)?.facts);
    console.log(`${now.length} players, ${both.reduce((n, x) => n + x.answers, 0)} answers, ${both.reduce((n, x) => n + x.rounds, 0)} rounds: ${broken.length ? "CHANGED" : "exactly as they were played"}; ${moved.length} players have other points`);
    for (const x of moved.sort((a, b) => b.points - a.points).slice(0, 30)) console.log(`  number ${x.number}: ${old.get(x.number).points} -> ${x.points} points, ${old.get(x.number).counted} -> ${x.counted} answers count`);
    if (broken.length) { console.error("what was played has changed, numbers", broken.slice(0, 10).join(", ")); process.exitCode = 1; }
    // What the board says about everybody, against the answers themselves: how many, and the share right. Old questions and passed ones are not in it.
    const said = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(a.points * 1.0 / CASE WHEN a.mode = 'multi' THEN 10 ELSE 1 END), 0) AS got FROM arena_answers a JOIN arena_rounds r ON r.id = a.round_id WHERE a.identity_id = ? AND a.swapped = 0 AND a.forfeited = 0 AND a.counted <> 0 AND r.gain IS NOT NULL AND a.mode IN (SELECT value FROM json_each('" + JSON.stringify(core.SCORED) + "'))"), ladder = core.makeLadder();
    const wrong = db.prepare("SELECT number, identity_id, answered, state FROM arena_players WHERE number > 0").all().filter((x) => { const { n, got } = said.get(x.identity_id), told = ladder.proof(JSON.parse(x.state)); return Number(n) !== told.n || Number(n) !== Number(x.answered) || Math.abs(told.got - (n ? got / n : 0)) > 0.001; });
    console.log(wrong.length ? `the board does not agree with the answers, numbers ${wrong.map((x) => x.number).join(", ")}` : "how many everybody has answered and the share right agree with the answers themselves");
    if (wrong.length) process.exitCode = 1;
  }
} else {
  const bank = new DatabaseSync(path.join(process.env.ARENA_BANK_ROOT, "arena-bank.sqlite"), { readOnly: true }), one = bank.prepare("SELECT q, a, k FROM items WHERE id = ?"), cache = new Map();
  const get = (id) => { if (!cache.has(id)) { const row = one.get(id); if (row) { const { id: _, ...q } = JSON.parse(row.q); cache.set(id, { print: sha(JSON.stringify(q)), a: JSON.parse(row.a), k: JSON.parse(row.k) }); } else cache.set(id, null); } return cache.get(id); };
  const live = db.prepare("SELECT order_json, salt, seal FROM arena_rounds WHERE status = 'active'").all().map((x) => ({ ...x, order: JSON.parse(x.order_json) }));
  const needed = new Set([...db.prepare("SELECT DISTINCT question_id AS id FROM arena_answers").all().map((x) => x.id), ...live.flatMap((x) => x.order)]), lost = [...needed].filter((id) => !get(id));
  // the same seal as in src/arena.js: print, answer, place in the order of confidence, grain
  const broken = live.filter(({ order, salt, seal }) => {
    const items = order.map(get);
    if (items.some((x) => !x)) return true;
    return ["high", "sure"].every((by) => { // by the chance the page tells, or by the earlier estimate `sure`
      const rank = [];
      items.map((_, seq) => seq).sort((a, b) => items[a].k[by] - items[b].k[by] || a - b).forEach((seq, place) => { rank[seq] = place; });
      return core.sealOf(sha, items.map((item, seq) => core.leaf(sha, item.print, core.machineAnswer(item), rank[seq], sha(`${salt}|${seq}`)))) !== seal;
    });
  });
  console.log(`${needed.size} questions in use, ${lost.length} missing; ${live.length} live rounds, ${broken.length} would be void`);
  if (lost.length || (broken.length && process.env.ALLOW_VOID !== "1")) { console.error("this bank does not go with this database", lost.slice(0, 5)); process.exitCode = 1; }
}
