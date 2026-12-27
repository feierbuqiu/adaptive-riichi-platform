// Makes the question bank of the reading arena out of a text file.
//
//   node scripts/build-arena-bank.mjs <folder with bank.config.json> <folder to write arena-bank.sqlite to>
//
// docs/arena-questions.md describes the questions. Every one is checked before anything is written: a bank with a
// question the page cannot draw, or without a usable chance for every option, is worse than none. What can be
// worked out from the chances is worked out here: how good the best option is, what picking blindly gets, and
// which tiles have no chance at all. The result holds the answers: keep it out of every public directory.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const core = createRequire(import.meta.url)("../public/arena-core.js");
const CODES = new Set([...core.TILES, "0m", "0p", "0s"]), plain = (tile) => (tile[0] === "0" ? `5${tile[1]}` : tile);
// Whatever stands in q and a is sent to the players, so there may be nothing in them but this. `STEPS`: how long each kind of step is.
const FIELDS = { q: ["mode", "sit", "room", "wind", "kyoku", "honba", "sticks", "oya", "scores", "dora", "me", "hand", "ev", "target", "options", "tile"], a: ["hands", "waits", "ron", "far", "right", "machine", "win"], k: ["p", "low", "by"] };
const STEPS = { t: [2, 3], d: [4], r: [2], a: [2], c: [5], p: [5] };
const WAITS = ["four", "single", "multi"], SEVERAL = ["single", "multi", "yaku", "heldfill"]; // SEVERAL: more than one answer can be right

