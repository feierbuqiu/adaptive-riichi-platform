// Reading arena: people and the machine team answer the same positions from real games.
//
// Every bank item has three parts: q (what the observer could see), a (shown once the
// question has been answered: hidden hands, waits, the machine team's answer) and k (how
// sure the machine is and how hard the question is; it never leaves the server).
//
// What keeps a round fair:
// - The server owns everything. The browser only ever holds the question it is on, without
//   its id, and gets the answer after its own answer is in the database. Questions that were
//   passed, never answered or kept as spares show no answer before the round is over, and
//   the unanswered ones not even then.
// - One live round per player. Leaving, reloading or pressing start again brings back the
//   same question; the database refuses a second live round. The only other way out is to
//   resign, which counts as a loss; a round nobody touches for a day is lost by itself. Time is up at one
//   and the same moment for everything a player may do: his round is looked at before anything else.
// - A question is handed out when he asks for it, not along with the answer to the one before: somebody who
//   stops while he is reading the explanation has not seen the next one, and does not pay for it.
// - Nobody sees the same question twice, on any account that belongs to the same person.
// - A question that turns out to be faulty is never changed: it is retired, and asked again under a new
//   number. For who has seen it, who has it on the table and whose answer counts, the two are one
//   question (`rootOf`): a new number is no second chance at the same hand.
// - Every question is dealt to one player only as long as there are new ones, and only its
//   first player plays it for points. So a table of questions and answers, or a second account
//   that reads them off, is worth nothing. A whole round is dealt at once: nobody can open a
//   round, look its questions up elsewhere and only then answer. Questions set aside for a live
//   round go to nobody else, not even as old ones, so what counted when a round was dealt still
//   counts when it is played.
// - The site owner can withdraw a question. It is never dealt again, counts for nobody, and all
//   points are worked out again without it (`withdraw`).
// - Questions per day are capped for each player and each address; so are new players per address, and the
//   questions that the open rounds of one address may set aside at a time.
// - The ladder settles in the same transaction that stores an answer. Resigning, or running out of time,
//   costs as much as a wrong answer to the question on the table, so walking away never beats answering.
//   It is no answer, though, and proves nothing about anybody (src/arena-board.js).
// - The machine's answers are sealed when the round starts. Every question gets its own
//   secret grain, derived from 32 random bytes made for this round only, so the seal cannot
//   be looked up or guessed; it is opened when the round ends.
//
// Twelve kinds of question: what is read (THEMES in arena-core.js) and how it is answered (FORMS) are
// chosen apart from each other. A round is a list of kinds: one, several, or all of them ("mix").
// A kind whose scoring is not ready (NEW, none at the moment) decides a round like any other, but
// moves no points and no account, and says nothing about how good a choice was. Its answers are
// stored like the rest, so that they can be scored later from the first one on.
//
// Passes: one per ten questions to begin with, and one more for every right answer. Each time
// the player passes, the machine team also passes one question: the one it is least sure of
// among those seen so far. Both sides therefore always have the same number of counted answers.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { runMigrations } = require("./migrations");
const { createArenaAdmin } = require("./arena-admin");
const { createArenaBoard } = require("./arena-board");
const { addressBlock } = require("./net");
const { ALL, LADDER, THEMES, canShow, cellOf, chanceOf, chancesOf, deadOf, drawRound, fairOf, fine, fullOf, gradeOf, kindsOf, leaf, leastSure, listOf, machineAnswer, normalizeAnswer, oddsOf, openOf, passesLeft, pointsFor, scored, sealOf, sparesFor, standing, themeOf, turnsOf } = require("../public/arena-core");
const { oneRow } = require("../public/arena-why");

const MIGRATIONS_DIR = path.join(__dirname, "..", "migrations");
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const MODES = Object.fromEntries([["mix", ["riichi", "open"]], ...ALL.map((mode) => [mode, ["riichi", "open"].filter((sit) => kindsOf(mode, [sit]).length)])]);
const SIZES = [10, 20, 50];
const PER_DAY = Number(process.env.ARENA_QUESTIONS_PER_DAY) || 200;
const PER_DAY_ADDRESS = Number(process.env.ARENA_QUESTIONS_PER_DAY_ADDRESS) || PER_DAY * 10;
const NEW_PER_DAY_ADDRESS = Number(process.env.ARENA_NEW_PLAYERS_PER_DAY_ADDRESS) || 50;
const HELD_PER_ADDRESS = Number(process.env.ARENA_HELD_QUESTIONS_PER_ADDRESS) || 624; // set aside by open rounds at one moment: six rounds of 50 questions, or fifteen of 20, with their spares
const DAY_OFFSET_MS = 8 * 3600 * 1000; // a day starts at midnight, UTC+8
const CLUES = JSON.parse(fs.readFileSync(path.join(__dirname, "arena-clues.json"), "utf8")); // how much each clue is worth, counted beforehand
const HOUR = 3600 * 1000;
const IDLE_MS = (Number(process.env.ARENA_IDLE_HOURS) || 24) * HOUR; // a round nobody has touched for so long is lost: opening one and walking away must not be better than playing it
const IDLE_BEFORE_MS = 7 * 24 * HOUR; // rounds that ended before that limit came into force had a week
const SLICE_MS = 40; // rounds of people who do not come back are settled for so long at a stretch: whoever is playing waits meanwhile

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const grain = (salt, seq) => sha(`${salt}|${seq}`);

class Refusal extends Error {} // a message meant for the player
class Late extends Refusal { constructor(roundId) { super(`这一轮放着超过 ${IDLE_MS / HOUR} 小时没有动，已经判负，请回大厅看看。`); this.roundId = roundId; } } // the page goes to the result at once