// Everything that is wrong with one question; an empty list means it can be used.
export function faults({ id, q, a, k }, rooms) {
  const out = [], need = (ok, words) => { if (!ok) out.push(words); return ok; }, seat = (x) => Number.isInteger(x) && x >= 0 && x < 4, tiles = (list) => Array.isArray(list) && list.every((x) => CODES.has(x));
  need(typeof id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(id), "id: letters, digits, - and _, at most 40");
  if (!need(q && a && k, "q, a and k are all needed")) return out;
  for (const [name, part] of Object.entries({ q, a, k })) for (const key of Object.keys(part)) need(FIELDS[name].includes(key), `${name}.${key} is not a field of a question`);
  if (!need(core.KINDS.includes(`${q.mode}|${q.sit}`), `there is no kind ${q.mode}|${q.sit}`)) return out;
  need(Object.hasOwn(rooms, q.room), `room ${q.room} is not in bank.config.json`);
  need([q.wind, q.oya, q.me].every(seat) && [1, 2, 3, 4].includes(q.kyoku) && [q.honba, q.sticks].every((x) => Number.isInteger(x) && x >= 0) && Array.isArray(q.scores) && q.scores.length === 4, "wind, kyoku, honba, sticks, oya, scores or me");
  if (!need(CODES.has(q.dora) && tiles(q.hand) && q.hand.length === 13 && Array.isArray(q.ev), "dora, hand (13 tiles) or ev")) return out;
  if (!need(q.ev.every((e) => Array.isArray(e) && STEPS[e[0]]?.includes(e.length) && seat(e[1])), "ev: a step that does not exist")) return out;
  need(q.ev.every((e) => e[0] !== "t" || (e.length === 3) === (e[1] === q.me)), "ev: the tile of a draw belongs to the draws of the answering player, and only to those");
  const others = [1, 2, 3].map((n) => (q.me + n) % 4), about = q.mode === "wall" ? others : q.target;
  if (!need(Array.isArray(q.target) && q.target.length === (q.mode === "wall" ? 0 : q.mode === "who" ? 2 : 1) && q.target.every((x) => others.includes(x)), "target")) return out;
  if (!need(about.every((x) => tiles(a.hands?.[x]) && [a.waits, a.ron].every((y) => tiles(y?.[x])) && Number.isInteger(a.far?.[x])), "hands, waits, ron or far of the player asked about")) return out;
  need(["hands", "waits", "ron", "far"].every((x) => Object.keys(a[x]).every((y) => about.includes(Number(y)))), "hands, waits, ron or far of a player nobody asks about");

  // The table: nobody holds more tiles than he can, and there are four of each, one of them red for the fives.
  const seen = new Map(), see = (tile) => seen.set(tile, (seen.get(tile) || 0) + 1), melds = [0, 0, 0, 0];
  see(q.dora); q.hand.forEach(see);
  for (const [what, who, tile, used] of q.ev) {
    if (what === "t" && tile) see(tile);
    if (what === "d" && who !== q.me) see(tile);
    if (what === "c" || what === "p") { melds[who] += 1; if (who !== q.me) used.forEach(see); }
  }
  for (const x of about) { a.hands[x].forEach(see); need(a.hands[x].length === 13 - 3 * melds[x], `the hand of seat ${x} has ${a.hands[x].length} tiles`); }
  const kinds = new Map(); for (const [tile, n] of seen) kinds.set(plain(tile), (kinds.get(plain(tile)) || 0) + n);
  need([...kinds.values()].every((n) => n <= 4) && ["0m", "0p", "0s"].every((x) => (seen.get(x) || 0) <= 1) && ["5m", "5p", "5s"].every((x) => (seen.get(x) || 0) <= 3), "more than four of a tile");

  // Options, answers and chances.
  if (core.onGrid(q.mode) || core.onDial(q.mode)) need(q.options === undefined, "this kind has no options of its own");
  else if (!need(Array.isArray(q.options) && new Set(q.options).size === q.options.length && q.options.length === ({ who: 2, flush: 2 }[q.mode] || (q.mode === "yaku" ? q.options.length : 4)) && q.options.every((x) => typeof x === "string"), "options: strings, also seats and amounts")) return out;
  if (q.mode === "who") need(q.options.every((x) => q.target.map(String).includes(x)), "options: the two seats of target, as strings");
  if (q.mode.startsWith("value")) need(CODES.has(q.tile), "tile: what he is paid for");
  const open = core.openOf(q), right = [a.right].flat(), picked = [a.machine].flat();
  need(right.length && new Set(right).size === right.length && right.every((x) => open.includes(x)) && Array.isArray(a.right) === SEVERAL.includes(q.mode), "right");
  if (!need(picked.length && new Set(picked).size === picked.length && picked.every((x) => open.includes(x)) && Array.isArray(a.machine) === (q.mode === "multi"), "machine")) return out;
  if (["yaku", "value", "valuefill"].includes(q.mode)) need(Array.isArray(a.win) && a.win.every((x) => CODES.has(x[0]) && Array.isArray(x[1]) && x.length === 5), "win: tile, yaku, han, fu, points");
  if (q.mode === "multi") { if (!need(Array.isArray(k.p) && k.p.length && k.p.every((x) => Array.isArray(x) && tiles(x[0]) && x[0].length && x[1] > 0), "p: a list of [tiles, chance]")) return out; }
  else if (!need(Array.isArray(k.p) && k.p.length === open.length && k.p.every((x) => x >= 0 && x <= 1), `p: one chance for each of the ${open.length} options`)) return out;
  const all = k.p.reduce((n, x) => n + (q.mode === "multi" ? x[1] : x), 0);
  if (!core.several(q) || q.mode === "multi") need(Math.abs(all - 1) < 0.01, `the chances add up to ${all.toFixed(3)}`);
  const { low, high } = levels(q, a, k);
  need(high > 0 && high < 1 && low > 0 && low < high, "the opponent's pick must have a chance better than picking blindly, and below 1");
  need(open.every((x) => core.chanceOf(q, k, q.mode === "multi" ? [x] : x) <= high + 1e-6), "the opponent has not picked its best option");
  return out;
}