// The private question bank: a read-only SQLite file, one row per question. Only the ids stay
// in memory; questions are read when they are needed.
const UNUSABLE = "NOT COALESCE(json_type(k, '$.p') = 'array' AND json_extract(k, '$.low') > 0 AND json_extract(k, '$.high') > json_extract(k, '$.low') AND json_extract(k, '$.high') < 1 AND json_extract(k, '$.guess') >= 0 AND json_extract(k, '$.guess') < 1, 0)";
function openBank(file) {
  const store = new DatabaseSync(file, { readOnly: true });
  const meta = Object.fromEntries(store.prepare("SELECT name, value FROM meta").all().map((row) => [row.name, JSON.parse(row.value)]));
  // Without a usable difficulty every answer to the question would fail, so better not start. A bank
  // that has been checked when it was made says so (`checked`) and brings an index of
  // its ids along: reading all of it at every start would keep the site down for that long.
  if (!meta.checked) {
    const bad = store.prepare(`SELECT COUNT(*) AS n FROM items WHERE ${UNUSABLE}`).get();
    if (Number(bad.n)) throw new Error(`The arena bank has ${bad.n} questions without a usable difficulty.`);
  }
  const cells = {}; // mode|sit|room -> ids
  const cellOf = new Map();
  // Questions that cannot tell strong players apart are never dealt. They stay in the file for the rounds that had them.
  for (const { id, cell } of store.prepare("SELECT id, cell FROM items WHERE kept = 1").all()) {
    (cells[cell] ||= []).push(id);
    cellOf.set(id, cell);
  }
  const one = store.prepare("SELECT q, a, k FROM items WHERE id = ?");
  const where = store.prepare("SELECT cell, kept FROM items WHERE id = ?");
  // The evidence behind the chances: how often positions like this one came up in real games and how
  // they ended, one clue after another. A tree: every node knows the one before it. A bank may have none.
  // new number -> the first number the same position and question had
  const roots = new Map(store.prepare("SELECT 1 FROM sqlite_master WHERE name = 'roots'").get() ? store.prepare("SELECT id, root FROM roots").all().map((row) => [row.id, row.root]) : []);
  const rootOf = (id) => roots.get(id) || id, liveOf = new Map();
  for (const id of cellOf.keys()) {
    if (liveOf.has(rootOf(id))) throw new Error(`The arena bank deals the same question twice: ${liveOf.get(rootOf(id))} and ${id}.`);
    liveOf.set(rootOf(id), id);
  }
  const step = store.prepare("SELECT 1 FROM sqlite_master WHERE name = 'why'").get() ? store.prepare("SELECT up, v, c FROM why WHERE id = ?") : null;
  const trace = (node) => { const out = []; for (let x = step && node ? step.get(node) : null; x; x = Number(x.up) ? step.get(x.up) : null) out.unshift([Number(x.v), ...JSON.parse(x.c)]); return out; };
  const recent = new Map();
  const get = (id) => {
    if (recent.has(id)) return recent.get(id);
    const row = one.get(id);
    if (!row) return null;
    const { id: _, ...q } = JSON.parse(row.q);
    const item = { q, a: JSON.parse(row.a), k: JSON.parse(row.k), print: sha(JSON.stringify(q)) };
    if (recent.size >= 4000) recent.delete(recent.keys().next().value);
    recent.set(id, item);
    return item;
  };
  // `label`: what the pages write next to every question, for instance that it is a sample.
  return { label: String(meta.label || ""), rooms: meta.rooms, mean: meta.mean, count: meta.count, facts: meta.facts || null, grade: String(meta.grade || ""), cells, cellOf, rootOf, liveOf, get, trace, cellFor: (id) => where.get(id), close: () => store.close() };
}