// What the points go by: the chance of the best option, of picking blindly, and of somebody who only knows the basics (`low`; blind picking, if the question does not say).
function levels(q, a, k) {
  const open = core.openOf(q), guess = open.reduce((n, x) => n + core.chanceOf(q, k, q.mode === "multi" ? [x] : x), 0) / open.length;
  return { low: k.low ?? guess, high: core.chanceOf(q, k, a.machine), guess };
}

export function build(from, to) {
  const config = JSON.parse(fs.readFileSync(path.join(from, "bank.config.json"), "utf8")), seen = new Set(), bad = [], rows = [];
  if (path.basename(String(config.questions)) !== config.questions) throw new Error("bank.config.json: questions must be the name of a file in the same folder");
  if (!Object.keys(config.rooms || {}).length || !Object.keys(config.rooms).every((x) => /^[A-Za-z0-9]{1,8}$/.test(x))) throw new Error("bank.config.json: the codes of rooms are letters and digits, at most 8");
  let total = 0;
  fs.readFileSync(path.join(from, config.questions), "utf8").split("\n").forEach((line, n) => {
    if (!line.trim()) return;
    total += 1;
    let item; try { item = JSON.parse(line) || {}; } catch { bad.push(`line ${n + 1}: this is not JSON`); return; }
    const wrong = faults(item, config.rooms), { id, q, a, k } = item;
    if (seen.has(id)) wrong.push("this id has been used before");
    seen.add(id);
    if (wrong.length) { bad.push(`line ${n + 1} (${id}): ${wrong.join("; ")}`); return; }
    const full = { ...k, ...levels(q, a, k), by: k.by ?? core.TEAM };
    if (WAITS.slice(1).includes(q.mode)) { const can = new Set(q.mode === "multi" ? k.p.flatMap((x) => x[0]) : core.TILES.filter((_, i) => k.p[i] > 0)); full.safe = core.TILES.filter((x) => !can.has(x)); }
    if (q.mode === "multi") full.whole = true;
    rows.push([id, `${q.mode}|${q.sit}|${q.room}`, JSON.stringify({ ...q, id }), JSON.stringify(a), JSON.stringify(full)]);
  });
  if (bad.length) throw new Error(`${bad.length} of ${total} questions cannot be used:\n${bad.slice(0, 20).join("\n")}`);
  const count = {}; for (const [, cell] of rows) count[cell] = (count[cell] || 0) + 1;
  const file = path.join(to, "arena-bank.sqlite"), draft = `${file}.new`;
  fs.mkdirSync(to, { recursive: true }); fs.rmSync(draft, { force: true });
  const db = new DatabaseSync(draft);
  db.exec("CREATE TABLE meta (name TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE items (id TEXT PRIMARY KEY, cell TEXT NOT NULL, q TEXT NOT NULL, a TEXT NOT NULL, k TEXT NOT NULL, kept INTEGER NOT NULL) WITHOUT ROWID; CREATE INDEX items_stock ON items (kept, cell, id); BEGIN");
  // `grade`: when it changes, the server works all points out again. `checked`: it need not look at every question when it starts.
  for (const [name, value] of Object.entries({ label: String(config.label || ""), rooms: config.rooms, count, grade: crypto.createHash("sha256").update(rows.map((x) => x[0] + x[4]).join("\n")).digest("hex").slice(0, 16), checked: 1 })) db.prepare("INSERT INTO meta VALUES (?, ?)").run(name, JSON.stringify(value));
  const add = db.prepare("INSERT INTO items VALUES (?, ?, ?, ?, ?, 1)"); for (const row of rows) add.run(...row);
  db.exec("COMMIT"); db.close();
  fs.renameSync(draft, file);
  return { file, questions: rows.length, count };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) { console.error("Usage: node scripts/build-arena-bank.mjs <folder with bank.config.json> <output folder>"); process.exit(2); }
  try { const { file, questions } = build(from, to); console.log(`${questions} questions -> ${file}`); } catch (error) { console.error(error.message); process.exit(1); }
}