function createArenaService(options) {
  const { db, sourceRoot, id, nowIso, json, readJson, requireIdentity, checkRateLimit, clientIp, hmac, personIdentityIds, captureServerFingerprint, nicknames = false, nameFor, boardCacheMs } = options;
  const bankRoot = process.env.ARENA_BANK_ROOT ? path.resolve(process.env.ARENA_BANK_ROOT) : path.join(sourceRoot, "arena-bank");
  let bank = null;
  let board = null;
  let owner = null; // the pages of the site owner
  let dealt = null; // first number of a question -> to how many players it has been dealt, under whatever number
  let unused = null; // mode|sit|room -> how many questions nobody has been dealt yet
  let withdrawn = null; // questions the site owner has taken out
  let idleSince = ""; // when the present time limit came into force

  function init() {
    const file = path.join(bankRoot, "arena-bank.sqlite");
    if (!fs.existsSync(file)) return false; // no bank mounted: the arena stays off
    if (!path.relative(PUBLIC_DIR, file).startsWith("..")) throw new Error("The arena bank holds the answers and must not live inside the public directory.");
    runMigrations(db, { dir: MIGRATIONS_DIR, ids: ["005_arena.sql", "006_arena_fill.sql", "007_arena_board.sql", "008_arena_expected.sql", "009_arena_rival.sql", "010_arena_modes.sql", "011_arena_desk.sql", "012_arena_waiting.sql"] });
    idleSince = ruleSince(`idle-${IDLE_MS / HOUR}h`);
    tellLate();
    bank = openBank(file);
    dealt = new Map();
    for (const row of db.prepare("SELECT question_id, times FROM arena_dealt").all()) dealt.set(bank.rootOf(row.question_id), timesOf(row.question_id) + Number(row.times));
    withdrawn = new Set(JSON.parse(db.prepare("SELECT value FROM arena_meta WHERE name = 'withdrawn'").get()?.value || "[]"));
    for (const qid of withdrawn) shelve(qid);
    unused = Object.fromEntries(Object.entries(bank.cells).map(([cell, ids]) => [cell, ids.filter((qid) => !timesOf(qid)).length]));
    board = createArenaBoard({ db, nowIso, modes: Object.keys(MODES), nameFor, cacheMs: boardCacheMs });
    refreshPoints();
    owner = createArenaAdmin({ db, id, nowIso, json, readJson, dayStart, board, bank, unused, withdrawn, withdraw, nicknames, nameFor, deadlineOf, inspect, idleHours: IDLE_MS / HOUR });
    return true;
  }

  const timesOf = (qid) => dealt.get(bank.rootOf(qid)) || 0;

  // When a rule came into force here: the first start with it.
  function ruleSince(name) {
    db.prepare("INSERT INTO arena_meta (name, value) VALUES (?, ?) ON CONFLICT (name) DO NOTHING").run(name, nowIso());
    return db.prepare("SELECT value FROM arena_meta WHERE name = ?").get(name).value;
  }
  // Until when somebody may still go on. `issuedAt` is the last time he did anything in the round: an answer,
  // a pass, asking for a question. Rounds that were open already when the limit came into
  // force were begun under a longer one: they get the whole time from that moment on.
  const deadlineOf = (issuedAt) => new Date(Math.max(Date.parse(issuedAt), Date.parse(idleSince)) + IDLE_MS).toISOString();
  const isOver = (issuedAt) => Date.parse(nowIso()) >= Date.parse(deadlineOf(issuedAt)); // by the server's clock, when it gets to the request
  // Lost by running out of time, or given up? Both are 'resigned'; which of the two is written down when it happens,
  // so that another limit later on does not change what was. For rounds from before that the clock tells, by the limit they ended under.
  function tellLate() {
    const put = db.prepare("UPDATE arena_rounds SET late = ? WHERE id = ?");
    for (const { id: roundId, issued_at: issued, completed_at: ended } of db.prepare("SELECT id, issued_at, completed_at FROM arena_rounds WHERE result = 'resigned' AND late IS NULL").all()) put.run((ended < idleSince ? Date.parse(ended) - Date.parse(issued) >= IDLE_BEFORE_MS : ended >= deadlineOf(issued)) ? 1 : 0, roundId);
  }

  // The points in the database belong to one formula and one set of difficulties. After a change
  // of either, everything is worked out again before anybody plays on. A bank that has lost
  // questions somebody has answered is refused: the server does not start, and the old points stay
  // (ARENA_ALLOW_LOST=1 lets those answers count for nothing instead).
  // Questions found to be faulty after they had been dealt (k.void) keep their answers and their
  // round's score, but count for neither side.
  function refreshPoints() {
    const rules = sha(JSON.stringify([LADDER, bank.grade]));
    if (db.prepare("SELECT value FROM arena_meta WHERE name = 'rules'").get()?.value === rules) return;
    db.exec("BEGIN IMMEDIATE");
    try {
      const off = db.prepare("UPDATE arena_answers SET counted = -1 WHERE question_id = ? AND counted = 1");
      let faulty = 0;
      for (const { id: qid } of db.prepare("SELECT DISTINCT question_id AS id FROM arena_answers WHERE counted = 1").all()) if (bank.get(qid)?.k.void) faulty += Number(off.run(qid).changes);
      const { answers, lost } = board.replay(bank.get);
      if (lost && process.env.ARENA_ALLOW_LOST !== "1") throw new Error(`[arena] this bank does not hold the questions of ${lost} answers in the database: nothing was changed`);
      db.prepare("INSERT INTO arena_meta (name, value) VALUES ('rules', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(rules);
      db.exec("COMMIT");
      if (answers) console.log(`[arena] rules or difficulties changed: points worked out again from ${answers} answers`);
      if (faulty) console.log(`[arena] ${faulty} answers to faulty questions count for nobody any more`);
      if (lost) console.error(`[arena] ${lost} answers belong to questions this bank does not hold: they count for nothing now`);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  // Taking a question out, or putting it back. Answers given to it stay in the history but count
  // for nobody (counted = -1, so that it is known which ones to give back), and all points are
  // worked out again.
  function shelve(qid) {
    const cell = bank.cellOf.get(qid);
    if (!cell) return null;
    bank.cells[cell].splice(bank.cells[cell].indexOf(qid), 1);
    bank.cellOf.delete(qid);
    return cell;
  }
  function withdraw(qid, out) {
    const row = bank.cellFor(qid);
    if (!row || withdrawn.has(qid) === out || bank.get(qid).k.void) return false; // a faulty one is out for good: there is nothing to take out, and nothing to put back
    db.exec("BEGIN IMMEDIATE");
    try {
      const next = [...withdrawn].filter((other) => other !== qid).concat(out ? qid : []);
      db.prepare("INSERT INTO arena_meta (name, value) VALUES ('withdrawn', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
      db.prepare("UPDATE arena_answers SET counted = ? WHERE question_id = ? AND counted = ?").run(out ? -1 : 1, qid, out ? 1 : -1);
      board.replay(bank.get);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    if (out) {
      withdrawn.add(qid);
      const cell = shelve(qid);
      if (cell && !timesOf(qid)) unused[cell] -= 1;
    } else {
      withdrawn.delete(qid);
      if (row.kept) {
        (bank.cells[row.cell] ||= []).push(qid);
        bank.cellOf.set(qid, row.cell);
        if (!timesOf(qid)) unused[row.cell] += 1;
      }
    }
    board.refresh();
    return true;
  }

  // ----- a round as the server sees it ---------------------------------------------------

  // The machine's answers for a round. Its confidence is only used as an order among the
  // questions drawn for this round: rank 0 is the one it would pass first. It goes by the very
  // chance the page tells after the answer (`high`). A round may also have been sealed by `sure`, an earlier
  // estimate of the same thing that can differ by a few points: it keeps the order it was
  // sealed with, and which of the two it was shows in the seal itself.
  function sealed(order, salt, by = "high") {
    const items = order.map(bank.get);
    const rank = [];
    items.map((_, seq) => seq).sort((a, b) => items[a].k[by] - items[b].k[by] || a - b).forEach((seq, place) => { rank[seq] = place; });
    const parts = items.map((item, seq) => [item.print, machineAnswer(item), rank[seq], grain(salt, seq)]);
    return { rank, parts, leaves: parts.map((part) => leaf(sha, ...part)) };
  }

  const sound = new Map(); // round and seal -> by which of the two orders the seal holds, or null
  function load(row) {
    const order = JSON.parse(row.order_json);
    const history = db.prepare("SELECT seq, mode, swapped, points, machine_points, machine_dropped, gain, counted, expected, chance, answer_json FROM arena_answers WHERE round_id = ? AND forfeited = 0 ORDER BY seq").all(row.id)
      .map((x) => ({ seq: Number(x.seq), mode: x.mode, swapped: Boolean(x.swapped), points: Number(x.points), machine: Number(x.machine_points), dropped: Boolean(x.machine_dropped), gain: Number(x.gain), counted: Number(x.counted) === 1, expected: x.expected === null ? null : Number(x.expected), chance: x.chance === null ? null : Number(x.chance), answer: JSON.parse(x.answer_json) }));
    // Playable only while the bank still holds these questions with these very answers. That takes reading all of them, so it is done once: the bank does not change while the server runs.
    const mark = `${row.id}|${row.seal}`;
    if (!sound.has(mark)) { if (sound.size >= 20000) sound.clear(); sound.set(mark, order.every((qid) => bank.get(qid)) ? ["high", "sure"].find((key) => sealOf(sha, sealed(order, row.salt, key).leaves) === row.seal) || null : null); }
    const by = sound.get(mark), known = Boolean(by);
    return { id: row.id, status: row.status, result: row.result, late: Boolean(row.late), waiting: Boolean(row.waiting), mode: row.mode, modes: row.modes ? row.modes.split(",") : null, sits: row.sits.split(","), rooms: row.rooms.split(","), size: Number(row.size), gain: Number(row.gain), passes: Boolean(row.swaps), salt: row.salt, seal: row.seal, issuedAt: row.issued_at, startedAt: row.started_at, endedAt: row.completed_at, order, history, known, by };
  }

  const left = (round) => (round.passes ? passesLeft(round.history, round.order.length, round.size) : 0);

  // Looking things up. The table of clues, and the evidence written under questions answered before,
  // tell how much each clue is worth: whoever has a question on the table gets neither, or he would be
  // reading the table instead of the hand. Not in another tab, not after a reload, not from an earlier
  // round, and not through a second account on the same device either; that one counts as playing for
  // an hour after its last question, so that a round somebody walked away from shuts nobody else out.
  const HOT_MS = 60 * 60000, NEW_MS = 60000;
  const netKeyOf = (req) => hmac(`arena:${addressBlock(clientIp(req))}`);
  function playing(identity, req) {
    if (live(identity)) return "you";
    const now = Date.parse(nowIso()), since = new Date(now - HOT_MS).toISOString(), netKey = netKeyOf(req), hot = db.prepare("SELECT 1 FROM arena_rounds WHERE identity_id = ? AND status = 'active' AND issued_at >= ?");
    if (othersOf(identity.id, netKey).some((other) => hot.get(other, since))) return "other";
    // Which accounts belong to one person is worked out twice a minute. Whoever came in just now, while
    // somebody at his address is playing, waits for that: it may be the player himself in a private window.
    if (!identity.created_at || now - Date.parse(identity.created_at) >= NEW_MS) return null;
    return db.prepare("SELECT 1 FROM arena_rounds WHERE net_key = ? AND identity_id <> ? AND status = 'active' AND issued_at >= ? LIMIT 1").get(netKey, identity.id, since) ? "new" : null;
  }

  // What the browser may know about a round. A passed question shows its answer only once the
  // round is over; a question that was never answered never does. The evidence comes with the answer
  // itself and then not again before the round is over (`later`: there is some, but not now); `shut`:
  // he is playing another round.
  // `owner`: the site owner looks at somebody's round. He gets the evidence at once, but no more than the
  // player about a question that has not been answered, and none of the answers to passed ones either.
  function view(round, shut = null, owner = false) {
    const over = round.status !== "active", told = (over && !shut) || owner;
    const up = over || round.waiting ? null : round.order[round.history.length]; // the question on the table; none while he has not asked for the next one
    // what resigning cost: the question that was on the table went down as wrong, and is not shown
    const given = round.result === "resigned" ? db.prepare("SELECT gain FROM arena_answers WHERE round_id = ? AND forfeited = 1").get(round.id) : null;
    const closed = round.history.map((row) => {
      const item = bank.get(round.order[row.seq]);
      const open = over || !row.swapped;
      return { question: item.q, truth: open ? item.a : null, passed: row.swapped, answer: row.answer, points: row.points, machinePoints: row.machine, gain: row.gain, counted: row.counted, out: !row.counted && outOf(round.order[row.seq]), expected: row.expected, grade: gradeFor(item, row), odds: oddsFor(item, row), chances: open && scored(row.mode) ? chancesFor(item, row) : null, why: told && open && scored(row.mode) ? whyFor(item, chancesFor(item, row)) : null, later: !told && open && scored(row.mode) && Boolean(item.k.w), team: teamOf(item), dead: deadFor(item, row) };
    });
    return {
      roundId: round.id, mode: round.mode, modes: round.modes, sits: round.sits, rooms: round.rooms, passes: round.passes, total: round.size, gain: round.gain, seal: round.seal, passesLeft: over ? 0 : left(round), standing: standing(round.history, round.mode), forfeit: given ? Number(given.gain) : 0,
      result: round.result, late: round.late, startedAt: round.startedAt, endedAt: round.endedAt, until: over ? null : deadlineOf(round.issuedAt), closed, waiting: !over && round.waiting, question: up && bank.get(up).q, counts: Boolean(up) && counts(round, round.history.length), out: Boolean(up) && outOf(up), opened: over ? opened(round) : null,
      fair: over ? fairOf(round.history, round.history.map((row) => bank.get(round.order[row.seq])), fullOf(round.mode)) : null,
    };
  }

  // How good a choice was, in one word; nothing for a passed question.
  const gradeFor = (item, row) => (row.swapped || row.chance === null ? null : gradeOf(item.k, row.chance));

  // The chance of what he picked, and of the best there was: that is what the points follow, so it is said after the answer.
  // (For several tiles: the share of the question's points that such a pick earns on average.)
  // (`whole`: the average is taken over every hand he could have, so nothing at all means just that. Whether there is
  // no chance at all (`none`), and whether nothing was better (`top`), is told apart from the rounded numbers.)
  const oddsFor = (item, row) => (row.swapped || row.chance === null ? null : oddsOf(item.k, row.chance));

  // The chance of every option, best first, told together with the answer and never before it: the
  // first ten where there are more, and always what he picked, what the machine picked and what was right.
  const chancesFor = (item, row) => chancesOf(item.q, item.k, [row.answer, machineAnswer(item), item.a.right].flat().filter(Boolean));

  // Why these chances: for every option listed after the answer, the clues one by one with how often they
  // came up and how that ended, and the discards the machine looked at most. Never sent before the answer.
  function whyFor(item, chances) {
    const { q, k } = item;
    if (!k.w || !chances) return null;
    const open = openOf(q), codes = oneRow(q) ? [""] : chances.list.map((x) => x[0]), steps = {}, keys = {};
    for (const code of codes) { const i = oneRow(q) ? 0 : open.indexOf(code), list = i < 0 ? [] : bank.trace(k.w[i]); if (list.length) steps[code] = list; }
    for (const [code] of chances.list) { const list = k.m && k.m[open.indexOf(code)]; if (list) keys[code] = list; }
    return { steps, keys, worth: q.mode === "multi" ? worthOf(item) : null };
  }

  // Several tiles: what each tile the machine picked adds to its average score, and what one more would cost. The third number is
  // the average itself without that tile (or with one more), rounded as everywhere else, so that two lines of the page never differ by a tenth.
  function worthOf({ q, k, a }) {
    const pick = [].concat(machineAnswer({ a })), all = chanceOf(q, k, pick);
    const more = openOf(q).filter((code) => !pick.includes(code) && !(k.safe || []).includes(code)).map((code) => [code, all - chanceOf(q, k, pick.concat(code))]).sort((x, y) => x[1] - y[1])[0];
    const signed = (x) => (Math.abs(x) < 1e-9 ? 0 : x < 0 ? -fine(-x) : fine(x)); // one more can be a hair better
    return { all: fine(all), each: pick.map((code) => { const rest = chanceOf(q, k, pick.filter((x) => x !== code)); return [code, signed(all - rest), fine(rest)]; }), next: more ? [more[0], more[1] < 0 ? Math.min(-0.0001, signed(more[1])) : signed(more[1]), fine(all - more[1])] : null };
  }

  // Which machine team answered it. A question keeps the answer it was given, whatever team plays later.
  const teamOf = (item) => item.k.by || 1;

  // Tiles picked that could never have been a winning tile. Told after the answer only: the page lets people pick them without a word.
  const deadFor = (item, row) => (row.swapped || row.answer === null ? [] : deadOf(item.k, row.answer));

  // Opens the seal: every question the player closed is opened, the others stay leaves.
  function opened(round) {
    const { parts, leaves } = sealed(round.order, round.salt, round.by);
    return parts.map((part, seq) => (seq < round.history.length ? part : leaves[seq]));
  }

  // ----- starting ------------------------------------------------------------------------

  const dayStart = () => new Date(Math.floor((Date.parse(nowIso()) + DAY_OFFSET_MS) / 86400000) * 86400000 - DAY_OFFSET_MS).toISOString();
  // A player's day counts whole rounds, so that resigning does not buy other questions. Only a
  // round the bank dropped gives back what was not answered.
  const usedToday = (identityId) => Number(db.prepare("SELECT COALESCE(SUM(CASE WHEN r.status = 'void' THEN (SELECT COUNT(*) FROM arena_answers a WHERE a.round_id = r.id) ELSE r.size END), 0) AS n FROM arena_rounds r WHERE r.identity_id = ? AND r.gain IS NOT NULL AND r.started_at >= ?").get(identityId, dayStart()).n);
  // An address counts what somebody there really saw, and its open rounds in full: rounds
  // opened yesterday are played today.
  const seenToday = (netKey) => Number(db.prepare("SELECT COALESCE(SUM(CASE WHEN r.status = 'active' THEN r.size ELSE (SELECT COUNT(*) FROM arena_answers a WHERE a.round_id = r.id AND a.answered_at >= ?) END), 0) AS n FROM arena_rounds r WHERE r.net_key = ? AND (r.status = 'active' OR r.completed_at >= ?)").get(dayStart(), netKey, dayStart()).n);
  // What the open rounds of an address keep from everybody else at this moment: all of their questions, spares and answered
  // ones included. The day's allowance does not limit that: it counts a round of 50 as 50, and the round sets 104 aside.
  const heldAt = (netKey) => Number(db.prepare("SELECT COALESCE(SUM(json_array_length(order_json)), 0) AS n FROM arena_rounds WHERE net_key = ? AND status = 'active'").get(netKey).n);
  // New players at an address: only those who have answered something or given up, so nobody can use the allowance up by opening rounds.
  const newToday = (netKey) => Number(db.prepare("SELECT COUNT(DISTINCT p.identity_id) AS n FROM arena_rounds r JOIN arena_players p ON p.identity_id = r.identity_id WHERE r.net_key = ? AND r.started_at >= ? AND p.created_at >= ? AND (p.answered > 0 OR p.resigned > 0)").get(netKey, dayStart(), dayStart()).n);

  // The accounts of one person. The site links accounts that look alike, but two strangers can
  // own the same phone model: here they must also have played from the same address.
  function othersOf(identityId, netKey) {
    const near = db.prepare("SELECT 1 FROM arena_rounds WHERE identity_id = ? AND (net_key = ? OR net_key IN (SELECT net_key FROM arena_rounds WHERE identity_id = ?)) LIMIT 1");
    return personIdentityIds(identityId).filter((other) => other !== identityId && near.get(other, netKey, identityId));
  }

  // Dealing questions out (by = 1) and taking back those that never were on the table (by = -1).
  // `deal` runs inside the caller's transaction, `note` once it has been committed.
  function deal(ids, by) {
    const put = db.prepare("INSERT INTO arena_dealt (question_id, times) VALUES (?, ?) ON CONFLICT (question_id) DO UPDATE SET times = MAX(0, times + excluded.times)");
    for (const qid of ids) put.run(qid, by);
  }
  function note(ids, by) {
    for (const qid of ids) {
      const before = timesOf(qid);
      const after = Math.max(0, before + by);
      const cell = bank.cellOf.get(bank.liveOf.get(bank.rootOf(qid))); // where it is on stage now, under whatever number
      dealt.set(bank.rootOf(qid), after);
      if (cell && !before !== !after) unused[cell] += after ? -1 : 1;
    }
  }
  // Does question `seq` of this round count? Only for the first player it was ever dealt to. As
  // long as a round is live nobody else is dealt its questions (`held`), so this cannot change
  // before the round is over, unless the site owner withdraws the question.
  const first = (qid) => timesOf(qid) === 1 && !bank.get(qid).k.void;
  const counts = (round, seq) => first(round.order[seq]) && !withdrawn.has(round.order[seq]);
  // Why a question does not count: it has been taken out (true), or somebody else had it first (false).
  const outOf = (qid) => withdrawn.has(qid) || Boolean(bank.get(qid)?.k.void);
  // Questions other people's live rounds have set aside, by their first numbers.
  const held = (identityId) => new Set(db.prepare("SELECT order_json FROM arena_rounds WHERE status = 'active' AND identity_id <> ?").all(identityId).flatMap((row) => JSON.parse(row.order_json)).map(bank.rootOf));

  function live(identity) {
    const row = db.prepare("SELECT * FROM arena_rounds WHERE identity_id = ? AND status = 'active'").get(identity.id);
    if (!row) return null;
    const round = load(row);
    if (round.known) return round;
    // The bank changed under a live round: what was answered stays settled, the rest goes back.
    const rest = round.order.slice(round.history.length + (round.waiting ? 0 : 1)); // a next question he has not asked for has not been seen
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("UPDATE arena_rounds SET status = 'void', completed_at = ? WHERE id = ?").run(nowIso(), round.id);
      deal(rest, -1);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    note(rest, -1);
    return null;
  }

  // A round nobody has touched for too long is lost, just as if it had been given up. A player's own one is settled before
  // anything else he asks for, so that it does not matter which page he comes back to or who was there before him.
  function tidy(identity) {
    const row = db.prepare("SELECT issued_at FROM arena_rounds WHERE identity_id = ? AND status = 'active'").get(identity.id);
    const round = row && isOver(row.issued_at) ? live(identity) : null;
    if (round) lose(identity, round, true);
  }
  // Those of people who do not come back, by the clock: the oldest first, a moment at a time. True if there are more.
  function expire() {
    const line = new Date(Date.parse(nowIso()) - IDLE_MS).toISOString(), from = performance.now(), MOST = 200;
    if (line < idleSince) return false;
    const due = db.prepare("SELECT identity_id AS id FROM arena_rounds WHERE status = 'active' AND issued_at <= ? ORDER BY issued_at LIMIT ?").all(line, MOST);
    let seen = 0, done = 0;
    for (const identity of due) {
      if (seen && performance.now() - from > SLICE_MS) break;
      seen += 1;
      try { tidy(identity); done += 1; } catch (error) { console.error("[arena] a round that has run out was not settled:", error.message); }
    }
    return done > 0 && (seen < due.length || due.length === MOST);
  }
  function sweep() { if (bank && expire()) setTimeout(sweep, 5 * SLICE_MS).unref(); }

  function start(identity, body, req) {
    const current = shownTo(live(identity), false); // he is on his way to the table
    if (current) return { ...view(current), resumed: true };
    const size = Number(body.size), knows = body.knows === undefined ? (body.all === true ? 1 : 0) : Number(body.knows);
    const list = (value, allowed) => [...new Set(Array.isArray(value) ? value.map(String) : [])].filter((x) => allowed.includes(x));
    // The page sends the kinds of question it wants; one from before that sends a single kind, or "mix". A page that was
    // opened before an update cannot draw a question that is asked in a new way: in a mixed round it gets the others.
    const picked = Array.isArray(body.modes) ? list(body.modes, ALL) : null, asked = String(body.mode || "");
    if (!picked && asked !== "mix" && !canShow(asked, knows)) throw new Refusal("网页更新过了，请刷新一下，再开擂。");
    const modes = (picked || listOf(asked)).filter((x) => ALL.includes(x) && canShow(x, knows));
    if (picked && picked.length && !modes.length) throw new Refusal("网页更新过了，请刷新一下，再开擂。"); // it asked for kinds it cannot draw any more
    if (!modes.length || !SIZES.includes(size)) throw new Refusal("请选择玩法和题数。");
    const sits = list(body.sits, ["riichi", "open"].filter((sit) => kindsOf(modes, [sit]).length));
    const rooms = list(body.rooms, Object.keys(bank.rooms));
    if (!sits.length || !rooms.length) throw new Refusal("对手和牌桌至少各选一样。");
    const rest = PER_DAY - usedToday(identity.id);
    if (size > rest) throw new Refusal(rest >= SIZES[0] ? `今天还能打 ${rest} 题，请选少一点的题数。` : `今天的 ${PER_DAY} 题打完了，明天再来。`);
    const netKey = netKeyOf(req);
    if (seenToday(netKey) + size > PER_DAY_ADDRESS) throw new Refusal("这个网络今天打的题太多了，明天再来。");
    const passes = Boolean(body.passes), drawn = passes ? size + sparesFor(size) : size;
    const space = HELD_PER_ADDRESS - heldAt(netKey);
    if (space < size) throw new Refusal("这个网络开着的轮太多了，等有人打完再来。");
    if (!board.isPlayer(identity.id) && newToday(netKey) >= NEW_PER_DAY_ADDRESS) throw new Refusal("这个网络今天新来的选手太多了，明天再来。");
    try { captureServerFingerprint(req, identity.id, null); } catch (error) { console.error("[arena] fingerprint failed", error.message); }
    const others = othersOf(identity.id, netKey);
    const seen = new Set(db.prepare(`SELECT DISTINCT question_id FROM arena_answers WHERE identity_id IN (${["?", ...others.map(() => "?")].join(",")})`).all(identity.id, ...others).map((row) => bank.rootOf(row.question_id)));
    const taken = held(identity.id);
    const mode = modes.length === 1 ? modes[0] : "mix", part = picked && modes.length > 1 && modes.length < ALL.length ? modes.join(",") : "";
    // A round of several kinds takes turns among them, some more often than others.
    const turns = turnsOf(modes, sits);
    const lists = turns.map(({ kinds }) => kinds.flatMap((kind) => rooms.flatMap((room) => (bank.cells[`${kind}|${room}`] || []).filter((qid) => !seen.has(bank.rootOf(qid)) && !taken.has(bank.rootOf(qid))))));
    const order = drawRound(lists, drawn, crypto.randomInt, timesOf, turns.map((x) => x.times));
    // A small pool may have fewer spares than the theoretical maximum.
    if (order.length > space) throw new Refusal("这个网络暂时放不下这一轮的备用题。可选每题必答，或等有人打完再来。");
    if (order.length < size) throw new Refusal(`这一类现在只剩 ${order.length} 道您没做过、也没留给别人的题，不够一轮。请多选几样、少选几题，或者换一种玩法。`);
    const salt = crypto.randomBytes(32).toString("hex");
    const seal = sealOf(sha, sealed(order, salt).leaves);
    const roundId = id("arnd");
    const now = nowIso();
    db.exec("BEGIN IMMEDIATE");
    try {
      board.join(identity.id, others);
      db.prepare(`
        INSERT INTO arena_rounds (id, identity_id, bank_version, mode, modes, size, order_json, salt, seal, status, started_at, issued_at, sits, rooms, swaps, gain, net_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, 0, ?)
      `).run(roundId, identity.id, bank.grade, mode, part, size, JSON.stringify(order), salt, seal, now, now, sits.join(","), rooms.join(","), passes ? 1 : 0, netKey);
      deal(order, 1);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      const other = live(identity); // another tab was faster: hand out that round
      if (other) return { ...view(other), resumed: true };
      throw error;
    }
    note(order, 1);
    return view(live(identity));
  }

  // ----- playing -------------------------------------------------------------------------

  // The round he says he is playing, if it still is his.
  function current(identity, body) {
    const round = live(identity), roundId = String(body.roundId || "");
    if (round && round.id === roundId) return round;
    throw db.prepare("SELECT 1 FROM arena_rounds WHERE id = ? AND identity_id = ? AND late = 1").get(roundId, identity.id) ? new Late(roundId) : new Refusal("这一轮已经结束了，请回大厅看看。");
  }
  function mine(identity, body) {
    const round = current(identity, body);
    if (Number(body.seq) !== round.history.length) throw new Refusal("这道题已经答过了，请刷新页面。");
    return round;
  }

  const served = (round, seq) => ({ question: bank.get(round.order[seq]).q, counts: counts(round, seq), out: outOf(round.order[seq]) });

  // From now on the next question has been seen, and the clock runs from here.
  function turnUp(round) {
    const now = nowIso();
    db.prepare("UPDATE arena_rounds SET waiting = 0, issued_at = ? WHERE id = ? AND status = 'active'").run(now, round.id);
    return Object.assign(round, { waiting: false, issuedAt: now });
  }
  // A page that does not ask for the next question itself (`hold`) would be left without one: it gets it along with the round.
  const shownTo = (round, asks) => (round && round.waiting && !asks ? turnUp(round) : round);
  // The next question, once he asks for it; again, if the answer got lost on the way. `whole`: he comes back from the lobby and needs all of the round.
  function next(identity, body) {
    const whole = body.whole === true, round = shownTo(whole ? current(identity, body) : mine(identity, body), false);
    return whole ? view(round) : { seq: round.history.length, ...served(round, round.history.length) };
  }

  // Closes the current question (answered or passed). After an answer the page shows it first and asks for the next
  // question when he wants it (`hold`). After a pass there is nothing to show, and not every page asks: then it comes at once.
  function close(identity, body, passed) {
    const round = mine(identity, body);
    const seq = round.history.length;
    const item = bank.get(round.order[seq]);
    if (passed && left(round) < 1) throw new Refusal("现在没有 pass 了。");
    let answer = null;
    if (!passed) { try { answer = normalizeAnswer(item.q, body.answer); } catch (error) { throw new Refusal(error.message); } }
    const row = { seq, mode: item.q.mode, swapped: passed, points: passed ? 0 : pointsFor(item.q, item.a, answer), machine: pointsFor(item.q, item.a, machineAnswer(item)), dropped: false, counted: counts(round, seq), answer };
    round.history.push(row);
    let drop = null;
    if (passed) {
      const { rank } = sealed(round.order, round.salt, round.by);
      drop = leastSure(round.history, (x) => rank[x.seq]);
      drop.dropped = true;
    }
    const now = nowIso();
    const score = standing(round.history, round.mode);
    const last = score.answered === round.size;
    const result = last ? (score.mine > score.machine ? "win" : score.mine < score.machine ? "loss" : "draw") : null;
    const spare = last ? round.order.slice(seq + 1) : []; // drawn in case of a pass, never on the table
    const hold = !last && !passed && body.hold === true;
    let settled = null;
    db.exec("BEGIN IMMEDIATE");
    try {
      settled = settle(identity, item, row, round.order[seq]);
      Object.assign(row, { gain: settled.gain, expected: settled.expected, chance: settled.chance });
      keep(identity, round, item, row, now, false);
      if (drop) db.prepare("UPDATE arena_answers SET machine_dropped = 1 WHERE round_id = ? AND seq = ?").run(round.id, drop.seq);
      db.prepare("UPDATE arena_rounds SET points = ?, machine_points = ?, gain = gain + ?, status = ?, result = ?, issued_at = ?, waiting = ?, completed_at = ? WHERE id = ? AND status = 'active'")
        .run(score.mine, score.machine, row.gain, last ? "completed" : "active", result, now, hold ? 1 : 0, last ? now : null, round.id);
      if (last) board.tally(identity.id, result);
      deal(spare, -1);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    note(spare, -1);
    if (!passed) board.heard(row);
    const ladder = board.step(identity.id, settled);
    if (last) return { ...finish(identity, round.id), ladder };
    return { seq, passed, answer, truth: passed ? null : item.a, points: row.points, machinePoints: row.machine, gain: row.gain, counted: row.counted, faulty: !row.counted && outOf(round.order[seq]), expected: row.expected, grade: gradeFor(item, row), odds: oddsFor(item, row), chances: passed || !scored(row.mode) ? null : chancesFor(item, row), why: passed || !scored(row.mode) ? null : whyFor(item, chancesFor(item, row)), team: teamOf(item), dead: deadFor(item, row), ladder, standing: score, passesLeft: left(round), waiting: hold, ...(hold ? { question: null } : served(round, seq + 1)) };
  }

  const settle = (identity, item, row, qid) => (row.counted ? board.settle : first(qid) ? board.aside : board.unmoved)(identity.id, item, row);

  function keep(identity, round, item, row, now, forfeited) {
    db.prepare(`
      INSERT INTO arena_answers (round_id, seq, identity_id, mode, question_id, answer_json, points, machine_points, elapsed_ms, answered_at, bank_version, sit, room, picks, swapped, machine_dropped, gain, counted, expected, chance, forfeited)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
    `).run(round.id, row.seq, identity.id, item.q.mode, round.order[row.seq], JSON.stringify(row.answer), row.points, row.machine, Math.max(0, Date.parse(now) - Date.parse(round.issuedAt)), now, bank.grade, item.q.sit, item.q.room, row.answer === null ? 0 : [row.answer].flat().length, row.swapped ? 1 : 0, row.gain, row.counted ? 1 : first(round.order[row.seq]) ? -1 : 0, row.expected, row.chance, forfeited ? 1 : 0);
  }

  // (counted: 1 counts, 0 does not, -1 would if the question had not been withdrawn: that one comes back with it.)

  // Giving up, or running out of time (`late`), loses the round and the question on the table: it costs as much as a wrong
  // answer, and it stays closed. The questions behind it go back, and so does the next one if he has not asked for it
  // yet: nobody has seen them. Only the books are settled here; what the page shows is made by whoever needs it.
  function lose(identity, round, late) {
    const seq = round.history.length, rest = round.order.slice(round.waiting ? seq : seq + 1), now = nowIso();
    let settled = null;
    db.exec("BEGIN IMMEDIATE");
    try {
      if (!round.waiting) {
        const item = bank.get(round.order[seq]), row = { seq, mode: item.q.mode, swapped: false, points: 0, machine: pointsFor(item.q, item.a, machineAnswer(item)), counted: counts(round, seq), answer: null };
        settled = settle(identity, item, row, round.order[seq]);
        Object.assign(row, { gain: settled.gain, expected: settled.expected, chance: settled.chance });
        keep(identity, round, item, row, now, true);
      }
      db.prepare("UPDATE arena_rounds SET status = 'completed', result = 'resigned', late = ?, waiting = 0, gain = gain + ?, completed_at = ? WHERE id = ? AND status = 'active'").run(late ? 1 : 0, settled ? settled.gain : 0, now, round.id);
      board.tally(identity.id, "resigned");
      deal(rest, -1);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    note(rest, -1);
    return settled;
  }
  function resign(identity, body) {
    const round = current(identity, body), settled = lose(identity, round, false), ladder = settled && board.step(identity.id, settled);
    return { ...finish(identity, round.id), ladder };
  }

  // A reading none of whose kinds has a scoring yet.
  const plain = (theme) => Object.hasOwn(THEMES, theme) && !Object.values(THEMES[theme]).some(scored);

  function finish(identity, roundId) {
    const over = view(load(db.prepare("SELECT * FROM arena_rounds WHERE id = ?").get(roundId)));
    const theme = themeOf(over.modes || listOf(over.mode));
    return { over, ...board.standingOf(identity.id), totals: board.totals(identity.id), modes: board.modesOf(identity.id), fight: plain(theme) ? board.fightBoard(identity.id, theme).own : null };
  }

  // His last round, if it ran out of time: the page says so once when he comes back.
  function lately(identityId) {
    const row = db.prepare("SELECT * FROM arena_rounds WHERE identity_id = ? AND result IS NOT NULL ORDER BY completed_at DESC, started_at DESC LIMIT 1").get(identityId);
    if (!row || !row.late) return null;
    const { closed, answered, forfeit } = db.prepare("SELECT COALESCE(SUM(forfeited = 0), 0) AS closed, COALESCE(SUM(swapped = 0 AND forfeited = 0), 0) AS answered, COALESCE(SUM(CASE WHEN forfeited = 1 THEN gain ELSE 0 END), 0) AS forfeit FROM arena_answers WHERE round_id = ?").get(row.id);
    return { roundId: row.id, mode: row.mode, modes: row.modes ? row.modes.split(",") : null, sits: row.sits.split(","), rooms: row.rooms.split(","), total: Number(row.size), answered: Number(answered), closed: Number(closed) /* what there is to look at */, gain: Number(row.gain), forfeit: Number(forfeit), endedAt: row.completed_at };
  }

  // Anybody's round, for the site owner; null where there is none. `over` is null when the bank does not hold its questions any more.
  function inspect(roundId) {
    const row = db.prepare("SELECT * FROM arena_rounds WHERE id = ? AND gain IS NOT NULL").get(String(roundId || ""));
    if (!row) return null;
    const round = load(row);
    return { identityId: row.identity_id, over: round.known ? view(round, null, true) : null, issuedAt: round.issuedAt, label: bank.label, rooms: bank.rooms, unused, count: bank.count, weights: board.weights };
  }

  // One of the player's own finished rounds, question by question.
  function past(identity, roundId, req) {
    const row = db.prepare("SELECT * FROM arena_rounds WHERE id = ? AND identity_id = ? AND result IS NOT NULL").get(String(roundId || ""), identity.id);
    if (!row) throw new Refusal("没有找到这一轮。");
    const round = load(row);
    if (!round.known) throw new Refusal("题库更新过，这一轮只留下了比分，不能再翻开看题。");
    return { over: view(round, playing(identity, req)) };
  }

  // ----- HTTP ----------------------------------------------------------------------------

  // Names belong to the whole site: the default one, or the nickname picked on the front page.
  function namingOf(identityId) {
    const row = nicknames && db.prepare("SELECT nickname, nickname_locked AS locked FROM identities WHERE id = ?").get(identityId);
    return { open: nicknames, canSet: Boolean(row && !row.locked) };
  }

  const reads = {
    status: (identity, url) => {
      const round = shownTo(live(identity), url.searchParams.get("hold") === "1"); // first: a void round gives its questions back
      return {
        now: nowIso(), idleHours: IDLE_MS / HOUR, lately: round ? null : lately(identity.id), label: bank.label, rooms: bank.rooms, mean: bank.mean, count: bank.count, facts: bank.facts /* what the rules quote about the questions on stage, counted from the bank */, unused, weights: board.weights, quota: { perDay: PER_DAY, left: Math.max(0, PER_DAY - usedToday(identity.id)) },
        ...board.board(identity.id), totals: board.totals(identity.id), unfinished: round && view(round), naming: namingOf(identity.id),
      };
    },
    board: (identity) => board.board(identity.id),
    modes: (identity, url) => { // the board of one kind of question; of a reading without scoring, the rounds won and lost
      const mode = String(url.searchParams.get("mode") || "");
      if (scored(mode)) return board.modeBoard(identity.id, mode);
      const theme = ALL.includes(mode) ? cellOf(mode).theme : mode; // an older page asks by the kind
      if (!plain(theme)) throw new Refusal("没有这张榜。");
      return board.fightBoard(identity.id, theme);
    },
    record: (identity) => board.record(identity.id),
    round: (identity, url, req) => past(identity, url.searchParams.get("id"), req),
    clues: (identity, url, req) => { const locked = playing(identity, req); return locked ? { locked } : { table: CLUES }; }, // never a file the browser could fetch by itself
  };
  const writes = { start, next, answer: (identity, body) => close(identity, body, false), pass: (identity, body) => close(identity, body, true), resign };

  async function handleUserApi(req, res, url) {
    if (!bank || !url.pathname.startsWith("/api/arena/")) return false;
    const action = url.pathname.slice("/api/arena/".length);
    const handler = req.method === "GET" && Object.hasOwn(reads, action) ? reads[action] : req.method === "POST" && Object.hasOwn(writes, action) ? writes[action] : null;
    if (!handler) return false;
    const limit = checkRateLimit(req, action === "start" ? "arena_start" : "arena", action === "start" ? 30 : 240, 60); // several players may share one address
    if (!limit.allowed) {
      json(res, 429, { error: "请求过于频繁，请稍后再试。" }, { "Retry-After": String(limit.retryAfterSeconds) });
      return true;
    }
    const identity = requireIdentity(req, res);
    if (!identity) return true;
    const csrf = identity.csrf_token;
    let body = null;
    if (req.method === "POST") {
      try { body = await readJson(req); } catch { body = null; }
      // only plain values and lists of plain values: anything else has no business here
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.values(body).flat().some((value) => value !== null && typeof value === "object")) {
        json(res, 400, { error: "请求的格式不对。", csrf });
        return true;
      }
    }
    try {
      tidy(identity);
      json(res, 200, { csrf, ...(req.method === "GET" ? handler(identity, url, req) : handler(identity, body, req)) });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error; // the router logs it and answers with a plain 500
      json(res, 400, { error: error.message, ...(error instanceof Late ? { late: error.roundId } : {}), csrf });
    }
    return true;
  }

  return { init, handleUserApi, handleAdminApi: (...args) => owner.handle(...args), refresh: () => { if (board) board.refresh(); }, sweep /* by the clock, whether or not anybody comes by */, enabled: () => Boolean(bank) };
}

module.exports = { MODES, PER_DAY, NEW_PER_DAY_ADDRESS, UNUSABLE, createArenaService };
