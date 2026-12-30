import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { openPage } from "./tiny-dom.mjs";

const require = createRequire(import.meta.url);
process.env.ARENA_QUESTIONS_PER_DAY_ADDRESS = "1000"; // half the usual allowance, to keep the tests short
const { NEW_PER_DAY_ADDRESS, PER_DAY, createArenaService } = require("../src/arena.js");
const { addressBlock } = require("../src/net.js");
const core = require("../public/arena-core.js");
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

const PRIVATE = /"(right|hands|waits|ron|far|machine|sure|low|high|simple|guess|table|k|a|p|chance|kept|safe|id)":/;
const four = (n, sit = "open", room = "j") => ({
  q: { id: `F${sit}${room}${n}`, mode: "four", sit, room, target: [3], me: 0, hand: [`${n}`], options: ["1m", "2m", "3m", "4m"], ev: [] },
  a: { right: "2m", hands: { 3: [] }, waits: { 3: ["2m", "5m"] }, ron: { 3: ["2m"] }, far: { 3: 0 }, machine: n % 2 ? "2m" : "3m" }, k: { sure: 0.3 + n / 1000, p: [0.05, 0.45, 0.45, 0.05], low: 0.28, high: 0.45 - n / 1e6, guess: 0.25, table: "4m" }, // `high` and `sure` run against each other here, so that a mix-up shows
});
const filled = (n, mode = "multi") => ({
  q: { id: `${mode}${n}`, mode, sit: "riichi", room: "j", target: [3], me: 0, hand: [`${n}`], ev: [] },
  a: { right: ["2p", "5p"], hands: { 3: [] }, waits: { 3: ["2p", "5p"] }, ron: { 3: ["2p", "5p"] }, far: { 3: 0 }, machine: mode === "multi" ? ["2p", "5p", "8p"] : "5p" }, k: { sure: 2 + n / 100, p: mode === "multi" ? [[["2p", "5p"], 0.3], [["5p", "8p"], 0.15], [["8p"], 0.1], [["3s"], 0.1]] : core.TILES.map((tile) => ({ "2p": 0.3, "5p": 0.4, "1z": 0, "9m": 0 })[tile] ?? 0.03), safe: ["9m", "1z"], low: 0.12, high: mode === "multi" ? 0.355 : 0.4, guess: 0.08, table: ["3s"] },
});
const many = (count, make = four, ...rest) => Array.from({ length: count }, (_, n) => make(n, ...rest));
const MEAN = Object.fromEntries(["four", "single", "multi", "who", "ready"].flatMap((mode) => ["riichi", "open"].flatMap((sit) => ["j", "t"].map((room) => `${mode}|${sit}|${room}`))).map((key) => [key, { strong: key.startsWith("multi") ? 2 : 0.5, guess: 0.25 }]));

const ladder = core.makeLadder();
const KINDS = core.KINDS.filter((kind) => core.scored(kind.split("|")[0])), MIXED = KINDS; // the kinds that move points

// A kind can be played before its scoring is ready (NEW in arena-core.js). There is none at the moment: seven of the others stand in for one here.
const unscore = (c) => {
  const later = c.SCORED.splice(5), share = { ...c.LADDER.SHARE }, put = (x) => { for (const key of Object.keys(c.LADDER.SHARE)) delete c.LADDER.SHARE[key]; Object.assign(c.LADDER.SHARE, x); };
  c.NEW.push(...later); put({ four: 2 / 7, single: 2 / 7, multi: 1 / 7, who: 1 / 7, ready: 1 / 7 });
  return () => { c.NEW.length = 0; c.SCORED.push(...later); put(share); };
};
const unscored = (run) => async () => { const back = unscore(core); try { await run(); } finally { back(); } };

// What the site calls somebody without a nickname.
const nameFor = (nickname, who) => nickname || `逍遥雀士${sha(who).slice(0, 4)}`;

// The real service on an in-memory database. `who` is the signed-in player, `at` the address, `clock` the time.
function harness(items) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arena-"));
  let version = 0, h = null;
  const write = (list) => {
    const dir = path.join(root, String((version += 1)));
    fs.mkdirSync(dir);
    const store = new DatabaseSync(path.join(dir, "arena-bank.sqlite"));
    store.exec("CREATE TABLE meta (name TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE items (id TEXT PRIMARY KEY, cell TEXT NOT NULL, q TEXT NOT NULL, a TEXT NOT NULL, k TEXT NOT NULL, kept INTEGER NOT NULL) WITHOUT ROWID; BEGIN");
    for (const [name, value] of Object.entries({ rooms: { j: "J 桌", t: "T 桌" }, mean: MEAN, count: list.reduce((all, { q, kept = 1 }) => { const cell = `${q.mode}|${q.sit}|${q.room}`; if (kept) all[cell] = (all[cell] || 0) + 1; return all; }, {}), ...(h?.facts ? { facts: h.facts } : {}), grade: sha(JSON.stringify(list.map((x) => x.k))) })) store.prepare("INSERT INTO meta VALUES (?, ?)").run(name, JSON.stringify(value));
    const add = store.prepare("INSERT INTO items VALUES (?, ?, ?, ?, ?, ?)");
    for (const { q, a, k, kept = 1 } of list) add.run(q.id, `${q.mode}|${q.sit}|${q.room}`, JSON.stringify(q), JSON.stringify(a), JSON.stringify(k), kept);
    if (list.why) { store.exec("CREATE TABLE why (id INTEGER PRIMARY KEY, up INTEGER NOT NULL, v INTEGER NOT NULL, c TEXT NOT NULL)"); const node = store.prepare("INSERT INTO why VALUES (?, ?, ?, ?)"); for (const [id, up, v, c] of list.why) node.run(id, up, v, JSON.stringify(c)); }
    const again = list.filter((x) => x.k.of); // asked again under a new number
    if (again.length) { store.exec("CREATE TABLE roots (id TEXT PRIMARY KEY, root TEXT NOT NULL) WITHOUT ROWID"); for (const { q, k } of again) store.prepare("INSERT INTO roots VALUES (?, ?)").run(q.id, k.of); }
    store.exec("COMMIT");
    store.close();
    process.env.ARENA_BANK_ROOT = dir;
  };
  write(items);
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE identities (id TEXT, nickname TEXT, excluded_from_board INTEGER, nickname_locked INTEGER, nickname_set_at TEXT, last_seen_at TEXT); CREATE TABLE identity_cluster_members (identity_id TEXT, cluster_id TEXT, auto_enforced INTEGER); CREATE TABLE audit_logs (id TEXT PRIMARY KEY, actor_type TEXT, actor_id TEXT, action TEXT, target_type TEXT, target_id TEXT, details_json TEXT, created_at TEXT)");
  h = { db, who: "u1", at: "10.0.0.1", clock: Date.parse("2026-12-24T04:00:00Z"), step: 1000 };
  let body = null, seq = 0;
  const make = () => createArenaService({
    db, sourceRoot: root, id: (p) => `${p}_${(seq += 1)}`, nowIso: () => new Date((h.clock += h.step)).toISOString(),
    json: (res, status, data) => Object.assign(res, { status, text: JSON.stringify(data), data: JSON.parse(JSON.stringify(data)) }), readJson: async () => { if (body instanceof Error) throw body; return body; },
    requireIdentity: () => ({ id: h.who, csrf_token: "c", nickname: "另一个名字", created_at: h.born }), checkRateLimit: () => ({ allowed: true }), clientIp: () => h.at, hmac: (text) => sha(`secret|${text}`), boardCacheMs: h.cacheMs || 0, captureServerFingerprint: () => {}, nameFor,
    personIdentityIds: (who) => { const row = db.prepare("SELECT cluster_id AS c FROM identity_cluster_members WHERE identity_id = ? AND auto_enforced = 1").get(who); return row ? db.prepare("SELECT identity_id AS id FROM identity_cluster_members WHERE cluster_id = ?").all(row.c).map((x) => x.id) : [who]; },
  });
  let service = make();
  assert.equal(service.init(), true);
  h.newBank = (list) => { write(list); service = make(); service.init(); };
  h.call = async (method, route, payload) => {
    body = payload;
    const res = {};
    res.handled = await service.handleUserApi({ method }, res, new URL(`http://x/api/arena/${route}`));
    return res;
  };
  // The site owner's side of the arena.
  h.admin = async (method, route, payload) => {
    body = payload;
    const res = {};
    await service.handleAdminApi({ method }, res, new URL(`http://x/api/admin/arena/${route}`), { id: "owner" }, "c");
    return res;
  };
  h.post = async (route, payload) => (await h.call("POST", route, route === "start" ? { all: true, knows: core.KNOWS, ...payload } : payload)).data; // the present page, unless a test says otherwise
  h.get = async (route) => (await h.call("GET", route)).data;
  h.sweep = () => service.sweep();
  // Plays the live round to its end; `pick(question, seq)` gives the answer, or null to pass.
  h.play = async (round, pick) => {
    let now = round, seq = round.closed.length;
    for (;;) {
      const answer = pick(now.question, seq);
      now = await h.post(answer === null ? "pass" : "answer", { roundId: round.roundId, seq, answer });
      assert.equal(now.error, undefined);
      if (now.over) return now;
      seq += 1;
    }
  };
  return h;
}
const setup = (extra) => ({ mode: "four", sits: ["open"], rooms: ["j"], size: 10, passes: true, ...extra });
const right = () => "2m", wrong = () => "1m";
// Somebody at this level (0 is par, 1 always gets everything there is) after so many questions: so many of them that one more hardly moves him.
const stateAt = (level, n = 40, size = 1e6) => { const state = ladder.fresh(); for (const x of Object.values(state.by)) Object.assign(x, { n, full: size, judged: level * size, real: level * size }); return state; };
// The page in front of the real service.
const visitOf = async (h) => {
  let pending = 0; const kept = new Map(), localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); } }, text = (name) => fs.readFileSync(new URL(name, import.meta.url), "utf8");
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } };
  const page = openPage(text("../public/arena.html"), { localStorage, fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, status: res.status, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
  vm.createContext(page.window); for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(text(`../public/${file}`), page.window, { filename: file });
  await settle(); return { ...page, settle, press: async (el) => { assert.ok(el); el.click(); await settle(); } };
};
// Puts a player on the ladder without playing, at the given level.
const place = (h, who, level, extra = {}) => {
  const state = stateAt(level), skill = ladder.overall(state);
  h.db.prepare("INSERT INTO arena_players (identity_id, created_at, skill, state, ledger, answered) VALUES (?, '', ?, ?, ?, ?)").run(who, skill, JSON.stringify(state), JSON.stringify(core.newLedger()), extra.answered || 200);
  h.db.exec("UPDATE arena_players SET person = number WHERE person IS NULL");
  if (extra.sameAs) h.db.prepare("UPDATE arena_players SET person = (SELECT person FROM arena_players WHERE identity_id = ?) WHERE identity_id = ?").run(extra.sameAs, who);
};

test("scoring: one point a question; picking several is out of ten, in proportion, minus three per wrong tile, never below zero", () => {
  assert.equal(core.pointsFor(four(1).q, four(1).a, "2m"), 1);
  assert.equal(core.pointsFor(four(1).q, four(1).a, "1m"), 0);
  const one = filled(1, "single");
  assert.deepEqual(["2p", "5p", "8p"].map((tile) => core.pointsFor(one.q, one.a, tile)), [1, 1, 0]); // any winning tile counts
  const { q, a } = filled(1);
  const cases = [[["2p", "5p"], 10], [["2p"], 5], [["2p", "5p", "8p"], 7], [["2p", "8p"], 2], [["2p", "8p", "3s"], 0], [["8p", "3s", "4s"], 0], [core.TILES, 0], [["2p", "5p", "1z"], 7]];
  for (const [answer, points] of cases) assert.equal(core.pointsFor(q, a, answer), points, answer.join());
  assert.deepEqual([1, 2, 3, 4, 5].map((picked) => core.fillScore(1, picked, 1)), [10, 7, 4, 1, 0]);
  assert.deepEqual([1, 2, 3].map((hit) => core.fillScore(hit, hit, 3)), [3, 7, 10]);
  // blind clicking, 20 open tiles with two right ones: a single tile is the best one can do, and six or more score nothing
  const choose = (n, k) => { let out = 1; for (let i = 0; i < k; i += 1) out = (out * (n - i)) / (i + 1); return out; };
  const blind = (picked) => [1, 2].reduce((sum, hit) => sum + (hit > picked ? 0 : (choose(2, hit) * choose(18, picked - hit)) / choose(20, picked) * core.fillScore(hit, picked, 2)), 0);
  assert.equal(blind(1), 0.5);
  for (let picked = 2; picked <= 20; picked += 1) assert.ok(picked < 6 ? blind(picked) < blind(1) : blind(picked) === 0);
});

test("answers outside the options, duplicates, empty answers and things that are no tiles are refused; safe tiles are not", () => {
  assert.throws(() => core.normalizeAnswer(four(1).q, "9p"));
  const { q } = filled(1);
  for (const bad of [[], ["8z"], ["0m"], ["2p", "2p"], "2p", null]) assert.throws(() => core.normalizeAnswer(q, bad));
  assert.deepEqual(core.normalizeAnswer(q, ["5p", "3m", "2p"]), ["3m", "2p", "5p"]); // always stored in tile order
  assert.deepEqual(core.normalizeAnswer(q, ["1z", "9m"]), ["9m", "1z"]);
  const one = filled(1, "single").q;
  for (const bad of [["2p", "5p"], "8z", "", null]) assert.throws(() => core.normalizeAnswer(one, bad));
  assert.equal(core.normalizeAnswer(one, "2p"), "2p");
});

test("passes: one per ten questions to begin with, one more for every right answer, fewer when spare questions run short", () => {
  assert.deepEqual([10, 20, 50].map(core.passesFor), [1, 2, 5]);
  assert.deepEqual([10, 20, 50].map(core.sparesFor), [10, 21, 54]); // enough for somebody who gets everything right
  assert.deepEqual([0, 2, 5, 7, 10].map((points) => core.earnsPass("multi", points)), [false, false, true, true, true]); // half of the points at least
  assert.deepEqual([0, 1].map((points) => core.earnsPass("four", points)), [false, true]);
  const row = (swapped, points = 1, mode = "four") => ({ swapped, points, mode });
  assert.equal(core.passesLeft([], 41, 20), 2);
  assert.equal(core.passesLeft([row(false), row(false, 0), row(true, 0)], 41, 20), 2); // two, one used, one earned
  assert.equal(core.passesLeft([row(true, 0), row(false, 0), row(true, 0), row(false, 0)], 41, 20), 0);
  assert.equal(core.passesLeft([row(false, 5, "multi"), row(false, 4, "multi"), row(false, 1, "four"), row(false, 0, "four")], 43, 20), 4); // every question by its own measure
  assert.equal(core.passesLeft([], 21, 20), 1);
  assert.equal(core.passesLeft([row(false), row(false)], 21, 20), 1);
  assert.equal(core.passesLeft([], 20, 20), 0);
});

test("a mixed round takes turns between the kinds of opponent, no repeats, and new questions come before old ones", () => {
  const lists = ["a", "b"].map((name) => many(30).map((_, n) => `${name}${n}`)), draw = (dealtOf) => core.drawRound(lists, 20, (n) => crypto.randomInt(n), dealtOf);
  const got = draw();
  assert.equal(new Set(got).size, 20);
  assert.equal(got.filter((x) => x[0] === "a").length, 10);
  assert.ok(draw((id) => (Number(id.slice(1)) < 20 ? 1 : 0)).every((id) => Number(id.slice(1)) >= 20)); // ten new ones left on each list
  // one list twice as often as the others: in half a turn everything has come up in proportion already
  for (let i = 0; i < 40; i += 1) { const taken = core.drawRound(["a", "b", "c"].map((name) => many(30).map((_, n) => `${name}${n}`)), 8, (n) => crypto.randomInt(n), null, [2, 1, 1]).map((id) => id[0]).join(""); assert.ok(taken.slice(0, 4).split("a").length === 3 && taken.split("a").length === 5 && ["b", "c"].every((x) => taken.slice(0, 4).includes(x)), taken); }
  const short = draw((id) => (id[0] === "a" && Number(id.slice(1)) >= 5 ? 1 : 0)); // only five new ones left of one kind: the other kind takes its turns
  assert.deepEqual([short.filter((id) => id[0] === "a").length, short.filter((id) => id[0] === "a" && Number(id.slice(1)) >= 5).length], [5, 0]);
});

test("a right answer brings one more pass, and the round still ends after its ten questions", async () => {
  const h = harness(many(60));
  let now = await h.post("start", setup()), seq = 0, passes = 0;
  const { roundId } = now, left = [now.passesLeft];
  while (!now.over) {
    const passing = seq % 2 === 1 && now.passesLeft > 0;
    now = await h.post(passing ? "pass" : "answer", { roundId, seq, answer: "2m" });
    passes += passing; seq += 1;
    if (!now.over) left.push(now.passesLeft);
  }
  assert.deepEqual(left.slice(0, 5), [1, 2, 1, 2, 1]); // one to begin with, plus one, minus one, ...
  assert.deepEqual([passes, now.over.closed.length, now.over.standing.answered], [9, 19, 10]);
  assert.equal(now.over.standing.dropped.length, 9); // the machine team passed as many
  const machine = now.over.closed.filter((_, i) => !now.over.standing.dropped.includes(i)).reduce((n, x) => n + x.machinePoints, 0);
  assert.equal(now.over.standing.machine, machine);
});

// One made-up question as a reader meets it who gets `level` of the way from the simple rules (0) to the best answer there is (1), on average: usually the best answer, sometimes a poor one.
// `null` clicks at random. With a `gift` he sees more than the machine team: he answers three questions in ten differently, with something it thinks less of, and is right that much more often than it is.
// Gives his choice and what the machine team got, which always takes the best answer.
const meets = (level, q, gift = 0) => {
  const poor = q.low * 0.45, average = level === null ? q.low * 0.8 : Math.min(q.high, q.low + level * (q.high - q.low)), team = rnd() < q.high ? 1 : 0;
  if (gift && rnd() < 0.3) return [{ value: 0.8 * q.high, result: rnd() < Math.min(0.97, q.high * (1 + gift)) ? 1 : 0 }, team];
  if (rnd() < (average - poor) / (q.high - poor)) return [{ value: q.high, result: team }, team];
  return [{ value: poor, result: rnd() < poor ? 1 : 0 }, team];
};
test("passing: worth something to people who know what they cannot read, never as much as reading it, and a loss to people who pass blindly", () => {
  const player = (level, how) => mean(Array.from({ length: 30 }, () => {
    let state = ladder.fresh(), left = 2;
    for (let i = 0; i < 400; i += 1) {
      const kind = KINDS[Math.floor(rnd() * KINDS.length)], q = item(0.3, 0.6), reads = rnd() < level, passes = left > 0 && (how === "knows" ? !reads : how === "blind" && rnd() < 0.3), team = rnd() < q.high ? 1 : 0;
      if (passes) { const before = ladder.overall(state); left -= 1; assert.ok(ladder.passed(state, kind, q) <= ladder.expected(state, kind, q) + 1e-12); state = ladder.rate(state, kind, q, null, team); assert.ok(ladder.overall(state) <= before + 1e-12); continue; } // never a gain
      const value = reads ? q.high : q.low * 0.6, result = reads ? team : rnd() < value ? 1 : 0; left += result;
      state = ladder.rate(state, kind, q, { value, result }, team);
    }
    return core.pointsOf(ladder.overall(state));
  }));
  for (const level of [0.5, 0.75]) {
    const [plain, knows, blind] = [null, "knows", "blind"].map((how) => player(level, how));
    assert.ok(knows > plain - 80 && knows < plain + 450 && blind < plain && blind > plain - 450, `${level}: ${[plain, knows, blind]}`);
  }
});

test("a weak kind cannot be hidden behind passes: the more of a kind somebody passes, the less a pass is worth", () => {
  const q = item(0.15, 0.4), kind = "single|open", par = (q.low + q.high) / 2, full = q.high - par;
  let state = ladder.fresh(), last = ladder.passed(state, kind, q);
  assert.ok(Math.abs(last - (par + (1 - core.LADDER.PASS) * core.LADDER.FLOOR * full)) < 1e-12); // to begin with: three tenths of the way down
  for (let i = 0; i < 30; i += 1) { state = ladder.rate(state, kind, q, null, 1); const now = ladder.passed(state, kind, q); assert.ok(now < last); last = now; }
  assert.ok(last < q.low + 0.02); // hardly more than somebody who only goes by suji, walls and counts
  const with_ = (n, passed) => { const x = stateAt(0, n); x.by.single.passed = passed; return ladder.passed(x, kind, q); };
  assert.ok(Math.abs(with_(14, 6) - (par - 0.45 * full)) < 0.01); // three in ten passed: still about three tenths
  assert.ok(with_(40, 1) > par - 0.1 * full); // one in forty costs next to nothing
  // as good as the machine team at everything except this kind, over sixteen mixed rounds: answering it or passing it all
  const lap = core.turnsOf("mix", ["riichi", "open"]).flatMap((x) => Array.from({ length: x.times }, (_, i) => x.kinds[i % x.kinds.length]));
  const play = (passes) => mean(Array.from({ length: 12 }, () => { let s = ladder.fresh(); for (let i = 0; i < 320; i += 1) { const k = lap[i % lap.length], weak = k.startsWith("single"), team = rnd() < q.high ? 1 : 0; if (weak && passes) { s = ladder.rate(s, k, q, null, team); continue; } const value = weak ? 0.12 : q.high; s = ladder.rate(s, k, q, { value, result: weak ? (rnd() < value ? 1 : 0) : team }, team); } return core.pointsOf(ladder.overall(s)); }));
  const [answered, hidden] = [play(false), play(true)];
  assert.ok(hidden < answered + 60, `${answered} ${hidden}`);
});

test("the page's own SHA-256 agrees with node", () => {
  for (const text of ["", "abc", "J 桌|".repeat(9), "x".repeat(55), "x".repeat(56), "x".repeat(64), "x".repeat(5000)]) assert.equal(core.sha256(text), sha(text));
});

test("the wire: a question travels without its id or anything private, a passed one keeps its answer back until the round is over", async () => {
  const items = many(60), h = harness(items);
  const begun = await h.post("start", setup({ size: 20 }));
  let question = begun.question, over = null, seq = 0;
  const printed = new Map(items.map(({ q: { id, ...q }, a, k }) => [JSON.stringify(q), { id, a, k }]));
  const seen = [], dropped = [];
  while (!over) {
    assert.ok(printed.has(JSON.stringify(question)));
    seen.push(printed.get(JSON.stringify(question)));
    const passing = seq === 1 || seq === 4;
    const res = await h.call("POST", passing ? "pass" : "answer", { roundId: begun.roundId, seq, answer: "2m" });
    const { truth, ...rest } = res.data;
    if (res.data.over) { over = res.data.over; break; }
    assert.equal(truth === null, passing);
    if (!passing) assert.deepEqual(Object.keys(truth).sort(), ["far", "hands", "machine", "right", "ron", "waits"]);
    assert.doesNotMatch(JSON.stringify(rest.question), PRIVATE);
    const status = await h.get("status");
    assert.doesNotMatch(JSON.stringify(status.unfinished.question), PRIVATE);
    assert.deepEqual(status.unfinished.closed.map((x) => x.truth === null), seen.map((_, i) => i === 1 || i === 4));
    if (passing) {
      const fresh = rest.standing.dropped.filter((x) => !dropped.includes(x));
      assert.equal(fresh.length, 1);
      const open = seen.map((_, i) => i).filter((i) => !dropped.includes(i));
      assert.equal(seen[fresh[0]].k.high, Math.min(...open.map((i) => seen[i].k.high))); // the one it is least sure of, by the chance the page tells
      dropped.push(fresh[0]);
    }
    const counted = seen.filter((_, i) => !dropped.includes(i));
    assert.equal(counted.length, rest.standing.answered);
    assert.equal(rest.standing.machine, counted.filter((x) => x.a.machine === "2m").length);
    question = rest.question;
    seq += 1;
  }
  assert.equal(over.standing.answered, 20);
  assert.ok(over.closed.every((x) => x.truth)); // now everything that was closed is open
  assert.doesNotMatch(JSON.stringify(over), /"sure"|"low"|"high"|"guess"|"table"|"p"|"chance"|"kept"|"safe"|"id":/);
});

test("a round dealt before the passes went by the chance on the page keeps the order it was sealed with; new ones go by the page", async () => {
  const items = many(40), h = harness(items), at_ = new Map(items.map((x) => [x.q.id, x])), begun = await h.post("start", setup({ size: 20 })), row = h.db.prepare("SELECT order_json, salt, seal FROM arena_rounds WHERE id = ?").get(begun.roundId), order = JSON.parse(row.order_json).map((id) => at_.get(id));
  const sealBy = (key) => { const rank = []; order.map((_, i) => i).sort((a, b) => order[a].k[key] - order[b].k[key] || a - b).forEach((i, place) => { rank[i] = place; }); return core.sealOf(sha, order.map(({ q: { id, ...q }, a }, i) => core.leaf(sha, sha(JSON.stringify(q)), a.machine, rank[i], sha(`${row.salt}|${i}`)))); };
  assert.equal(row.seal, sealBy("high")); assert.notEqual(row.seal, sealBy("sure"));
  h.db.prepare("UPDATE arena_rounds SET seal = ? WHERE id = ?").run(sealBy("sure"), begun.roundId); // as if it had been sealed by the earlier estimate
  const status = await h.get("status"); assert.equal(status.unfinished.roundId, begun.roundId); let over = null, seq = 0; const dropped = [];
  while (!over) { const passing = seq === 2 || seq === 5, { data } = await h.call("POST", passing ? "pass" : "answer", { roundId: begun.roundId, seq, answer: "2m" }); if (passing) { const open = order.slice(0, seq + 1).map((_, i) => i).filter((i) => !dropped.includes(i)), now = data.standing.dropped.find((x) => !dropped.includes(x)); assert.equal(order[now].k.sure, Math.min(...open.map((i) => order[i].k.sure))); dropped.push(now); } over = data.over || null; seq += 1; }
  assert.equal(core.sealOf(sha, over.opened.map((x) => (Array.isArray(x) ? core.leaf(sha, ...x) : x))), sealBy("sure"));
  assert.equal((await h.get(`round?id=${begun.roundId}`)).over.closed.length, 22); // and it can still be looked at
});

test("the seal: salted for every round, cannot be guessed, opens to exactly what was played", async () => {
  const h = harness(many(12));
  const items = new Map(many(12).map(({ q: { id, ...q }, a }) => [sha(JSON.stringify(q)), a.machine]));
  const seals = [];
  for (const who of ["u1", "u2", "u3"]) {
    h.who = who;
    const begun = await h.post("start", setup());
    seals.push(begun.seal);
    assert.doesNotMatch(JSON.stringify(begun), /salt|grain|leaf/);
    // everything a player could try without the grain: the question in hand, every answer, every rank, no salt or a salt made of what is visible
    const print = core.sha256(JSON.stringify(begun.question));
    for (const answer of begun.question.options) for (let rank = 0; rank < 11; rank += 1) for (const grain of ["", undefined, "0", begun.roundId, begun.seal]) assert.notEqual(core.leaf(sha, print, answer, rank, grain), begun.seal);
    const { over } = await h.play(begun, right);
    assert.equal(over.opened.filter(Array.isArray).length, 10);
    assert.equal(over.opened.filter((x) => typeof x === "string").length, 2); // the unused spares stay closed (this bank only has twelve questions)
    const leaves = over.opened.map((x) => (Array.isArray(x) ? core.leaf(sha, ...x) : x));
    assert.equal(core.sealOf(sha, leaves), begun.seal);
    over.closed.forEach((x, i) => { assert.equal(over.opened[i][0], core.sha256(JSON.stringify(x.question))); assert.equal(over.opened[i][1], x.truth.machine); assert.equal(items.get(over.opened[i][0]), x.truth.machine); });
    assert.equal(new Set(over.opened.filter(Array.isArray).map((x) => x[3])).size, 10); // every question has its own grain
    const forged = over.opened.map((x, i) => (i === 0 ? core.leaf(sha, x[0], x[1] === "2m" ? "3m" : "2m", x[2], x[3]) : leaves[i]));
    assert.notEqual(core.sealOf(sha, forged), begun.seal);
  }
  assert.equal(new Set(seals).size, 3);
});

test("leaving is not a new draw: start, reload and other settings all bring back the same question", async () => {
  const h = harness([...many(60), ...many(60, filled)]);
  const begun = await h.post("start", setup({ size: 20 }));
  for (let i = 0; i < 20; i += 1) {
    const again = await h.post("start", i % 2 ? setup({ mode: "multi", sits: ["riichi"], size: 50 }) : setup({ size: 20 }));
    assert.deepEqual([again.roundId, again.resumed, again.passesLeft], [begun.roundId, true, 2]);
    assert.deepEqual(again.question, begun.question);
  }
  const next = await h.post("answer", { roundId: begun.roundId, seq: 0, answer: "2m" });
  const passed = await h.post("pass", { roundId: begun.roundId, seq: 1 });
  const back = (await h.get("status")).unfinished;
  assert.deepEqual([back.roundId, back.passesLeft, back.closed.length], [begun.roundId, 2, 2]); // two, one earned, one used
  assert.deepEqual(back.question, passed.question);
  assert.notDeepEqual(next.question, passed.question);
  assert.equal(Number(h.db.prepare("SELECT COUNT(*) AS n FROM arena_rounds").get().n), 1);
  assert.throws(() => h.db.exec("INSERT INTO arena_rounds (id, identity_id, bank_version, mode, sits, rooms, swaps, size, order_json, salt, seal, status, started_at) VALUES ('x', 'u1', '', 'four', '', '', 0, 10, '[]', '', '', 'active', '')"), /UNIQUE/);
});

test("replays, old numbers, other rounds and other players are refused", async () => {
  const h = harness(many(60));
  const a = await h.post("start", setup());
  const bad = async (route, payload) => assert.equal((await h.call("POST", route, payload)).status, 400);
  assert.equal((await h.post("pass", { roundId: a.roundId, seq: 0 })).passesLeft, 0);
  await bad("pass", { roundId: a.roundId, seq: 1 }); // no pass left
  await bad("answer", { roundId: a.roundId, seq: 0, answer: "2m" }); // already closed
  await bad("answer", { roundId: a.roundId, seq: 2, answer: "2m" }); // not there yet
  await bad("answer", { roundId: "arnd_other", seq: 1, answer: "2m" });
  h.who = "u2";
  await bad("answer", { roundId: a.roundId, seq: 1, answer: "2m" });
  await bad("resign", { roundId: a.roundId });
  assert.equal((await h.get("status")).unfinished, null);
  h.who = "u1";
  const { over } = await h.play((await h.get("status")).unfinished, right);
  await bad("answer", { roundId: a.roundId, seq: 11, answer: "2m" });
  h.who = "u2";
  assert.equal((await h.call("GET", `round?id=${over.roundId}`)).status, 400); // somebody else's round
  assert.deepEqual((await h.get("record")).rounds, []);
  const b = await h.post("start", setup({ passes: false }));
  await bad("pass", { roundId: b.roundId, seq: 0 });
});

test("resigning loses the round and the question on the table, uses up the questions, and shows nothing that was not answered", async () => {
  const h = harness(many(80));
  const begun = await h.post("start", setup({ size: 20 }));
  const first = await h.post("answer", { roundId: begun.roundId, seq: 0, answer: "2m" });
  const open = (await h.get("status")).unfinished.question;
  const res = await h.post("resign", { roundId: begun.roundId });
  assert.deepEqual([res.over.result, res.player.lost, res.player.resigned, res.machine.won], ["resigned", 1, 1, 1]);
  assert.ok(res.ladder.gain < 0); // no free way past a hard question
  assert.equal(res.player.points, first.ladder.points + res.ladder.gain);
  assert.equal(res.over.gain, first.gain + res.ladder.gain);
  assert.equal(res.over.question, null);
  assert.equal(res.over.closed.length, 1);
  assert.ok(!JSON.stringify(res).includes(JSON.stringify(open)));
  const status = await h.get("status");
  assert.deepEqual([status.unfinished, status.quota.left], [null, PER_DAY - 20]);
  for (let i = 0; i < 3; i += 1) await h.play(await h.post("start", setup({ size: 20, passes: false })), (question) => { assert.notDeepEqual(question, open); return "2m"; }); // it does not come back later
});

const item = (low, high) => ({ low, high });
const EPS = 1e-9, points = (state) => 1500 + 1000 * ladder.overall(state); // without rounding
test("the ladder, one question: a better choice never pays less, who is right never gets less than who is wrong, and there is no more at stake than there is to read", () => {
  const PAIRS = [[0.29, 0.37], [0.3, 0.6], [0.35, 0.86], [0.255, 0.3], [0.58, 0.76], [0.15, 0.26], [0.115, 0.23]];
  for (const kind of KINDS) for (const [low, high] of PAIRS) {
    const q = item(low, high), full = core.markOf(kind, q, high, 0).full, steps = [0, 0.25, 0.5, 0.75, 1].map((x) => x * high), hit = steps.map((v) => core.markOf(kind, q, v, 1)), miss = steps.map((v) => core.markOf(kind, q, v, 0)), name = `${kind} ${low} ${high}`;
    steps.forEach((v, i) => {
      assert.ok(Math.abs(hit[i].judged - full) < EPS && miss[i].judged <= full + EPS && miss[i].judged >= -core.LADDER.WORST * full - EPS, name); // right: always everything there is
      assert.ok(hit[i].real > miss[i].real && hit[i].real >= full - EPS, name);
      if (i) assert.ok(miss[i].judged >= miss[i - 1].judged - EPS && miss[i].real === miss[i - 1].real, name); // what came of it is what came of it
      if (miss[i].judged > -core.LADDER.WORST * full + EPS) { const par = ["four|riichi", "single|riichi", "multi|riichi"].includes(kind) ? low : (low + high) / 2; assert.ok(Math.abs(v * hit[i].judged + (1 - v) * miss[i].judged - (v - par) / core.LADDER.FULL[kind.split("|")[0]]) < 1e-9, name); } // on average exactly the chance that was given away
    });
    assert.ok(Math.abs(miss[4].judged - full) < EPS, name); // the best answer, whatever came of it
    for (const from of [ladder.fresh(), stateAt(-1, 30, 20), stateAt(0, 30, 20), stateAt(0.9, 30, 20)]) {
      const gain = (v, result) => points(ladder.rate(from, kind, q, { value: v, result }, 0)) - points(from);
      assert.ok(Math.min(...steps.map((v) => gain(v, 1))) >= Math.max(...steps.map((v) => gain(v, 0))) - EPS, name); // on one and the same question, right is never less than wrong
      assert.ok(steps.every((v) => gain(v, 1) > -2), name);
    }
  }
  const cost = (low, high) => -(points(ladder.rate(ladder.fresh(), "four|open", item(low, high), { value: 0.1, result: 0 }, 1)) - 1500);
  assert.ok(cost(0.29, 0.37) < 0.6 * cost(0.3, 0.68) && cost(0.29, 0.37) > 0, `${cost(0.29, 0.37)} ${cost(0.3, 0.68)}`); // little to read, little to lose
  assert.deepEqual([core.pointsOf(ladder.overall(ladder.fresh())), core.pointsOf(1), core.pointsOf(0), core.pointsOf(-1)], [1500, 2500, 1500, 770]);
  assert.ok(core.pointsOf(-6) > 0 && core.pointsOf(-0.01) < 1500);
  assert.deepEqual([20, 100, 300, 1000].map((n) => Math.round(100 * core.partOf(n))), [11, 29, 53, 78]); // what the page says about it
  assert.ok(Math.abs(Object.values(core.LADDER.SHARE).reduce((x, y) => x + y, 0) - 1) < EPS);
});

test("several tiles: on average the marks go by the average score alone, however easy it is to scrape a point; no worse on average and no less this time never gains less; another tile that cannot win never helps", () => {
  for (const sit of ["riichi", "open"]) {
    const x = filled(1), q = { ...x.q, sit }, kind = `multi|${sit}`, k = { ...x.k, high: core.chanceOf(q, x.k, x.a.machine), low: 0.12 }, pool = ["2p", "5p", "8p", "3s", "9m", "1z"], par = sit === "riichi" ? k.low : (k.low + k.high) / 2, full = (k.high - par) / core.LADDER.FULL.multi;
    const picks = Array.from({ length: 63 }, (_, i) => core.TILES.filter((tile) => pool.includes(tile) && (i + 1) >> pool.indexOf(tile) & 1)), scored = (pick) => core.pointsFor(q, x.a, pick) / 10, gain = (pick, result = scored(pick)) => ladder.overall(ladder.rate(ladder.fresh(), kind, k, { value: core.chanceOf(q, k, pick), result }, 0));
    for (const pick of picks) {
      const v = core.chanceOf(q, k, pick), mark = core.markOf(kind, k, v, scored(pick));
      assert.ok(mark.judged <= full + EPS && (scored(pick) < 1 || Math.abs(mark.judged - full) < EPS), pick.join());
      // over everything he could be waiting for (what the table leaves out is worth nothing to any of these picks)
      const worlds = k.p.concat([[["7z"], 1 - k.p.reduce((sum, w) => sum + w[1], 0)]]), mean_ = (what) => worlds.reduce((sum, [right, p]) => sum + p * core.markOf(kind, k, v, core.pointsFor(q, { right }, pick) / 10)[what], 0), miss = core.markOf(kind, k, v, 0).judged;
      if (miss > -core.LADDER.WORST * full + EPS) assert.ok(Math.abs(mean_("judged") - (full - (k.high - v) / core.LADDER.FULL.multi)) < 1e-9 || v > k.high, pick.join());
      assert.ok(Math.abs(mean_("real") - (v - par) / core.LADDER.FULL.multi) < 1e-9, pick.join());
      for (const dead of ["9m", "1z"]) if (!pick.includes(dead)) assert.ok(gain(core.TILES.filter((tile) => tile === dead || pick.includes(tile))) <= gain(pick) + EPS, `${pick} and ${dead}`);
      assert.ok(gain(pick) <= gain(["2p", "5p"]) + EPS, pick.join()); // nothing beats exactly the winning tiles
    }
    for (const [right] of k.p) { const all = picks.map((pick) => { const r = core.pointsFor(q, { right }, pick) / 10; return [Math.min(k.high, core.chanceOf(q, k, pick)), r, gain(pick, r), pick]; }); for (const a of all) for (const b of all) if (a[0] >= b[0] && a[1] >= b[1]) assert.ok(a[2] >= b[2] - EPS, `${right}: ${a[3]} against ${b[3]}`); }
    for (const [less, more] of [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 7], [7, 10]]) for (const pick of picks) assert.ok(gain(pick, more / 10) >= gain(pick, less / 10) - EPS, `${pick} ${less} ${more}`);
  }
});

test("the machine team is treated like everybody else: what it gets right and wrong moves it, equal results end up as equal points, and the order of the questions does not matter", () => {
  const paper = Array.from({ length: 3000 }, () => { const [kind, q] = made(KINDS); return [kind, q, rnd() < q.high ? 1 : 0]; }), sit = (n, answer) => points(paper.slice(0, n).reduce((s, x, i) => ladder.rate(s, x[0], x[1], answer(x, i), x[2]), ladder.fresh()));
  const best = (result) => ([, q, y]) => ({ value: q.high, result: result === undefined ? y : result });
  for (const n of [20, 100, 1000]) assert.ok(sit(n, best(0)) < sit(n, best()) - 40 && sit(n, best()) < sit(n, best(1)) - 40, `${n}: ${[sit(n, best(0)), sit(n, best()), sit(n, best(1))]}`);
  assert.ok(sit(1000, best(0)) < 1500 && sit(3000, best(0)) < 900); // always the "best" choice, and never right: down it goes
  // the same real result in every kind, only on other questions: in one question in five he took what the machine team thinks little of, and half of those were right
  const flip = new Map(); for (const kind of KINDS) { const mine = paper.map((x, i) => i).filter((i) => paper[i][0] === kind), hits = mine.filter((i) => paper[i][2]), misses = mine.filter((i) => !paper[i][2]); for (let k = 0; k * 10 < Math.min(hits.length, misses.length) * 2; k += 1) { flip.set(hits[k * 5 % hits.length], 0); flip.set(misses[k * 5 % misses.length], 1); } }
  const other = (x, i) => (flip.has(i) ? { value: 0.4 * x[1].high, result: flip.get(i) } : { value: x[1].high, result: x[2] }), apart = [100, 1000, 3000].map((n) => Math.abs(sit(n, best()) - sit(n, other)));
  assert.ok(apart[2] < 150 && apart[2] < apart[1], String(apart));
  // who really gets more right than the machine team ends up above it, although it thinks little of his choices
  const gifted = (x, i) => (i % 5 ? { value: x[1].high, result: x[2] } : { value: 0.5 * x[1].high, result: 1 });
  assert.ok(sit(1000, gifted) > sit(1000, best()) + 50, `${sit(1000, gifted)} ${sit(1000, best())}`);
  const turned = (list) => points(list.reduce((s, x) => ladder.rate(s, x[0], x[1], x[3], x[2]), ladder.fresh())), sheet = paper.slice(0, 100).map((x, i) => [...x, { value: x[1].high * (0.3 + 0.7 * ((i * 37) % 100) / 100), result: (i * 13) % 3 ? 0 : 1 }]);
  assert.ok(Math.abs(turned(sheet) - turned(sheet.slice().reverse())) < 1e-6);
});

test("the same answers are worth the same to both sides, question by question, in every kind of round", async () => {
  const items = allKinds(), h = harness(items), key = (q) => JSON.stringify(q), said = new Map(items.map(({ q: { id: _, ...q }, a }) => [key(q), a.machine]));
  for (const mode of ["mix", "four", "single", "multi", "who", "ready"]) {
    let now = await h.post("start", { mode, sits: SITS[mode] || ["riichi", "open"], rooms: ["j", "t"], size: 10, passes: false }), seq = 0;
    const { roundId } = now;
    while (!now.over) {
      now = await h.post("answer", { roundId, seq, answer: said.get(key(now.question)) });
      assert.deepEqual([now.ladder.points, now.ladder.gain, now.ladder.ledger.lead], [now.ladder.machinePoints, now.ladder.machineGain, 0], `${mode} ${seq}`);
      seq += 1;
    }
    assert.equal(now.over.result, "draw");
  }
});

test("how good a choice was: the chance of the tile, of the side, or of what several tiles bring on average", () => {
  const tile = filled(1, "single"), set = filled(1), pickFour = four(1);
  assert.equal(core.chanceOf(pickFour.q, pickFour.k, "3m"), 0.45);
  assert.deepEqual(["2p", "5p", "1s", "1z"].map((x) => core.chanceOf(tile.q, tile.k, x)), [0.3, 0.4, 0.03, 0]);
  assert.ok(Math.abs(core.chanceOf(set.q, set.k, ["2p", "5p"]) - (0.3 * 1 + 0.15 * 0.2)) < 1e-12);
  assert.ok(Math.abs(core.chanceOf(set.q, set.k, ["3s"]) - 0.1) < 1e-12);
  assert.deepEqual([0.5, 0.48, 0.3, 0.1].map((x) => core.gradeOf({ high: 0.5 }, x)), ["best", "best", "good", "poor"]);
  assert.deepEqual(core.kindsOf("mix", ["riichi", "open"]), ["four|riichi", "four|open", "single|riichi", "single|open", "multi|riichi", "multi|open", "who|open", "ready|open", "yaku|open", "flush|open", "held|riichi", "held|open", "heldfill|open", "wall|riichi", "wall|open", "value|open", "valuefill|open"]);
  assert.deepEqual([core.kindsOf("mix", ["riichi"]), core.kindsOf("multi", ["open"])], [["four|riichi", "single|riichi", "multi|riichi", "held|riichi", "wall|riichi"], ["multi|open"]]);
  assert.deepEqual([core.turnsOf("multi", ["riichi", "open"]), core.turnsOf("who", ["open"])], [[{ kinds: ["multi|riichi"], times: 1 }, { kinds: ["multi|open"], times: 1 }], [{ kinds: ["who|open"], times: 1 }]]);
  // a mixed round: twenty questions are one turn of all twelve kinds, all of them for points, and what a kind weighs in the whole is its share of them
  const turns = core.turnsOf("mix", ["riichi", "open"]), sum = (list) => list.reduce((n, x) => n + x.times, 0), isScored = (x) => core.scored(x.kinds[0].split("|")[0]);
  assert.deepEqual([sum(turns), sum(turns.filter(isScored)), new Set(turns.flatMap((x) => x.kinds)).size], [20, 20, core.KINDS.length]);
  for (const mode of core.ALL) assert.ok(Math.abs(core.LADDER.SHARE[mode] - sum(turns.filter((x) => x.kinds[0].startsWith(`${mode}|`))) / 20) < EPS, mode);
  assert.deepEqual(turns.filter((x) => x.kinds.length > 1), [{ kinds: ["multi|riichi", "multi|open"], times: 2 }, { kinds: ["held|riichi", "held|open"], times: 1 }, { kinds: ["wall|riichi", "wall|open"], times: 1 }]);
  // what a page can draw, by the version it was opened with
  assert.deepEqual([undefined, 0, 1, 2, 3, 4, 5].map((knows) => core.ALL.filter((mode) => core.canShow(mode, knows)).length), [0, 4, 4, 5, 5, 5, 12]);
  // what is read and how it is answered are chosen apart from each other: every kind stands in exactly one place
  assert.deepEqual([core.modesIn("mix", core.FORMS), core.modesIn("waits", core.FORMS), core.modesIn("waits", ["one"]), core.modesIn("mix", ["judge"]), core.modesIn("left", ["judge"])], [core.ALL, ["four", "single", "multi"], ["single"], ["who", "flush"], []]);
  assert.deepEqual([core.themeOf(["four", "multi"]), core.themeOf(["yaku", "flush"]), core.themeOf(["yaku", "value"]), core.themeOf(["steps"])], ["waits", "yakus", "mix", "tenpai"]);
  assert.deepEqual(core.turnsOf(["who", "flush"], ["riichi", "open"]), [{ kinds: ["who|open"], times: 1 }, { kinds: ["flush|open"], times: 1 }]);
});

test("how likely every option was: best first, ten at the most, and always his pick, the machine's and the right ones", () => {
  const tile = filled(1, "single"), set = filled(1), pickFour = four(1);
  assert.deepEqual(core.chancesOf(pickFour.q, pickFour.k, ["1m"]), { list: [["2m", 0.45, 1, 45], ["3m", 0.45, 1, 45], ["1m", 0.05, 3, 5], ["4m", 0.05, 3, 5]], more: 0 }); // few options: all of them; what looks the same has the same place
  const plain = core.chancesOf(tile.q, tile.k, []);
  assert.deepEqual([plain.list.length, plain.list[0], plain.list[1], plain.more], [core.TOP, ["5p", 0.4, 1, 40], ["2p", 0.3, 2, 30], 22]);
  const kept = core.chancesOf(tile.q, tile.k, ["9m", "7z", "5p"]);
  assert.deepEqual([kept.list.slice(0, 10), kept.list.slice(10), kept.more], [plain.list, [["7z", 0.03, 3, 3], ["9m", 0, 0, 0]], 21]); // outside the ten: with the place it has, or none if it had no chance at all
  // several tiles may be picked: the chance of each one, made out of the groups that hold it
  const each = Object.fromEntries(core.eachOf(set.q, set.k).map((x, i) => [core.TILES[i], x])), order = core.chancesOf(set.q, set.k, []).list.map((x) => x[0]);
  assert.deepEqual(order.slice(0, 4), ["5p", "2p", "8p", "3s"]);
  assert.deepEqual([each["9m"], each["1z"]], [0, 0]); // tiles that can never win stay at nothing
  assert.ok(Math.abs(each["5p"] - 0.45) < 0.06 && Math.abs(each["2p"] - 0.3) < 0.03 && each["7s"] > 0 && each["7s"] < 0.01, JSON.stringify([each["5p"], each["2p"], each["7s"]]));
  for (const sit of ["riichi", "open"]) {
    let last = 0;
    for (let p = 0.002; p < 0.95; p += 0.002) { const now = core.eachOf({ mode: "multi", sit }, { p: [[["1m"], p]], safe: [] })[0]; assert.ok(now > last && now < 1, `${sit} ${p}`); last = now; } // more in the groups is never less on the page
  }
});

test("percentages as they are written: the options of which exactly one is right add up to a hundred, a small chance is never written as none", () => {
  const two = { mode: "ready", sit: "open", options: ["yes", "no"] }, four_ = { mode: "four", options: ["1m", "2m", "3m", "4m"] }, fill = { mode: "single" };
  assert.deepEqual(core.percentsOf(two, [0.8748, 0.1252]), [87, 13]); // not 87 and 13 by luck: rounding each one gives 87 and 13 here, and 88 and 13 for the next
  assert.deepEqual(core.percentsOf(two, [0.875, 0.125]), [88, 12]);
  assert.deepEqual(core.percentsOf(four_, [0.4367, 0.2, 0.19, 0.1733]), [44, 20, 19, 17]);
  assert.deepEqual(core.percentsOf(four_, [0.6956, 0.0681, 0.229, 0.0073]), [69, 7, 23, null]);
  assert.deepEqual(core.percentsOf(fill, [0.0004, 0.0096, 0.01, 0.294, 0]), [null, null, 1, 29, 0]); // nothing is only what cannot be
  for (let i = 0; i < 3000; i += 1) {
    const n = i % 2 ? 2 : 4, raw = Array.from({ length: n }, () => rnd() ** 3 + 1e-4), all = raw.reduce((x, y) => x + y, 0), p = raw.map((x) => x / all), out = core.percentsOf(n === 2 ? two : four_, p), sum = out.reduce((x, y) => x + (y ?? 0), 0), small = out.filter((x) => x === null).length;
    assert.ok(small ? sum <= 100 && sum >= 100 - small : sum === 100, `${p} ${out}`);
    p.forEach((x, a) => p.forEach((y, b) => assert.ok(!(x > y) || (out[a] ?? 0.5) >= (out[b] ?? 0.5), `${p} ${out}`))); // more is never written as less
  }
  assert.deepEqual([core.fine(0.0004), core.fine(0.00963), core.fine(0.2076), core.fine(0)], [0.0004, 0.0096, 0.208, 0]);
});

test("the chance of every option comes with the answer and never before it; for a passed question once the round is over", async () => {
  const h = harness(many(60, filled, "single")), open = await h.post("start", setup({ mode: "single", sits: ["riichi"], size: 10 })), { roundId } = open;
  assert.doesNotMatch(JSON.stringify(open), /"chances":/);
  const dead = await h.post("answer", { roundId, seq: 0, answer: "9m" }), passed = await h.post("pass", { roundId, seq: 1 });
  assert.deepEqual([dead.chances.list.length, dead.chances.list[0], dead.chances.list.at(-1), passed.chances], [11, ["5p", 0.4, 1, 40], ["9m", 0, 0, 0], null]);
  assert.doesNotMatch(JSON.stringify([dead.question, passed.question]), /chances/);
  assert.deepEqual((await h.get("status")).unfinished.closed.map((x) => x.chances), [dead.chances, null]); // the same after a reload, and the passed one still says nothing
  let last = null;
  for (let seq = 2; !last?.over; seq += 1) last = await h.post("answer", { roundId, seq, answer: "2p" });
  assert.ok(last.over.closed.every((x) => x.truth && x.chances.list[0][0] === "5p"));
  assert.deepEqual([last.over.closed[1].passed, last.over.closed[1].chances.list.length], [true, 10]);
});

test("fill-in: every tile can be picked, without a word beforehand; a tile that could never win scores nothing, costs points, and is explained afterwards", async () => {
  const h = harness([...many(40, filled, "single"), ...many(40, filled)]);
  const single = await h.post("start", setup({ mode: "single", sits: ["riichi"], passes: false }));
  assert.equal(core.openOf(single.question).length, 34);
  assert.ok(!("safe" in single.question) && !/safe|dead/.test(JSON.stringify(single)));
  const blind = await h.post("answer", { roundId: single.roundId, seq: 0, answer: "1z" });
  assert.deepEqual([blind.points, blind.dead, blind.grade], [0, ["1z"], "poor"]);
  assert.deepEqual((await h.post("answer", { roundId: single.roundId, seq: 1, answer: "3s" })).dead, []);
  h.who = "u2"; // somebody else, at the same point, with a tile that wins now and then
  const fair = await h.post("answer", { roundId: (await h.post("start", setup({ mode: "single", sits: ["riichi"], passes: false }))).roundId, seq: 0, answer: "2p" });
  assert.ok(blind.gain < fair.gain && blind.gain <= -40, `${blind.gain} ${fair.gain}`); // not seeing a safe tile is the worst choice there is
  h.who = "u1";
  await h.play((await h.get("status")).unfinished, () => "5p");
  const multi = await h.post("start", setup({ mode: "multi", sits: ["riichi"], passes: false }));
  const mixed = await h.post("answer", { roundId: multi.roundId, seq: 0, answer: ["2p", "5p", "9m", "1z"] });
  assert.deepEqual([mixed.points, mixed.dead], [4, ["9m", "1z"]]); // ten, minus three for each
  assert.match((await h.call("POST", "answer", { roundId: multi.roundId, seq: 1, answer: ["2p", "8z"] })).data.error, /这张牌不能选/); // still only real tiles
});

test("one champion for everybody: starts at 1500, moves with every question anybody plays, and all players see the same number", async () => {
  const h = harness(many(200)), champion = async (who) => { h.who = who; const { machine, player } = await h.get("status"); return [machine.points, machine.answered, player.points]; };
  assert.deepEqual([await champion("u1"), await champion("u2")], [[1500, 0, 1500], [1500, 0, 1500]]);
  h.who = "u1";
  let now = await h.post("start", setup({ size: 20 })), seq = 0, last = 1500;
  const { roundId } = now;
  while (!now.over) {
    h.who = "u1";
    now = await h.post(seq === 3 ? "pass" : "answer", { roundId, seq, answer: "2m" });
    seq += 1;
    const [seen, answered, own] = await champion("u2"); // somebody else, looking on
    assert.deepEqual([seen, answered, own], [now.ladder.machinePoints, seq, 1500]);
    last = seen;
  }
  assert.ok(last > 1550, String(last));
  h.who = "u2";
  const { player, machine } = await h.play(await h.post("start", setup({ size: 20 })), wrong);
  assert.ok(machine.points > last && player.points < 1300, `${machine.points} ${player.points}`); // the next challenger meets the same one, and it goes on from there
  assert.deepEqual((await champion("u1")).slice(0, 2), [machine.points, 41]);
  h.newBank(many(200).map((x) => ({ ...x, k: { ...x.k, low: 0.2 } }))); // worked out again with everything else
  const [points, answered] = await champion("u3");
  assert.ok(points > 1500 && answered === 41);
});

const judged = (h, who, better = true) => h.db.prepare("UPDATE arena_players SET beaten = ?, ledger = ? WHERE identity_id = ?").run(better ? 420 : 0, JSON.stringify(better ? { ...core.newLedger(), n: 500, lead: 80, beaten: 420, holds: 1 } : core.newLedger()), who);

test("points rank people only: the machine team has no place, and it is the champion until the account names somebody better", async () => {
  const h = harness(many(60)), title = async () => { const { champion: x, beaten } = await h.get("status"); return [x.name, x.machine, x.you, x.points, beaten]; }, order = async () => (await h.get("board")).top.map((x) => [x.name, x.machine, x.rank]), human = (who) => nameFor(null, who), gap = async (who) => { h.who = who; const { rank, best } = (await h.get("status")).player; return [rank, best]; };
  assert.deepEqual([await title(), await order(), (await h.get("board")).players], [["机器队", true, false, null, 0], [], 0]); // nobody has played, as after a reset: it is there from the start
  const { over } = await h.play(await h.post("start", setup({ passes: false })), wrong);
  assert.equal(over.result, "loss");
  const early = await h.get("board");
  assert.deepEqual([await order(), early.players, early.placed, early.player.rank, early.player.why, early.player.more], [[[human("u1"), false, null]], 1, 0, null, "few", 10]); // ten answers: on the board, without a place
  await h.play(await h.post("start", setup({ passes: false })), wrong);
  const alone = await h.get("board");
  assert.deepEqual([await order(), alone.players, alone.placed, alone.player.rank, alone.player.best, alone.player.more, "rank" in alone.machine], [[[human("u1"), false, 1]], 1, 1, 1, null, 0, false]); // poor answers, and still the first of the people
  for (const [who, level] of [["a", 3], ["b", 2.5], ["c", -0.4]]) place(h, who, level); // far more points than the machine team can have
  assert.deepEqual([(await order()).map((x) => x[0]).slice(0, 2), await title()], [["a", "b"].map(human), ["机器队", true, false, null, 0]]); // points alone do not make anybody the champion
  assert.deepEqual([await gap("a"), await gap("b"), await gap("c")].map(([rank, best]) => [rank > 2 ? 3 : rank, best]), [[1, null], [2, 4500], [3, 4500]]); // how far everybody is from the best of the people
  judged(h, "b"); h.who = "u1";
  assert.deepEqual(await title(), [human("b"), false, false, 4000, 1]); // real hits do, whoever has more points
  judged(h, "a"); h.who = "a";
  assert.deepEqual(await title(), [human("a"), false, true, 4500, 2]); // of two, the one with more points
  judged(h, "a", false);
  assert.deepEqual(await title(), [human("b"), false, false, 4000, 1]); // and back when it is caught up with
  h.db.prepare("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('b', NULL, 1)").run();
  assert.deepEqual(await title(), ["机器队", true, false, null, 0]); // whoever is off the board cannot hold the title
  for (let i = 0; i < 12; i += 1) place(h, `x${i}`, 1.5 + i / 10);
  const crowd = await h.get("board");
  assert.deepEqual([crowd.top.length, crowd.top.some((x) => x.machine)], [10, false]); // ten are listed, all of them people
});

test("the page keeps the machine team's points out of sight: the share of rounds it has won instead, everybody against the best of the people", async () => {
  const h = harness(many(60));
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  h.who = "z"; const { machine } = await h.play(await h.post("start", setup({ passes: false })), wrong); h.who = "u1"; // so that the machine team has answered something
  for (let i = 0; i < 7; i += 1) place(h, `p${i}`, -0.02 * (i + 1));
  let pending = 0;
  const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } }, { $, $$ } = page, look = async () => { for (const tick of page.ticks) tick(); await settle(); return $$("#topBoard .lines .line").filter((x) => !x.classList.contains("head")).map((x) => [x.querySelector("i").textContent, x.querySelector("bdi").textContent, x.querySelectorAll("em").map((y) => y.textContent).join()]); }, front = () => $("#tallyAll").textContent;
  vm.createContext(page.window);
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
  await settle();
  const name = (who) => nameFor(null, who), say = "积分只给人排名，机器队不参加。和它打，一轮一轮分胜负：同样的题，谁答对得多谁赢。", out = () => assert.ok(!$("#lobby").textContent.includes(String(machine.points)), "the machine team's points are in sight");
  assert.deepEqual(await look(), [["擂主", "机器队", ""], ...[0, 1, 2, 3, 4].map((i) => [String(i + 1), name(`p${i}`), ""])]); // apart from the places, which start with the best of the people
  assert.match(front(), new RegExp(`^擂主机器队按轮胜率100%榜首${name("p0")}积分1480您.*还没上榜人人从 1500 分起步，答一题就上榜。.*${say}$`));
  assert.deepEqual(["guard", "lead", "mine"].map((cls) => $$(`#tallyAll .${cls}`).map((x) => x.querySelector("em").textContent).join()), ["擂主", "榜首", "您"]); // three people, three colours
  assert.match($("#topBoard h3").textContent, /^排行榜积分只给人排名，一共 8 人/);
  assert.match($("#topBoard .line.boss").textContent, /^擂主机器队10 题1 胜 0 平 0 负按轮胜率100%$/); out();
  $("#topBoard .line.boss").click(); await settle(); // only for whoever opens it, in small print
  assert.match($("#topBoard .line-more").textContent, new RegExp(`^玩法答了正确率读铳牌 · 四选一10 题\\d+%一共 10 题，正确率 \\d+%。积分 ${machine.points}，只供参考，不参加排名。$`)); assert.ok($("#topBoard .line-more .fine"));
  $("#topBoard .line.boss").click(); await settle(); assert.equal($("#topBoard .line-more"), null); out();
  place(h, "a", 3); place(h, "b", 2.5);
  assert.deepEqual((await look()).slice(0, 3), [["擂主", "机器队", ""], ["1", name("a"), ""], ["2", name("b"), ""]]); // more points than it has change nothing for it
  assert.match(front(), new RegExp(`^擂主机器队按轮胜率100%榜首${name("a")}积分4500您`));
  h.db.exec("UPDATE arena_players SET won = 19, drawn = 4, lost = 1 WHERE number = 0"); await look(); assert.match(front(), /^擂主机器队按轮胜率79%榜首/); // nineteen of twenty-four; a draw is no win
  judged(h, "b");
  assert.deepEqual((await look()).slice(0, 3), [["对手", "机器队", ""], ["1", name("a"), ""], ["2", name("b"), "擂主"]]);
  assert.match(front(), new RegExp(`^擂主${name("b")}总账判胜对手机器队按轮胜率79%榜首${name("a")}积分4500您.*总账上胜过它的有 1 人，擂主换人了。$`));
  judged(h, "a");
  assert.deepEqual((await look()).slice(1, 3), [["1", name("a"), "擂主"], ["2", name("b"), "总账判胜"]]); assert.match(front(), /总账上胜过它的有 2 人，积分最高的当擂主。$/);
  place(h, "u1", -0.5); await look();
  assert.match(front(), new RegExp(`榜首${name("a")}积分4500您${name("u1")}积分\\d+人类队第 10 名，离榜首 \\d+ 分。`));
  h.db.exec("UPDATE arena_players SET skill = 4 WHERE identity_id = 'u1'"); await look();
  assert.match(front(), new RegExp(`榜首您${name("u1")}积分5500人类队第 1 名。`)); assert.deepEqual([$$("#tallyAll .both").length, $$("#tallyAll .mine").length], [1, 0]); // one line with both labels, not the same one twice
  h.db.exec("DELETE FROM arena_answers; DELETE FROM arena_rounds; DELETE FROM arena_players WHERE number > 0; UPDATE arena_players SET skill = 0, answered = 0, won = 0, drawn = 0, lost = 0"); // everything wiped
  assert.deepEqual(await look(), []); assert.match(front(), new RegExp(`^擂主机器队等人来打擂您.*还没上榜.*${say}$`)); assert.match($("#topBoard").textContent, /还没有人上榜。答完第一题就上榜/);
  assert.doesNotMatch($("#lobby").textContent, /NaN|undefined|null/);
});

test("what the machine team gets wrong costs it points, like everybody else", async () => {
  const h = harness(many(400)), said = many(400).map(({ q: { id: _, ...q }, a }) => [JSON.stringify(q), a]), key = new Map(said), run = async (who, want) => { h.who = who; const out = []; for (let i = 0; i < 6; i += 1) { let now = await h.post("start", setup({ size: 20, passes: false })), seq = 0; const { roundId } = now; while (!now.over) { const truth = key.get(JSON.stringify(now.question)); now = await h.post("answer", { roundId, seq, answer: truth.machine }); if (want) out.push([now.machinePoints, now.ladder.machineGain]); seq += 1; } } return out; };
  const moves = await run("u1", true), late = moves.slice(60), of = (y) => mean(late.filter((x) => x[0] === y).map((x) => x[1]));
  assert.ok(of(1) > of(0) + 3 && of(0) < 0, `${of(1)} ${of(0)}`);
});

test("an old question moves nobody", async () => {
  const h = harness(many(60));
  h.db.prepare("INSERT INTO arena_dealt SELECT 'Fopenj' || value, 1 FROM json_each(?)").run(JSON.stringify(Array.from({ length: 60 }, (_, i) => i)));
  h.newBank(many(60));
  const before = (await h.get("status")).machine;
  const begun = await h.post("start", setup());
  assert.equal((await h.post("answer", { roundId: begun.roundId, seq: 0, answer: "2m" })).counted, false);
  assert.deepEqual([(await h.get("status")).machine.points, (await h.get("status")).machine.answered], [before.points, before.answered]);
});

test("a mixed round: all kinds of question take turns, one point each, and every answer goes to its own kind", async () => {
  const h = harness(allKinds()), { over } = await h.play(await h.post("start", { mode: "mix", sits: ["riichi", "open"], rooms: ["j", "t"], size: 20, passes: false, all: true }), (q) => anything(q));
  const count = {};
  for (const { question } of over.closed) count[`${question.mode}|${question.sit}`] = (count[`${question.mode}|${question.sit}`] || 0) + 1;
  assert.ok(Object.keys(count).every((kind) => core.kindsOf("mix", ["riichi", "open"]).includes(kind)));
  assert.ok(core.turnsOf("mix", ["riichi", "open"]).every(({ kinds, times }) => kinds.reduce((n, kind) => n + (count[kind] || 0), 0) === times), JSON.stringify(count));
  const share = (key) => Math.round(10 * over.closed.reduce((n, x) => n + x[key] / core.fullOf(x.question.mode), 0)) / 10; // half of what several tiles are worth is half a point
  assert.deepEqual([over.standing.mine, over.standing.machine, over.standing.mine % 1 === 0], [share("points"), share("machinePoints"), ((count["multi|riichi"] || 0) + (count["multi|open"] || 0)) % 2 === 0]);
  assert.equal(over.result, over.standing.mine > over.standing.machine ? "win" : over.standing.mine < over.standing.machine ? "loss" : "draw");
  assert.deepEqual([over.fair.parts.map((x) => x.mode), over.fair.parts.reduce((n, x) => n + x.n, 0)], [core.ALL, 20]);
  const paid = over.closed.filter((x) => core.scored(x.question.mode));
  assert.deepEqual([over.fair.n, Math.round(10 * over.fair.got) / 10], [20, Math.round(10 * paid.reduce((n, x) => n + x.points / core.fullOf(x.question.mode), 0)) / 10]);
  assert.ok(over.fair.parts.every((x) => x.share > 0 && x.share <= 100));
  assert.ok(over.closed.every((x) => x.points <= core.fullOf(x.question.mode)) && over.fair.best <= 20);
  const { player, rounds } = await h.get("record");
  assert.deepEqual(player.byMode.map((x) => [x.mode, x.answered]), core.ALL.map((mode) => [mode, (count[`${mode}|riichi`] || 0) + (count[`${mode}|open`] || 0)]));
  assert.deepEqual([rounds[0].mode, rounds[0].mine, rounds[0].machine], ["mix", over.standing.mine, over.standing.machine]); // kept with its tenths
  assert.equal((await h.get("status")).totals.mix, undefined);
  h.who = "u2";
  const only = await h.post("start", { mode: "mix", sits: ["riichi"], rooms: ["j"], size: 10, passes: true, all: true });
  await h.play(only, (q) => { assert.ok(["four", "single", "multi", "held", "wall"].includes(q.mode) && q.sit === "riichi"); return q.options ? q.options[0] : q.mode === "multi" ? ["2p", "5p"] : "2p"; });
});

test("questions that cannot tell strong players apart are never dealt, but old rounds that had them can still be opened", async () => {
  const all = many(60), h = harness(all);
  const { over } = await h.play(await h.post("start", setup({ passes: false })), right);
  h.newBank(all.map((x, i) => ({ ...x, kept: i % 2 }))); // half of them go
  const hands = new Set(all.filter((_, i) => i % 2).map((x) => JSON.stringify(x.q.hand)));
  const status = await h.get("status");
  assert.ok(Object.values(status.unused).reduce((x, y) => x + y, 0) <= 30);
  assert.equal((await h.get(`round?id=${over.roundId}`)).over.closed.length, 10);
  for (let i = 0; i < 2; i += 1) await h.play(await h.post("start", setup({ passes: false })), (question) => { assert.ok(hands.has(JSON.stringify(question.hand))); return "2m"; });
});

test("new difficulties or a new formula: all points are worked out again from the first answer, everything else stays", async () => {
  const all = many(200), h = harness(all), tell = async (who) => { h.who = who; const { player, rounds } = await h.get("record"); return { points: player.points, answered: player.answered, tally: [player.won, player.drawn, player.lost], ledger: player.ledger, gains: rounds.map((x) => x.gain), sum: 1500 + rounds.reduce((n, x) => n + x.gain, 0) }; };
  for (const [who, answers] of [["u1", ["2m"]], ["u2", ["1m", "2m"]]]) { let turn = 0; const answer = () => answers[turn++ % answers.length]; h.who = who; await h.play(await h.post("start", setup({ size: 20 })), answer); const { roundId } = await h.post("start", setup()); await h.post("pass", { roundId, seq: 0 }); await h.play((await h.get("status")).unfinished, answer); }
  const before = [await tell("u1"), await tell("u2")];
  assert.ok(before[0].points > 1550 && before[1].points < 1450);
  h.newBank(all); // the same difficulties: nothing moves
  assert.deepEqual([await tell("u1"), await tell("u2")], before);
  h.newBank(all.map((x) => ({ ...x, k: { ...x.k, low: 0.2 } }))); // harder for simple rules than we thought
  const after = [await tell("u1"), await tell("u2")];
  after.forEach((x, i) => { assert.equal(x.sum, x.points); assert.notEqual(x.points, before[i].points); assert.deepEqual([x.answered, x.tally, x.ledger.n], [before[i].answered, before[i].tally, before[i].ledger.n]); });
  h.newBank(all); // and back again
  assert.deepEqual([await tell("u1"), await tell("u2")], before);
  assert.throws(() => h.newBank(all.slice(100)), /does not hold the questions of \d+ answers/); // half of the questions are gone: refused, and nothing has changed
  h.newBank(all);
  assert.deepEqual([await tell("u1"), await tell("u2")], before);
  process.env.ARENA_ALLOW_LOST = "1"; // unless that is what the owner wants: then their answers count for nothing, and nothing breaks
  h.newBank(all.slice(100));
  delete process.env.ARENA_ALLOW_LOST;
  const less = await tell("u1");
  assert.equal(less.sum, less.points);
  assert.ok(less.answered < before[0].answered);
});

// A small season on made-up questions: readers of every level, each question with its own difficulty.
let dice = 3;
const rnd = () => { dice = (dice * 1664525 + 1013904223) % 4294967296; return dice / 4294967296; };
const mean = (v) => v.reduce((x, y) => x + y, 0) / v.length;
const made = (kinds = KINDS) => { const kind = kinds[Math.floor(rnd() * kinds.length)], base = /who|ready/.test(kind) ? 0.5 : 0.2, high = base + 0.12 + (0.8 - base) * rnd() ** 1.6; return [kind, { low: base + 0.3 * (high - base), high }]; };
const climb = (level, n, kinds, gift) => {
  let state = ladder.fresh();
  for (let i = 0; i < n; i += 1) { const [kind, q] = made(kinds); state = ladder.rate(state, kind, q, ...meets(level, q, gift)); }
  return core.pointsOf(ladder.overall(state));
};
const average = (...args) => mean(Array.from({ length: 24 }, () => climb(...args)));
test("one round of twenty is enough to put people in order", () => {
  const groups = [1, 0.6, 0.2, null].map((level) => Array.from({ length: 60 }, () => climb(level, 20, MIXED)));
  for (let i = 1; i < groups.length; i += 1) {
    const order = mean(groups[i - 1].flatMap((x) => groups[i].map((y) => (x > y ? 1 : x === y ? 0.5 : 0))));
    assert.ok(order > (i === 3 ? 0.55 : 0.75), `${i}: ${order} ${groups.map(mean)}`);
  }
  const equal = average(1, 600, MIXED), above = average(1, 600, MIXED, 0.5);
  assert.ok(above > equal + 60, `${above} ${equal}`); // who really sees more gets above it
});
test("the ladder measures reading: strongly tied to skill, clicking at random sinks, playing more does not help", () => {
  const levels = Array.from({ length: 200 }, (_, i) => i / 200), scores = levels.map((s) => climb(s, 200));
  const dx = levels.map((x) => x - mean(levels)), dy = scores.map((y) => y - mean(scores)), tie = dx.reduce((sum, x, i) => sum + x * dy[i], 0) / Math.sqrt(dx.reduce((s, x) => s + x * x, 0) * dy.reduce((s, y) => s + y * y, 0));
  assert.ok(tie > 0.88, `correlation ${tie}`);
  assert.ok(average(null, 300) < 1000); // clicking at random
  assert.ok(average(null, 1500) < average(null, 300)); // ... and more of it makes it worse
  assert.ok(Math.abs(average(0.6, 400) - average(0.6, 1500)) < 90); // the same reader, many times the questions
  const equal = average(1, 1500); assert.ok(equal > 2300 && equal < 2650, String(equal)); // as good as the machine team
});

test("no kind of round is a short cut: one kind alone gets nobody to the top, whichever it is, and simple rules stay simple rules", () => {
  const always = (kinds, n, pick) => { let s = ladder.fresh(); for (let i = 0; i < n; i += 1) { const q = item(0.2, 0.5), y = i % 2; s = ladder.rate(s, kinds[i % kinds.length], q, { value: pick(q), result: pick(q) === q.high ? y : i % 5 ? 0 : 1 }, y); } return core.pointsOf(ladder.overall(s)); };
  const MODES = ["four", "single", "multi", "who", "ready"], best = (q) => q.high, plain = (q) => q.low, alone = MODES.map((mode) => always(core.kindsOf(mode, ["riichi", "open"]), 1500, best)), all = always(core.kindsOf("mix", ["riichi", "open"]), 1500, best);
  assert.ok(Math.min(...alone) > 1800 && Math.max(...alone) < 2100 && all > 2400 && all < 2550, `${alone} ${all}`);
  const early = MODES.map((mode) => always(core.kindsOf(mode, ["riichi", "open"]), 20, best)); // after one round already
  assert.ok(Math.min(...early) > 1650 && Math.max(...early) < 1950, String(early));
  // suji, walls and tile counts, on hands in riichi only, where they go a long way: no more than par
  for (const kinds of [["single|riichi"], ["four|riichi", "single|riichi", "multi|riichi"]]) assert.ok(always(kinds, 300, plain) < 1530, `${kinds} ${always(kinds, 300, plain)}`);
});

// One player against the machine team: `chance` of being right for either side, `n` questions, looking after every one.
const account = (mine, machine, n, start = core.newLedger()) => { let book = start; for (let i = 0; i < n && !book.beaten; i += 1) book = core.enter(book, (rnd() < mine ? 1 : 0) - (rnd() < machine ? 1 : 0)); return book; };
test("the account against the machine team: a lucky start proves nothing, stopping early does not help, and a better reader is found out", () => {
  let lucky = core.newLedger();
  for (let i = 1; i <= 99; i += 1) { lucky = core.enter(lucky, i <= 5 ? 1 : 0); assert.equal(core.ledgerView(lucky).better, null); } // five questions right that the machine team got wrong
  assert.ok(core.ledgerView(lucky).pull < 0.5);
  const equal = Array.from({ length: 700 }, () => account(0.45, 0.45, 1200));
  assert.ok(equal.filter((book) => book.beaten).length / equal.length < 0.02, "equally good readers are hardly ever called better, although we look after every question");
  assert.ok(equal.some((book) => book.lead > 20)); // some of them were well ahead
  const better = Array.from({ length: 40 }, () => account(0.6, 0.4, 1500)), worse = Array.from({ length: 40 }, () => core.ledgerView(account(0.3, 0.45, 1500)));
  assert.ok(better.every((book) => book.beaten >= 100));
  assert.ok(worse.every((view) => view.better !== "you") && worse.filter((view) => view.better === "machine").length > 36);
  assert.deepEqual(core.ledgerView(better[0]), { n: better[0].n, lead: Math.round(better[0].lead * 10) / 10, better: "you", pull: 1, beaten: better[0].n, passed: 0, paid: 0 });
  // the badge goes when the lead is gone, and comes back only with new proof
  let book = better[0];
  for (let i = 0; i < 4000 && core.ledgerView(book).better; i += 1) book = core.enter(book, i % 4 ? 0 : -1);
  assert.ok(core.ledgerView(book).better === null && core.ledgerView(book).beaten === better[0].n);
  for (let i = 0; i < 4000 && !core.ledgerView(book).better; i += 1) book = core.enter(book, i % 4 ? 0 : 1);
  assert.equal(core.ledgerView(book).better, "you");
  // passing: a passed question is worth a little less than the machine team gets there on average. Whoever reads exactly as well and passes at random is not called worse for it, and passing the hard ones earns nobody the badge
  const passing = (passes) => { let x = core.newLedger(), called = null; for (let i = 0; i < 1000; i += 1) { const chance = 0.15 + 0.6 * rnd(), mine = rnd() < chance ? 1 : 0, theirs = rnd() < chance ? 1 : 0; x = passes(chance) ? core.enter(x, chance - 0.07 - theirs, 1) : core.enter(x, mine - theirs); called = called || core.ledgerView(x).better; } return [called, x]; };
  const count = (list, who) => list.filter(([called]) => called === who).length, random = Array.from({ length: 400 }, () => passing(() => rnd() < 0.3)), picky = Array.from({ length: 400 }, () => passing((chance) => chance < 0.33));
  for (const list of [random, picky]) assert.ok(count(list, "machine") <= 10 && count(list, "you") <= 8, `${count(list, "machine")} ${count(list, "you")}`);
  // a question nobody answered proves nothing for whoever passed it, whatever the number says: just short of the badge, a pass does not bring it
  { let x = core.newLedger(); for (let i = 0; i < 100; i += 1) x = core.enter(x, i < 80 ? 0 : 1); while (x.holds) x = core.enter(x, -1); const purse = (y) => y.you.reduce((a, b) => a + b, 0), near = x; for (const gap of [0.7, 0, -0.2]) { const y = core.enter(near, gap, 1); assert.ok(purse(y) <= purse(near) && !y.holds && y.n === near.n && y.lead === near.lead && y.paid === Math.min(0, gap), String(gap)); } }
  { let x = core.newLedger(); for (let i = 0; i < 3000; i += 1) x = i % 3 ? core.enter(x, i % 2 ? 1 : -1) : core.enter(x, 0.3, -1); const { better, n, passed, paid } = core.ledgerView(x); assert.deepEqual([better, n, passed, paid], [null, 2000, 1000, 300]); } // the machine team's own account: what others pass is no proof that it reads better
  assert.ok(mean(random.map(([, x]) => x.paid)) < -15 && Math.abs(mean(random.map(([, x]) => x.lead))) < 3); // what passing costs is shown, apart from the questions both answered
  const late = Array.from({ length: 30 }, () => account(0.62, 0.4, 3000, account(0.25, 0.45, 300))); // three hundred bad questions first
  assert.ok(late.filter((book) => book.beaten).length > 27);
});

test("every answer settles at once: points, place, the machine's own account; passes move nothing; the round adds up", async () => {
  const h = harness([...many(200), ...many(60, filled)]);
  for (let i = 0; i < 30; i += 1) place(h, `p${i}`, i / 50 - 0.2);
  const begun = await h.post("start", setup({ size: 20 }));
  let points = 1500, team = 1500, sum = 0, seq = 0, res = null;
  { const { player, machine } = await h.get("status"); assert.deepEqual([player.points, machine.points], [1500, 1500]); } // nobody starts behind
  for (const answer of ["2m", "2m", null, "1m", "2m"]) {
    const before = (await h.get("status")).machine.ledger.n;
    res = await h.post(answer ? "answer" : "pass", { roundId: begun.roundId, seq, answer });
    seq += 1;
    const status = await h.get("status");
    assert.equal(status.machine.points, res.ladder.machinePoints);
    assert.equal(status.machine.points, team + res.ladder.machineGain); // the machine team answers every question
    team = status.machine.points;
    if (!answer) { assert.ok(res.gain < 0 && res.gain > -30, String(res.gain)); points += res.gain; sum += res.gain; assert.deepEqual([res.ladder.points, status.player.points, status.player.answered, status.machine.ledger.n, status.player.ledger.passed], [points, points, 2, before, 1]); continue; } // a pass costs a little and is no answer
    assert.equal(Math.sign(res.gain), answer === "2m" ? 1 : -1);
    points += res.gain; sum += res.gain;
    assert.deepEqual([res.ladder.points, status.player.points, status.unfinished.gain], [points, points, sum]);
    assert.equal(Math.sign(res.ladder.moved) * Math.sign(res.gain) >= 0, true);
    assert.equal(status.machine.ledger.n, before + 1);
    assert.ok(res.expected > 0.28 && res.expected < 0.45 && res.ladder.expected === res.expected);
    assert.deepEqual([res.ladder.rank, res.ladder.players, res.ladder.next], [status.player.rank, 31, status.player.next]); // a place from the first answer on
    assert.ok(res.ladder.next === null || res.ladder.next >= points);
    assert.deepEqual([res.ladder.ledger, status.machine.ledger.n], [status.player.ledger, status.player.ledger.n]);
  }
  assert.ok(res.ladder.rank <= 31 && Math.abs(points - 1500) < 200, String(points)); // four choices, one of them poor
  { const { ledger } = (await h.get("status")).player; assert.deepEqual([ledger.n, ledger.passed, ledger.paid < 0 && ledger.paid > -0.5], [4, 1, true]); } // the passed question is in the account too, on a line of its own: always a little against him, whether the machine team got it or not
  const { over, player } = await h.play((await h.get("status")).unfinished, right);
  assert.equal(over.gain, player.points - 1500);
  assert.ok(player.spread > 100 && player.spread < 500, String(player.spread)); // still very unsure after twenty questions
  assert.equal(over.closed.reduce((total, x) => total + x.gain, 0), over.gain);
  assert.equal((await h.get("record")).rounds[0].gain, over.gain);
  assert.deepEqual(over.fair, { n: 20, got: 19, mine: 8.6, best: 9, machine: 9, parts: [{ mode: "four", n: 20, share: 96 }] }); // nineteen choices worth 0.45 and one worth 0.05, whatever came of them
  assert.deepEqual([...new Set(over.closed.map((x) => x.grade))].sort(), ["best", null, "poor"].sort());
  h.who = "u2";
  const multi = await h.post("start", setup({ mode: "multi", sits: ["riichi"] }));
  assert.ok((await h.post("answer", { roundId: multi.roundId, seq: 0, answer: ["2p", "5p", "8p"] })).gain > 0); // the best set there is
  assert.ok((await h.post("answer", { roundId: multi.roundId, seq: 1, answer: ["8p"] })).gain < 0);
  const { byMode } = (await h.get("record")).player;
  assert.deepEqual(byMode.map((x) => [x.mode, x.answered]), core.ALL.map((mode) => [mode, mode === "multi" ? 2 : 0]));
  assert.ok(Math.abs(byMode.reduce((sum, x) => sum + x.weight, 0) - 1) < 1e-9);
});

test("the points of one kind of question: its own answers only, and a handful of them does not get far", () => {
  const item = { low: 0.2, high: 0.5 }, best = { value: 0.5, result: 1 }, poor = { value: 0.1, result: 0 }, feed = (list) => list.reduce((state, [kind, x]) => ladder.rate(state, kind, item, x, 0), ladder.fresh()), times = (n, kind, x) => Array.from({ length: n }, () => [kind, x]);
  const own = feed([["four|open", best], ["four|riichi", best]]), mixed = feed([["who|open", poor], ["four|open", best], ["single|open", poor], ["four|riichi", best]]);
  assert.ok(Math.abs(ladder.alone(own, "four") - ladder.alone(mixed, "four")) < 1e-12); // what happens in other kinds does not enter
  assert.notEqual(ladder.byMode(own)[0].points, ladder.byMode(mixed)[0].points); // the share that goes into the total does lean on them
  assert.equal(ladder.byMode(own)[0].alone, core.pointsOf(ladder.alone(own, "four")));
  assert.equal(ladder.alone(mixed, "ready"), 0);
  const climb = [1, 3, 20, 100].map((n) => core.pointsOf(ladder.alone(feed(times(n, "four|open", { value: 0.5, result: 0.5 })), "four")));
  assert.ok(climb.every((x, i) => !i || x > climb[i - 1]) && climb[0] < 1620 && climb[1] < 1800 && climb[3] > 2200, climb.join()); // always the best choice, ordinary luck
  let state = feed(times(20, "four|open", best)); const before = ladder.alone(state, "four");
  for (let i = 0; i < 5; i += 1) state = ladder.rate(state, "four|open", item, null, 0);
  assert.ok(ladder.alone(state, "four") < before); // passing does not help here either
});

test("riichi and open hands weigh the same for everybody on the board of one kind: choosing whom to read lifts nobody", () => {
  const item = { riichi: { low: 0.15, high: 0.23 }, open: { low: 0.17, high: 0.33 } }, L = core.LADDER;
  // somebody who only goes by suji, walls and counts: he gives little away against a riichi, a lot against open hands
  const simple = { riichi: (i) => ({ value: 0.19, result: i % 5 ? 0 : 1 }), open: (i) => ({ value: 0.12, result: i % 8 ? 0 : 1 }) }, good = { riichi: (i) => ({ value: 0.2, result: i % 5 ? 0 : 1 }), open: (i) => ({ value: 0.25, result: i % 4 ? 0 : 1 }) };
  const play = (who, plan) => { let s = ladder.fresh(); for (const [sit, n] of plan) for (let i = 0; i < n; i += 1) s = ladder.rate(s, `single|${sit}`, item[sit], who[sit](i), 0); return s; }, of = (s) => ladder.alone(s, "single");
  const even = play(simple, [["riichi", 100], ["open", 100]]), rival = play(good, [["riichi", 100], ["open", 100]]);
  assert.ok(of(play(good, [["open", 40]])) > of(play(simple, [["open", 40]])) && of(play(good, [["riichi", 40]])) > of(play(simple, [["riichi", 40]])) && of(rival) > of(even)); // better at both, and ahead when both play both
  assert.ok(of(play(simple, [["riichi", 200]])) > of(rival)); // riichi alone would put him ahead: that is why it has no place on the board
  assert.deepEqual(ladder.needs(play(simple, [["riichi", 200]]), "single"), { n: 4, sides: [["open", 4]] });
  for (const few of [4, 8, 20]) { const s = play(simple, [["riichi", 200 - few], ["open", few]]); assert.ok(of(s) < of(rival) && of(s) < 0, `${few} ${of(s)} ${of(rival)}`); } // and as many open hands as the rules ask for do not help either
  // the weights are fixed: each side by its own level, then pulled to the middle as if both had been played half and half
  const s = play(good, [["riichi", 30], ["open", 90]]), part = core.partOf(120), level = (y) => ((1 - part) * y.judged + part * y.real) / y.full, { riichi, open } = s.by.single.sides, w = L.SIDE.single, size = 1 / (w * w / riichi.full + (1 - w) ** 2 / open.full);
  assert.ok(Math.abs(of(s) - (w * level(riichi) + (1 - w) * level(open)) * size / (size + L.PART)) < 1e-12);
  assert.deepEqual([ladder.alone(play(good, [["open", 30]]), "single") > 0, Object.keys(L.SIDE)], [true, ["four", "single", "multi", "held", "wall"]]);
  for (const key of ["n", "full", "judged", "real", "passed", "left", "said"]) assert.ok(Math.abs(s.by.single[key] - riichi[key] - open[key]) < 1e-9, key); // the two sides are the whole, so the points of the big board are what they were
});

test("how many answers it takes to be on the board of one kind: ten of one's own, four of each where there are both", () => {
  const item = { low: 0.2, high: 0.5 }, x = { value: 0.5, result: 1 }, state = (mode, r, o, quit = 0) => { let s = ladder.fresh(); for (let i = 0; i < r; i += 1) s = ladder.rate(s, `${mode}|riichi`, item, x, 0); for (let i = 0; i < o; i += 1) s = ladder.rate(s, `${mode}|open`, item, i < quit ? { value: 0, result: 0, quit: true } : x, 0); return s; };
  const needs = (...a) => { const y = ladder.needs(state(...a), a[0]); return [y.n, ...y.sides.map(([sit, n]) => sit[0] + n)].join(" "); };
  assert.deepEqual([[0, 0], [4, 6], [6, 4], [3, 7], [0, 70], [5, 0], [4, 4], [3, 3], [9, 0]].map(([r, o]) => needs("four", r, o)), ["10 r4 o4", "0", "0", "1 r1", "4 r4", "5 o4", "2", "4 r1 o1", "4 o4"]);
  assert.deepEqual([0, 9, 10].map((o) => needs("who", 0, o)), ["10", "1", "0"]);
  assert.deepEqual([needs("ready", 0, 10, 1), needs("four", 5, 5, 1), needs("four", 6, 5, 2)], ["1", "1", "1 o1"]); // the question left open when somebody gives up is wrong, but not an answer
  assert.deepEqual([[10, 10], [8, 12], [9, 10], [7, 13], [4, 200]].map(([r, o]) => ladder.few(state("four", r, o), "four")), [false, false, true, true, true]); // "few" goes by the thinner side as well
  assert.deepEqual([19, 20].map((o) => ladder.few(state("who", 0, o), "who")), [true, false]);
});

// The same questions about an open hand.
const openly = (x) => ({ ...x, q: { ...x.q, id: `${x.q.id}o`, sit: "open" } });
test("a board for every kind of question: ranked by that kind alone, one and the same number everywhere, hidden players stay away", async () => {
  const h = harness([...many(80), ...many(80, four, "riichi"), ...many(80, filled, "single"), ...many(80, filled, "single").map(openly)]), both = { sits: ["riichi", "open"], passes: false };
  // one is good at the first kind and poor at the second, the other one the other way round
  let last = null;
  for (const [who, one, two] of [["a", "2m", "9m"], ["b", "1m", "5p"]]) { h.who = who; h.at = who; await h.play(await h.post("start", setup(both)), () => one); last = await h.play(await h.post("start", setup({ ...both, mode: "single" })), () => two); }
  const first = await h.get("modes?mode=four"), second = await h.get("modes?mode=single"), { player } = await h.get("record");
  assert.deepEqual([first.players, first.top.map((x) => x.you), first.top.map((x) => x.rank), first.me.rank, first.placed, first.top.map((x) => [x.n, x.sides, x.few])], [2, [false, true], [null, null], null, 0, [[10, { riichi: 5, open: 5 }, true], [10, { riichi: 5, open: 5 }, true]]]); // on the board, best first, without a place
  assert.deepEqual([second.top.map((x) => x.you), second.me.rank], [[true, false], null]);
  assert.ok(first.top[0].points > 1500 && first.top[1].points < 1500 && second.top[0].points > 1500 && second.top[1].points < 1500);
  for (const [mode, board] of [["four", first], ["single", second]]) for (const list of [player.byMode, last.modes]) { const mine = list.find((x) => x.mode === mode); assert.deepEqual([mine.alone, mine.listed, mine.rank, mine.players, mine.placed, mine.need, mine.due], [board.me.points, true, null, 2, 0, { n: 0, sides: [] }, { n: 10, sides: [["riichi", 3], ["open", 3]] }]); } // the record, the end of a round and the board
  assert.deepEqual((({ mode, players, top, me, own }) => [mode, players, top, me, own])(await h.get("modes?mode=who")), ["who", 0, [], null, { points: null, sides: { open: 0 }, need: { n: 10, sides: [] } }]);
  // twenty of a kind, at least eight of each, and there is a place: the same number everywhere
  for (const [who, one] of [["a", "2m"], ["b", "1m"]]) { h.who = who; h.at = who; last = await h.play(await h.post("start", setup(both)), () => one); }
  const full = await h.get("modes?mode=four"), told = (await h.get("record")).player.byMode[0];
  assert.deepEqual([full.players, full.placed, full.top.map((x) => [x.rank, x.few, x.n]), full.me.rank], [2, 2, [[1, false, 20], [2, false, 20]], 2]);
  for (const mine of [told, last.modes[0]]) assert.deepEqual([mine.alone, mine.rank, mine.players, mine.placed, mine.due.n], [full.me.points, 2, 2, 2, 0]);
  // one round of a kind puts somebody on its board, nine answers do not
  h.who = "c"; h.at = "c";
  const few = await h.post("start", setup(both));
  for (let seq = 0; seq < 9; seq += 1) await h.post("answer", { roundId: few.roundId, seq, answer: "2m" });
  const nearly = await h.get("modes?mode=four");
  assert.deepEqual([nearly.players, nearly.me, nearly.own.need.n, nearly.own.points > 1500, (await h.get("record")).player.byMode[0].rank], [2, null, 1, true, null]);
  const { modes } = await h.post("answer", { roundId: few.roundId, seq: 9, answer: "2m" }), there = await h.get("modes?mode=four");
  assert.deepEqual([there.players, there.placed, there.me.n, there.own.need.n, there.me.rank, modes[0].rank, there.top.filter((x) => x.rank).map((x) => x.rank)], [3, 2, 10, 0, null, null, [1, 2]]); // listed between the others, counted in nobody's place
  // giving up on the tenth: it costs as much as a wrong answer, but it is no answer of his own and is in no count
  h.who = "d"; h.at = "d";
  const left_ = await h.post("start", setup(both));
  for (let seq = 0; seq < 9; seq += 1) await h.post("answer", { roundId: left_.roundId, seq, answer: "2m" });
  const gone = await h.post("resign", { roundId: left_.roundId }), short = await h.get("modes?mode=four");
  assert.deepEqual([gone.modes[0].answered, gone.modes[0].rank, gone.modes[0].need.n, short.me, short.players], [9, null, 1, null, 3]);
  // whoever plays one kind of opponent only sees where he stands with them, and what is missing
  h.who = "e"; h.at = "e";
  await h.play(await h.post("start", setup({ ...both, sits: ["open"], size: 20 })), () => "2m");
  const side = await h.get("modes?mode=four");
  assert.deepEqual([side.me, side.own.sides, side.own.need, side.own.points > 1500], [null, { riichi: 0, open: 20 }, { n: 4, sides: [["riichi", 4]] }, true]);
  h.who = "b";
  assert.deepEqual(player.byMode.filter((x) => !x.listed).map((x) => x.mode), core.ALL.filter((mode) => !["four", "single"].includes(mode)));
  assert.doesNotMatch(JSON.stringify(first), /identity|skill|state|"id"/);
  for (const bad of ["", "?mode=mix", "?mode=constructor", "?mode=four%27"]) assert.equal((await h.call("GET", `modes${bad}`)).status, 400, bad);
  h.db.exec("UPDATE arena_players SET review = 'hide' WHERE identity_id = 'a'");
  const left = await h.get("modes?mode=four");
  assert.deepEqual([left.players, left.placed, left.me.rank], [2, 1, 1]);
  h.who = "a";
  assert.equal((await h.get("modes?mode=four")).me, null);
});

test("a question taken out later: the board of one kind, the record and the big board still tell the same answers and the same share right", async () => {
  const h = harness([...many(60), ...many(60, four, "riichi")]), both = { sits: ["riichi", "open"], passes: false };
  await h.play(await h.post("start", setup(both)), (_, seq) => (seq ? "2m" : "1m")); // ten answers, one of them wrong
  const told = async () => { const board = await h.get("modes?mode=four"), { player } = await h.get("record"), mode = player.byMode[0]; return { row: [board.me.n, board.me.got, board.me.sides.riichi + board.me.sides.open], record: [mode.answered, mode.listed], big: [player.proof.n, player.proof.got], points: board.me.points }; };
  const before = await told(); assert.deepEqual([before.row, before.record, before.big], [[10, 0.9, 10], [10, true], [10, 0.9]]);
  const ids = h.db.prepare("SELECT question_id AS id FROM arena_answers ORDER BY seq").all().map((x) => x.id);
  for (const id of [ids[0], ids[1], ids[2]]) { // the wrong one, then two right ones: he stays where he was, and only the points move
    assert.equal((await h.admin("POST", `questions/${id}`, { action: "withdraw" })).status, 200); h.who = "u1";
    const now = await told(); assert.deepEqual([now.row, now.record, now.big], [before.row, before.record, before.big]); assert.notEqual(now.points, before.points);
  }
  for (const id of ids.slice(0, 3)) await h.admin("POST", `questions/${id}`, { action: "restore" });
  h.who = "u1"; assert.deepEqual(await told(), before);
});

test("a pass makes nobody the champion: just short of the badge, only another answer can bring it", async () => {
  let book = core.newLedger(); for (let i = 0; i < 100; i += 1) book = core.enter(book, i < 80 ? 0 : 1);
  const purse = book.you.reduce((a, b) => a + b, 0) / book.you.length;
  assert.ok(!book.holds && purse > 80 && purse < 100, String(purse)); // twenty questions ahead after a hundred: a hair short
  assert.equal(core.enter(book, 0.4).holds, 1); // the same gap from a real answer brings it
  for (const machine of ["3m", "2m"]) { // passed where the machine team is wrong, and where it is right
    const h = harness(many(60).map((x) => ({ ...x, a: { ...x.a, machine } }))), begun = await h.post("start", setup({ size: 20 }));
    await h.post("answer", { roundId: begun.roundId, seq: 0, answer: "2m" });
    h.db.prepare("UPDATE arena_players SET ledger = ? WHERE identity_id = 'u1'").run(JSON.stringify(book));
    assert.equal((await h.get("status")).champion.machine, true);
    for (const seq of [1, 2]) {
      const res = await h.post("pass", { roundId: begun.roundId, seq }), { player, champion } = await h.get("status");
      assert.deepEqual([res.machinePoints, player.ledger.better, player.ledger.n, player.ledger.passed, champion.machine, player.ledger.paid < 0], [machine === "2m" ? 1 : 0, null, 100, seq, true, true]);
    }
    if (machine === "2m") continue;
    let last = null; for (let seq = 3; seq < 9 && last?.champion.machine !== false; seq += 1) { await h.post("answer", { roundId: begun.roundId, seq, answer: "2m" }); last = await h.get("status"); }
    assert.deepEqual([last.champion.machine, last.champion.you], [false, true]); // answers can
  }
});

test("the board: ten places, numbers instead of names, no ids, your own rank, one place per person, excluded players left out", async () => {
  const h = harness(many(60));
  h.db.prepare("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('p3', '两个人一样的名字', 1), ('p5', '两个人一样的名字', 0)").run();
  for (let i = 1; i <= 14; i += 1) place(h, `p${i}`, 1.1 - i / 20, i === 5 ? { sameAs: "p4" } : {});
  h.who = "p14";
  const res = await h.call("GET", "board"), { top, player, players } = res.data;
  assert.deepEqual(top.map((x) => x.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(top.every((x, i) => (i === 0 || top[i - 1].points >= x.points) && /^逍遥雀士[0-9a-f]{4}$/.test(x.name)));
  assert.doesNotMatch(res.text, /两个人一样|"p\d+"|identity|"who":|person|skill|state|cov|"you":\[|"machine":\[/);
  assert.equal(players, 12); // fourteen minus the excluded one minus a second account with no more answers than the first
  assert.deepEqual([player.name, player.rank, player.points, player.next], [nameFor(null, "p14"), 12, 1900, 1950]);
  assert.ok(!top.some((x) => ["p3", "p5"].map((who) => nameFor(null, who)).includes(x.name)));
  for (const [who, why] of [["p3", "review"], ["p5", "other"], ["nobody", "fresh"]]) { h.who = who; const mine = (await h.get("board")).player; assert.deepEqual([mine.why, mine.rank], [why, null], who); }
  h.db.exec("UPDATE arena_players SET answered = answered + 1 WHERE identity_id = 'p5'"); // the account somebody plays most is the one that counts
  h.who = "p5";
  assert.equal((await h.get("board")).player.rank, 3); // behind p1 and p2, p3 is excluded
  h.who = "p4";
  assert.deepEqual([(await h.get("board")).player.why, (await h.get("board")).players], ["other", 12]);
});

test("fewer than twenty answers: listed where the points put him, without a place, counted in nobody's, and never the first", async () => {
  const h = harness(many(60)), human = (who) => nameFor(null, who), see = async (who) => { h.who = who; return h.get("board"); };
  for (let i = 1; i <= 13; i += 1) place(h, `p${i}`, 1 - i / 20); // 2450, 2400 and so on down to 1850, two hundred answers each
  const some = [["f1", 2, 19], ["f2", 1.5, 1], ["f3", 0.93, 7], ["f4", 0.72, 12], ["f5", 0.2, 19] /* below the tenth */];
  for (const [who, level, answered] of some) place(h, who, level, { answered });
  let { top, players, placed, player } = await see("p2");
  assert.deepEqual(top.map((x) => [x.name, x.rank]), [["f1", null], ["f2", null], ["p1", 1], ["f3", null], ["p2", 2], ["p3", 3], ["p4", 4], ["p5", 5], ["f4", null], ["p6", 6], ["p7", 7], ["p8", 8], ["p9", 9], ["p10", 10]].map(([who, rank]) => [human(who), rank])); // ten who have a place, and the others between them
  assert.deepEqual([players, placed, player.rank, player.next, player.best], [18, 13, 2, 2450, 2450]); // how far he is from the first is told from the first who has a place
  assert.deepEqual([(await see("p1")).player.next, (await see("p13")).player.rank], [null, 13]);
  for (const [who, , answered] of some) { player = (await see(who)).player; assert.deepEqual([player.rank, player.next, player.best, player.why, player.more], [null, null, null, "few", 20 - answered], who); }
  assert.deepEqual([(await see("f1")).champion.name, (await see("nobody")).player.why], ["机器队", "fresh"]);
  // the twentieth answer brings the place
  h.db.exec("UPDATE arena_players SET answered = 20 WHERE identity_id = 'f1'");
  ({ top, placed, player } = await see("f1")); assert.deepEqual([top[0].rank, top[2].rank, placed, player.rank, player.why, player.more], [1, 2, 14, 1, null, 0]);
  // passers-by may be many: at most ten of them are listed, whoever has answered most, and nobody's place changes
  for (let i = 0; i < 40; i += 1) place(h, `g${i}`, 0.6 + i / 100, { answered: 1 + (i % 18) });
  ({ top, players, placed } = await see("p3")); const faint = top.filter((x) => x.rank === null);
  assert.deepEqual([top.filter((x) => x.rank).map((x) => x.rank), faint.length, players, placed], [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 10, 58, 14]);
  assert.ok(faint.every((x) => x.answered >= 14) && top.every((x, i) => !i || top[i - 1].points >= x.points), faint.map((x) => x.answered).join());
});

test("the page and those without a place: paler, a dash instead of a number, the first of the board and its first five are those who have one", async () => {
  const h = harness(many(60)); h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  for (const [who, level, answered] of [["f1", 2, 7], ["f2", 1.6, 3]]) place(h, who, level, { answered });
  const page = await visitOf(h), { $, $$ } = page, name = (who) => nameFor(null, who), look = async () => { for (const tick of page.ticks) tick(); await page.settle(); return $$("#topBoard .lines .line").filter((x) => !x.classList.contains("head") && !x.classList.contains("boss")).map((x) => [x.querySelector("i").textContent, x.querySelector("bdi").textContent, x.classList.contains("faint"), x.classList.contains("top1")]); }, front = () => $("#tallyAll").textContent, button = () => $("#topBoard .more-btn");
  // nobody has twenty yet: they are listed, and the head of the board is empty
  assert.deepEqual(await look(), [["—", name("f1"), true, false], ["—", name("f2"), true, false]]);
  assert.match(front(), /榜首答满 20 题才排名次还空着您/); assert.match($("#topBoard h3").textContent, /一共 2 人，都还没答够，先不排名次，点一个看明细/); assert.equal(button(), null);
  for (let i = 1; i <= 7; i += 1) place(h, `p${i}`, 1 - i / 20);
  for (let i = 0; i < 7; i += 1) place(h, `g${i}`, 0.93 - i / 1000, { answered: 10 + i });
  const rows = await look(), listed = rows.filter((x) => x[0] !== "—"), faint = rows.filter((x) => x[0] === "—");
  assert.deepEqual(listed, [1, 2, 3, 4, 5].map((i) => [String(i), name(`p${i}`), false, i === 1])); // gold goes to the first who has a place
  assert.deepEqual([faint.length, faint.every((x) => x[2] && !x[3]), faint.map((x) => x[1]).sort()], [5, true, ["g2", "g3", "g4", "g5", "g6"].map(name).sort()]); // five at most to begin with, whoever has answered most
  assert.match(front(), new RegExp(`榜首${name("p1")}积分2450您`)); assert.match($("#topBoard h3").textContent, /一共 16 人，其中 7 人排名次/); assert.match($("#topBoard").textContent, /不满 20 题的照积分占个位置，颜色浅一些，不排名次。/);
  assert.equal(button().textContent, "再看 6 个"); await page.press(button()); assert.deepEqual([(await look()).length, button().textContent], [16, "收起"]); await page.press(button()); assert.equal((await look()).length, 10);
  // his own line: where he stands, and what is missing; not in sight, it comes last
  place(h, "u1", -0.5, { answered: 8 }); const own = (await look()).at(-1);
  assert.deepEqual(own, ["—", name("u1"), true, false]); assert.match(front(), /您逍遥雀士.{4}积分\d+再答 12 题就排名次。/); assert.match($("#topBoard .line.you").textContent, /题少/);
  h.db.exec("UPDATE arena_players SET answered = 20 WHERE identity_id = 'u1'"); assert.deepEqual((await look()).at(-1), ["8", name("u1"), false, false]); assert.match(front(), /人类队第 8 名，离榜首 \d+ 分。/); assert.doesNotMatch($("#topBoard .line.you").textContent, /题少/);
  await page.press($$("#tabs button").find((x) => x.getAttribute("data-to") === "record")); assert.match($("#record .tiles3").textContent, /名次第 8 名只在人类队里排/);
  assert.doesNotMatch($("body").textContent, /undefined|NaN/);
});

test("the boards of one kind go by the same rule: twenty of the kind, at least eight of each opponent, or no place", async () => {
  const h = harness([...many(60), ...many(60, four, "riichi")]), human = (who) => nameFor(null, who);
  const seat = (who, level, riichi, open) => { place(h, who, level); const state = stateAt(level); [["riichi", riichi], ["open", open]].forEach(([sit, said]) => Object.assign(state.by.four.sides[sit], { n: said, full: 1e6, judged: level * 1e6, real: level * 1e6, said, quit: 0 })); Object.assign(state.by.four, { said: riichi + open, got: 10, theirs: 10, value: 10, best: 20 }); h.db.prepare("UPDATE arena_players SET state = ? WHERE identity_id = ?").run(JSON.stringify(state), who); };
  seat("a", 1, 10, 9); seat("b", 0.9, 30, 7); seat("c", 0.8, 12, 8); seat("d", 0.5, 40, 40); seat("e", 0.7, 5, 5);
  h.who = "b"; const board = await h.get("modes?mode=four"), own = (await h.get("record")).player.byMode[0];
  assert.deepEqual(board.top.map((x) => [x.name, x.rank, x.few]), [["a", null, true], ["b", null, true], ["c", 1, false], ["e", null, true], ["d", 2, false]].map(([who, ...rest]) => [human(who), ...rest]));
  assert.deepEqual([board.players, board.placed, board.me.rank, board.me.due, own.rank, own.listed, own.due.n], [5, 2, null, { n: 1, sides: [["open", 1]] }, null, true, 1]);
  judged(h, "a"); h.who = "c"; const { champion, me } = await h.get("modes?mode=four"); assert.deepEqual([champion.place.rank, champion.place.few, me.rank], [null, true, 1]); // the champion may have few of this kind
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)"); h.who = "u1"; const page = await visitOf(h), { $, $$ } = page, tab = (word) => page.press($$("#topBoard .board-tabs button").find((x) => x.textContent === word));
  await tab("读铳牌"); await tab("四选一");
  assert.deepEqual($$("#topBoard .lines .line").filter((x) => !x.classList.contains("head")).map((x) => [x.querySelector("i").textContent, x.classList.contains("faint"), x.classList.contains("top1")]), [["擂主", false, false], ["对手", false, false], ["—", true, false], ["—", true, false], ["1", false, true], ["—", true, false], ["2", false, false]]);
  assert.match($("#topBoard .line.boss").textContent, new RegExp(`^擂主${human("a")}题少，不排名次`)); assert.match($("#topBoard").textContent, /一共 5 人，其中 2 人排名次.*答满 20 题，两样各至少 8 题才排名次，在那以前照分占个位置，颜色浅一些。/); assert.doesNotMatch($("#topBoard").textContent, /undefined|NaN|null/);
});

test("everybody is on the board from the first answer on, and a lucky round does not make anybody better than the machine team", async () => {
  const h = harness(many(60));
  place(h, "a", -0.3); place(h, "b", 1.4);
  const begun = await h.post("start", setup({ passes: false }));
  assert.deepEqual([(await h.get("status")).player.why, (await h.get("board")).players], ["fresh", 2]);
  const first = await h.post("answer", { roundId: begun.roundId, seq: 0, answer: "2m" });
  assert.deepEqual([first.ladder.rank, first.ladder.more, first.ladder.players, first.ladder.placed, first.ladder.moved], [null, 19, 3, 2, 0]); // the machine team is not one of them; nineteen to go until he has a place
  const { top } = await h.get("board");
  assert.deepEqual(top.map((x) => [x.name, x.rank, x.you]), [["b", 1, false], ["u1", null, true], ["a", 2, false]].map(([who, ...rest]) => [nameFor(null, who), ...rest])); // where his points put him, and counted in nobody's place
  const { over, player, beaten } = await h.play((await h.get("status")).unfinished, right);
  assert.deepEqual([over.result, player.rank, player.more, player.ledger.n, player.ledger.better, beaten], ["win", null, 10, 10, null, 0]); // ten out of ten: nothing is proven
  const again = await h.post("start", setup({ passes: false }));
  for (let seq = 0; seq < 9; seq += 1) assert.deepEqual((({ rank, more, moved }) => [rank, more, moved])((await h.post("answer", { roundId: again.roundId, seq, answer: "2m" })).ladder), [null, 9 - seq, 0]);
  assert.deepEqual((({ rank, more, moved, placed }) => [rank, more, moved, placed])((await h.post("answer", { roundId: again.roundId, seq: 9, answer: "2m" })).ladder), [2, 0, 0, 3]); // the twentieth brings the place, still behind the strong reader; there was none to come up from
  h.db.prepare("UPDATE arena_players SET ledger = ? WHERE identity_id = 'b'").run(JSON.stringify({ ...core.newLedger(), n: 500, lead: 80, beaten: 420, holds: 1 }));
  h.db.exec("UPDATE arena_players SET beaten = 420 WHERE identity_id = 'b'");
  const after = await h.get("board");
  assert.deepEqual([after.beaten, after.top[0].ledger.better], [1, "you"]);
});

test("a result no reader could have goes off the board until somebody has looked at it", async () => {
  const h = harness(many(400));
  let last = null;
  for (let i = 0; i < 6; i += 1) last = await h.play(await h.post("start", setup({ size: 20 })), right);
  assert.deepEqual([last.player.why, last.player.rank, last.ladder.rank], ["review", null, null]); // 120 in a row
  place(h, "strong", 5);
  h.db.prepare("UPDATE arena_players SET review = 'clear' WHERE identity_id = 'u1'").run();
  assert.equal((await h.get("status")).player.rank, 2);
  h.who = "strong";
  assert.equal((await h.get("status")).player.rank, 1); // better than the machine team is allowed
});

test("once off the board, always off until cleared; accounts the same person opens later are off too, an older one is not", async () => {
  const h = harness(many(900)), why = async (who) => { h.who = who; return (await h.get("status")).player.why; };
  place(h, "older", 0.8);
  h.who = "cheat";
  for (let i = 0; i < 4; i += 1) await h.play(await h.post("start", setup({ size: 20 })), right);
  assert.equal(await why("cheat"), "review");
  for (let i = 0; i < 2; i += 1) await h.play(await h.post("start", setup({ size: 50 })), wrong); // bad answers do not bring it back
  assert.equal(await why("cheat"), "review");
  place(h, "newer", 0.9, { sameAs: "cheat" });
  h.db.exec("UPDATE arena_players SET person = 1 WHERE number > 0"); // all three belong to one person
  assert.deepEqual([await why("older"), await why("newer"), (await h.get("board")).top.filter((x) => !x.machine).length], [null, "review", 1]);
  h.db.exec("UPDATE arena_players SET review = 'clear' WHERE identity_id = 'newer'"); // the owner has the last word
  h.db.exec("UPDATE arena_players SET answered = 5000 WHERE identity_id = 'newer'");
  assert.deepEqual([await why("newer"), await why("older")], [null, "other"]);
});

test("nobody can attach himself to an honest player: who belongs together is decided once, with an account's first round", async () => {
  const h = harness(many(900));
  h.who = "honest";
  await h.play(await h.post("start", setup()), right);
  place(h, "strong", 0.9);
  h.who = "cheat"; h.at = "10.7.7.7";
  for (let i = 0; i < 2; i += 1) await h.play(await h.post("start", setup({ size: 50 })), right);
  assert.equal((await h.get("status")).player.why, "review");
  // now the cheat copies the phone of the honest player and starts one more round from the same network
  h.db.prepare("INSERT INTO identity_cluster_members VALUES ('honest', 'c', 1), ('strong', 'c', 1), ('cheat', 'c', 1)").run();
  h.at = "10.0.0.1";
  await h.post("start", setup());
  for (const who of ["honest", "strong"]) { h.who = who; const { player } = await h.get("status"); assert.notEqual(player.why, "review"); assert.notEqual(player.why, "other"); }
});

test("a question is worth points to one player only: written-down answers are worth nothing", async () => {
  const h = harness(many(24)), first = new Set();
  h.who = "first";
  let round = await h.post("start", setup({ passes: false }));
  assert.equal(round.counts, true);
  (await h.play(round, right)).over.closed.forEach((x) => { assert.ok(x.counted && x.gain > 0); first.add(JSON.stringify(x.question)); });
  h.who = "second";
  assert.equal((await h.get("status")).unused["four|open|j"], 14);
  (await h.play(await h.post("start", setup({ passes: false })), (question) => { assert.ok(!first.has(JSON.stringify(question))); return "2m"; })).over.closed.forEach((x) => assert.ok(x.counted));
  h.who = "third"; // four new questions are left, the other six are old
  round = await h.post("start", setup({ passes: false }));
  const { over, player, machine } = await h.play(round, right);
  assert.deepEqual(over.closed.map((x) => x.counted), [true, true, true, true, false, false, false, false, false, false]);
  assert.ok(over.closed.every((x) => (x.counted ? x.gain > 0 : x.gain === 0)));
  assert.deepEqual([player.answered, machine.ledger.n, over.standing.answered], [4, 24, 10]);
  assert.equal((await h.get("status")).unused["four|open|j"], 0);
  h.who = "fourth"; // nothing new at all
  round = await h.post("start", setup({ passes: false }));
  assert.equal(round.counts, false);
  const old = await h.post("answer", { roundId: round.roundId, seq: 0, answer: "1m" });
  assert.deepEqual([old.counted, old.gain, old.ladder.points, old.counts], [false, 0, 1500, false]);
  assert.equal((await h.post("resign", { roundId: round.roundId })).player.answered, 0);
});

test("a round is dealt at once: opening it first and reading its questions off other accounts does not help", async () => {
  const h = harness(many(70)), mine = new Set();
  h.who = "main";
  const held = await h.post("start", setup({ size: 20, passes: false }));
  const read = new Set();
  for (let i = 0; i < 5; i += 1) { h.who = `reader${i}`; (await h.play(await h.post("start", setup({ passes: false })), wrong)).over.closed.forEach((x) => read.add(JSON.stringify(x.question))); }
  assert.equal(read.size, 50); // everything except the twenty of the open round
  h.who = "main";
  await h.post("answer", { roundId: held.roundId, seq: 0, answer: "2m" });
  h.who = "greedy"; // all that is left are old questions: the twenty of the open round go to nobody else, not even as old ones
  (await h.play(await h.post("start", setup({ size: 50, passes: false })), wrong)).over.closed.forEach((x) => { assert.equal(x.counted, false); mine.add(JSON.stringify(x.question)); });
  assert.equal(mine.size, 50);
  h.who = "main";
  const { over } = await h.play((await h.get("status")).unfinished, (question) => { assert.ok(!read.has(JSON.stringify(question)) && !mine.has(JSON.stringify(question))); return "2m"; });
  assert.ok(over.closed.every((x) => x.counted)); // what counted when the round was dealt still counts
});

test("two players and one small stock: whoever comes second cannot take the first one's points away", async () => {
  const h = harness(many(75)), start = async (who, extra) => { h.who = who; return (await h.call("POST", "start", setup({ size: 50, ...extra }))).data; };
  const first = await start("a"); // fifty and all the other twenty-five as spares
  assert.match((await start("b")).error, /只剩 0 道/); // nothing left: said before the round, not found out after it
  h.who = "a";
  const { over, player } = await h.play(first, wrong);
  assert.deepEqual([over.closed.every((x) => x.counted), player.answered], [true, 50]);
  h.who = "b";
  const next = await h.play(await h.post("start", setup({ size: 20, passes: false })), right); // the twenty-five spares are back
  assert.ok(next.over.closed.every((x) => x.counted));
});

test("the points come with what they rest on: questions, share right, the machine team on the same questions, how good the choices were", async () => {
  const h = harness([...many(60), ...many(60, filled)]);
  await h.play(await h.post("start", setup({ passes: false })), (_, seq) => (seq < 7 ? "2m" : "1m")); // seven best answers, all right; three poor ones, all wrong
  const mine = async () => (await h.get("board")).top.find((x) => x.you), first = await mine(), machine = first.proof.theirs;
  assert.deepEqual([first.proof.n, first.proof.got, first.proof.chose, first.won + first.drawn + first.lost], [10, 0.7, Math.round(1000 * (7 * 0.45 + 3 * 0.05) / (10 * 0.45)) / 1000, 1]);
  await h.play(await h.post("start", setup({ mode: "multi", sits: ["riichi"] })), (_, seq) => (seq === 0 ? null : ["2p"])); // half of the points each time; the passed one is no answer
  const { machine: champion } = await h.get("board"), { proof } = await mine();
  assert.deepEqual(proof.modes.map((x) => [x.mode, x.n, x.got]), [["four", 10, 0.7], ["multi", 10, 0.5]]);
  assert.deepEqual([proof.n, proof.got, proof.modes[0].theirs, proof.modes[1].theirs], [20, 0.6, machine, 0.7]);
  assert.deepEqual([champion.proof.n, champion.proof.chose], [21, 1]); // it answered the passed one too
});

test("the same points are the same place, on the list and in one's own line", async () => {
  const h = harness(many(60));
  for (const who of ["a", "b", "c"]) place(h, who, 0.5);
  place(h, "d", 0.65); place(h, "e", -0.3); place(h, "f", -0.3001);
  const { top } = await h.get("board");
  assert.deepEqual(top.map((x) => [x.points, x.rank]), [[2150, 1], [2000, 2], [2000, 2], [2000, 2], [1228, 5], [1228, 5]]);
  for (const [who, rank, next] of [["a", 2, 2150], ["c", 2, 2150], ["e", 5, 2000], ["f", 5, 2000]]) { h.who = who; const { player } = await h.get("board"); assert.deepEqual([player.rank, player.next], [rank, next], who); }
});

test("a question the site owner takes out: never dealt again, counts for nobody, points worked out again; and back", async () => {
  const h = harness(many(60)), own = async () => { h.who = "u1"; const { player, rounds } = await h.get("record"); return [player.points, player.answered, player.ledger.n, rounds[0].gain]; };
  await h.play(await h.post("start", setup({ passes: false })), (_, seq) => (seq ? "2m" : "1m"));
  const before = await own(), list = (await h.admin("GET", "players/1/answers")).data, bad = list.answers.at(-1);
  assert.deepEqual([list.total, list.answers.length, bad.seq, bad.answer, bad.question.right, bad.counted, bad.points], [10, 10, 0, "1m", "2m", 1, 0]);
  assert.ok(Math.abs(bad.chance - 0.05) < 1e-9 && Math.abs(bad.question.best - 0.45) < 1e-9);
  const url = `questions/${bad.question.id}`, free = async () => (await h.get("status")).unused["four|open|j"], left = await free();
  h.who = "u2"; // has the same question in no round, and others in a live one
  const live = await h.post("start", setup());
  assert.equal((await h.admin("POST", url, { action: "withdraw" })).status, 200);
  const after = await own();
  assert.ok(after[0] > before[0] && after[1] === 10 && after[2] === 9 && after[3] > before[3], `${before} ${after}`); // the poor answer moves no points and no account any more, but he has still answered ten
  assert.deepEqual((await h.admin("GET", "summary")).data.withdrawn.map((x) => [x.id, x.withdrawn, x.played]), [[bad.question.id, true, 1]]);
  h.newBank(many(60)); // it is still out after a restart
  assert.deepEqual(await own(), after);
  const again = (await h.get(`round?id=${(await h.get("record")).rounds[0].id}`)).over; // the round can still be opened, and says that this one does not count
  assert.deepEqual([again.closed[0].counted, again.closed[0].gain, again.closed.length], [false, 0, 10]);
  const spare = JSON.parse(h.db.prepare("SELECT order_json FROM arena_rounds WHERE identity_id = 'u2'").get().order_json); // one that is waiting on the table of a live round
  assert.equal((await h.admin("POST", `questions/${spare[0]}`, { action: "withdraw" })).data.changed, true);
  h.who = "u2";
  assert.equal((await h.post("answer", { roundId: live.roundId, seq: 0, answer: "1m" })).counted, false);
  await h.post("resign", { roundId: live.roundId });
  assert.equal(await free(), left - 2); // one answered without points, one resigned
  const theirs = async () => { h.who = "u2"; const { player } = await h.get("record"); return [player.answered, player.ledger.n]; }, without = await theirs();
  for (const id of [spare[0], bad.question.id]) assert.equal((await h.admin("POST", `questions/${id}`, { action: "restore" })).data.changed, true);
  assert.deepEqual(await theirs(), [without[0], without[1] + 1]); // answered while it was out, back in: now it counts like any other
  assert.deepEqual(await own(), before);
  assert.equal((await h.admin("POST", url, { action: "restore" })).data.changed, false); // nothing to put back
  assert.deepEqual([(await h.admin("POST", "questions/nothing", { action: "withdraw" })).status, (await h.admin("POST", url, { action: "x" })).status, (await h.admin("GET", "players/99/answers")).status], [404, 400, 404]);
  assert.deepEqual(h.db.prepare("SELECT action, COUNT(*) AS n FROM audit_logs GROUP BY action ORDER BY action").all().map((x) => [x.action, x.n]), [["arena_question_restore", 2], ["arena_question_withdraw", 2]]);
});

test("questions found faulty after they were dealt: out of points and account for both sides, while answers, share right, scores and results stay exactly as they were", async () => {
  const all = many(60), h = harness(all), face = async () => { h.who = "u1"; const { player, machine, rounds, totals } = { ...(await h.get("record")), totals: (await h.get("status")).totals }, told = (x) => [x.answered, x.proof.n, x.proof.got, x.proof.theirs, x.proof.chose, x.proof.modes.map((m) => [m.mode, m.n, m.got]), x.won, x.drawn, x.lost]; return { points: player.points, account: player.ledger.n, same: [told(player), told(machine), rounds.map((x) => [x.mine, x.machine, x.result, x.answered]), totals] }; };
  await h.play(await h.post("start", setup({ passes: false })), (_, seq) => (seq % 3 ? "2m" : "1m"));
  const before = await face(), played = h.db.prepare("SELECT question_id AS id FROM arena_answers ORDER BY seq").all().map((x) => x.id), bad = new Set([played[0], played[4]]);
  h.newBank(all.map((x) => (bad.has(x.q.id) ? { ...x, kept: 0, k: { ...x.k, void: 1 } } : x)));
  const after = await face();
  assert.deepEqual(after.same, before.same);
  assert.ok(after.points !== before.points && after.account === before.account - 2, `${JSON.stringify(before)} ${JSON.stringify(after)}`);
  h.newBank(all.map((x) => (bad.has(x.q.id) ? { ...x, kept: 0, k: { ...x.k, void: 1 } } : x))); // and the same after a restart
  assert.deepEqual(await face(), after);
});

test("a question found faulty is out for good: the owner can neither take it out again nor put it back, and the page says why it does not count", async () => {
  const all = many(60), h = harness(all), account = async () => { h.who = "u1"; const { player } = await h.get("record"); return [player.points, player.ledger.n, player.answered]; };
  const { over } = await h.play(await h.post("start", setup({ passes: false })), (_, seq) => (seq % 3 ? "2m" : "1m"));
  const bad = h.db.prepare("SELECT question_id AS id FROM arena_answers WHERE seq = 0").get().id, with_ = all.map((x) => (x.q.id === bad ? { ...x, kept: 0, k: { ...x.k, void: 1 } } : x));
  assert.equal(over.closed[0].out, false);
  h.newBank(with_);
  const after = await account(), again = (await h.get(`round?id=${over.roundId}`)).over.closed;
  assert.deepEqual([again[0].counted, again[0].out, again[1].counted, again[1].out], [false, true, true, false]);
  for (const action of ["withdraw", "restore", "withdraw"]) { const res = await h.admin("POST", `questions/${bad}`, { action }); assert.deepEqual([res.status, /永久停用/.test(res.data.error)], [409, true]); }
  assert.equal((await h.admin("GET", `questions/${bad}`)).data.question.faulty, true);
  assert.deepEqual([await account(), h.db.prepare("SELECT counted AS c FROM arena_answers WHERE question_id = ?").get(bad).c], [after, -1]);
  h.newBank(with_);
  assert.deepEqual(await account(), after);
});

test("a question asked again under a new number is still the same question: whoever has had it does not get it again, and it is worth points once", async () => {
  const old = many(60), h = harness(old), solo = { passes: false }, dealtTo = (who) => h.db.prepare("SELECT order_json AS o FROM arena_rounds WHERE identity_id = ? ORDER BY started_at DESC LIMIT 1").get(who).o, idsOf = (who) => JSON.parse(dealtTo(who));
  const again = old.map((x) => ({ ...x, q: { ...x.q, id: `${x.q.id}new` }, k: { ...x.k, p: [0.1, 0.4, 0.4, 0.1], high: 0.4, of: x.q.id } })), renewed = () => h.newBank([...old.map((x) => ({ ...x, kept: 0 })), ...again]), rootOf = (id) => id.replace("new", "");
  // u1 has finished a round and passed one question of it; u2 is in the middle of his
  h.at = "a1"; const first = await h.post("start", setup()); await h.play(first, (_, seq) => (seq === 4 ? null : "2m"));
  h.who = "u2"; h.at = "a2"; const begun = await h.post("start", setup(solo)); for (let seq = 0; seq < 3; seq += 1) await h.post("answer", { roundId: begun.roundId, seq, answer: "2m" });
  const mine = new Set(h.db.prepare("SELECT question_id AS id FROM arena_answers WHERE identity_id = 'u1'").all().map((x) => x.id)), his = new Set(idsOf("u2")), before = h.db.prepare("SELECT * FROM arena_answers ORDER BY round_id, seq").all().map((x) => ({ ...x, gain: 0, chance: 0, expected: 0 }));
  assert.deepEqual([mine.size, his.size], [11, 10]);
  renewed();
  assert.deepEqual(h.db.prepare("SELECT * FROM arena_answers ORDER BY round_id, seq").all().map((x) => ({ ...x, gain: 0, chance: 0, expected: 0 })), before); // what has been answered stays as it was
  const { unfinished, unused } = await h.get("status");
  assert.deepEqual([unfinished.roundId, unfinished.closed.length, unused["four|open|j"]], [begun.roundId, 3, 60 - 11 - 10]); // his round goes on; what counts as new is what nobody has had under either number
  // u3 gets new ones only: not what u1 has had, nor what u2 has on the table
  h.who = "u3"; h.at = "a3"; const third = await h.post("start", setup({ ...solo, size: 20 })), theirs = idsOf("u3");
  assert.deepEqual([theirs.length, theirs.every((id) => id.endsWith("new")), theirs.some((id) => mine.has(rootOf(id)) || his.has(rootOf(id)))], [20, true, false]);
  assert.equal(third.counts, true);
  // u1: nothing he has answered or passed, under the new number either
  h.who = "u1"; h.at = "a1";
  assert.match((await h.post("start", setup({ ...solo, size: 20 }))).error, /只剩 19 道/); // 60, less his own 11, the 10 on u2's table and the 20 on u3's
  h.who = "u2"; h.at = "a2"; const done = await h.play(unfinished, () => "2m");
  assert.deepEqual([done.over.closed.length, done.over.closed.every((x) => x.counted)], [10, true]); // the old numbers count for him to the end
  h.who = "u3"; h.at = "a3"; await h.play(third, () => "2m");
  // now only questions somebody has had are left over for u4 once the last new ones are gone: they come last, and move nothing
  h.who = "u4"; h.at = "a4"; const fourth = await h.play(await h.post("start", setup({ ...solo, size: 20 })), () => "2m"), fresh = fourth.over.closed.filter((x) => x.counted).length;
  assert.equal(fresh, 19); assert.equal(idsOf("u4").filter((id) => !mine.has(rootOf(id)) && !his.has(rootOf(id)) && !theirs.includes(id)).length, 19);
  assert.equal((await h.get("status")).unused["four|open|j"], 0);
  h.db.exec("DELETE FROM arena_answers WHERE identity_id = 'u4'"); // (as if he had never seen them)
  h.who = "u5"; h.at = "a5"; const last = await h.play(await h.post("start", setup(solo)), () => "2m");
  assert.ok(last.over.closed.every((x) => !x.counted && x.gain === 0));
  // the same question twice on stage at once is a bank that must not start
  assert.throws(() => h.newBank([...old, ...again]), /deals the same question twice/);
});

test("a spare question of a round begun before the numbers changed: it goes back as unused, and somebody else can still get it as new", async () => {
  const old = many(20), h = harness(old), begun = await h.post("start", setup());
  h.newBank([...old.map((x) => ({ ...x, kept: 0 })), ...old.map((x) => ({ ...x, q: { ...x.q, id: `${x.q.id}new` }, k: { ...x.k, of: x.q.id } }))]);
  assert.equal((await h.get("status")).unused["four|open|j"], 0);
  await h.post("resign", { roundId: begun.roundId });
  assert.equal((await h.get("status")).unused["four|open|j"], 19); // all but the one that was on the table
  h.who = "u2"; h.at = "a2"; const round = await h.play(await h.post("start", setup({ passes: false })), () => "2m");
  assert.ok(round.over.closed.every((x) => x.counted));
});

test("the machine team's line on the board of one kind: as new as the player's own, and it never calls a comparison of marks right and wrong", async () => {
  const h = harness([...many(40, filled), ...many(40, filled).map(openly)]), both = setup({ mode: "multi", sits: ["riichi", "open"], passes: false });
  h.cacheMs = 60000; h.newBank([...many(40, filled), ...many(40, filled).map(openly)]); // the lists may be a minute old, his own answers may not
  const guard = async () => (await h.get("modes?mode=multi")).guard;
  assert.deepEqual(await guard(), { n: 0, got: null, people: null, won: 0, lost: 0, rate: null });
  const round = await h.post("start", both);
  await h.post("answer", { roundId: round.roundId, seq: 0, answer: ["2p", "5p", "8p"] }); // just what the machine team picked: seven marks each
  assert.deepEqual(await guard(), { n: 1, got: 0.7, people: 0.7, won: 0, lost: 0, rate: null }); // answered, and nothing decided
  await h.post("answer", { roundId: round.roundId, seq: 1, answer: ["2p", "5p"] }); // ten against seven
  assert.deepEqual(await guard(), { n: 2, got: 0.7, people: 0.85, won: 0, lost: 1, rate: 0 });
  await h.post("answer", { roundId: round.roundId, seq: 2, answer: ["2p"] }); // five against seven
  assert.deepEqual(await guard(), { n: 3, got: 0.7, people: 0.733, won: 1, lost: 1, rate: 0.5 });
  const { me } = await h.get("modes?mode=multi"), told = await guard(); assert.equal(me, null); assert.equal(told.n, 3);
  h.newBank([...many(40, filled), ...many(40, filled).map(openly)]); assert.deepEqual(await guard(), told); // counted again from the database: the same
});

test("the champion on the board of one kind: the place he really has there, however far down, or that he has none", async () => {
  const h = harness([...many(20), ...many(20, four, "riichi")]), seat = (who, level) => { place(h, who, level); const state = stateAt(level); for (const y of Object.values(state.by.four.sides)) Object.assign(y, { n: 40, full: 1e6, judged: level * 1e6, real: level * 1e6, said: 40, quit: 0 }); Object.assign(state.by.four, { said: 80, got: 40, theirs: 40, value: 20, best: 40 }); h.db.prepare("UPDATE arena_players SET state = ? WHERE identity_id = ?").run(JSON.stringify(state), who); };
  for (let i = 0; i < 12; i += 1) seat(`p${i}`, 1 - i / 20);
  const ask = async (who) => { h.db.exec("UPDATE arena_players SET beaten = 0, ledger = (SELECT ledger FROM arena_players WHERE number = 0)"); if (who) judged(h, who); const { champion, top } = await h.get("modes?mode=four"); return [champion.machine, champion.name, champion.place && champion.place.rank, top.length, top.filter((x) => x.boss).map((x) => x.rank)]; };
  assert.deepEqual(await ask(null), [true, "机器队", null, 10, []]);
  assert.deepEqual(await ask("p0"), [false, nameFor(null, "p0"), 1, 10, [1]]);
  assert.deepEqual(await ask("p5"), [false, nameFor(null, "p5"), 6, 10, [6]]); // folded away on the page: the line at the head still has him
  assert.deepEqual(await ask("p10"), [false, nameFor(null, "p10"), 11, 10, []]); // beyond the ten that are sent
  place(h, "q", 2); assert.deepEqual(await ask("q"), [false, nameFor(null, "q"), null, 10, []]); // has never played enough of this kind
  assert.deepEqual((await h.get("board")).top.filter((x) => x.boss).map((x) => x.name), [nameFor(null, "q")]); // and on the big board the server says who he is, not the page by his name
});

test("the boards on the page say what they compare: marks for picking several tiles, right and wrong for the rest; nothing decided yet is not an empty board; the champion stands at the head", async () => {
  const right_ = (x) => ({ ...x, a: { ...x.a, machine: "2m" } }), h = harness([...many(40, filled), ...many(40, filled).map(openly), ...many(40).map(right_), ...many(40, four, "riichi").map(right_)]), { $, $$, press, settle } = await visitOf(h), board = () => $("#topBoard").textContent;
  const tab = async (...names) => { for (const name of names) await press($$("#topBoard .board-tabs button").find((x) => x.textContent === name)); await settle(); }, boss = () => $$("#topBoard .line.boss").map((x) => x.textContent), tip = () => $$("#topBoard .line.boss strong").at(-1).getAttribute("title");
  await tab("读铳牌", "一点读"); assert.deepEqual(boss(), ["擂主机器队等人来打擂"]); // nobody has answered any
  const both = setup({ mode: "multi", sits: ["riichi", "open"], passes: false }), same = ["2p", "5p", "8p"];
  await h.play(await h.post("start", both), () => same); await tab("总榜", "读铳牌", "一点读");
  assert.deepEqual(boss(), ["擂主机器队10 题它得分70%大家得分70%还没分出高下"]); assert.equal(tip(), null);
  await h.play(await h.post("start", both), () => ["2p", "5p"]); await tab("总榜", "读铳牌", "一点读"); // ten against seven, ten times over
  assert.deepEqual(boss(), ["擂主机器队20 题它得分70%大家得分85%按题胜率0%"]); assert.equal(tip(), "同一道题，两边得分不一样的有 10 题，它得分高的 0 题");
  assert.match(board(), /选手单项分立直副露得分率机器队同题判断/); assert.match(board(), /两边得分不一样的，它得分高的占几成。得分率：拿到的分占满分的几成/); assert.doesNotMatch(board(), /一对一错|正确率|等人来打擂/);
  h.who = "u1"; await h.play(await h.post("start", setup({ sits: ["riichi", "open"], passes: false })), () => "1m"); await tab("总榜", "读铳牌", "四选一"); // the machine team gets all of these right, he none
  assert.deepEqual(boss(), ["擂主机器队10 题它对100%大家对0%按题胜率100%"]); assert.equal(tip(), "同一道题，两边一对一错的有 10 题，它对的 10 题"); assert.match(board(), /正确率/); assert.doesNotMatch(board(), /得分率/);
  // somebody else holds the title: at the head with his real place here, or without one; the machine team below him
  const seat = (who, level) => { place(h, who, level); const state = stateAt(level); for (const y of Object.values(state.by.four.sides)) Object.assign(y, { n: 40, full: 1e6, judged: level * 1e6, real: level * 1e6, said: 40, quit: 0 }); Object.assign(state.by.four, { said: 80, got: 40, theirs: 40, value: 20, best: 40 }); h.db.prepare("UPDATE arena_players SET state = ? WHERE identity_id = ?").run(JSON.stringify(state), who); };
  for (let i = 0; i < 12; i += 1) seat(`p${i}`, 1 - i / 20);
  for (const [who, rank] of [["p6", 7], ["p11", 12]]) { h.db.exec("UPDATE arena_players SET beaten = 0"); judged(h, who); await tab("总榜", "读铳牌", "四选一"); assert.match(boss()[0], new RegExp(`^擂主${nameFor(null, who)}第 ${rank} 名立直40 题副露40 题对50%机器队50%判断50%单项分\\d+$`)); assert.match(boss()[1], /^对手机器队/); }
  await tab("一点读"); assert.match(boss()[0], new RegExp(`^擂主${nameFor(null, "p11")}这一种还没上榜总账判胜$`));
});

test("the rules quote nothing about the questions but what was counted from the ones on stage", async () => {
  const h = harness(many(40)), facts = { fill: { "multi|riichi": [[0.08, 0.079, 9], [0.115, 0.107, 9], [0.225, 0.218, 9]], "multi|open": [[0.12, 0.114, 9], [0.235, 0.227, 9], [0.347, 0.336, 9]] }, top: { riichi: [0.223, 0.2228], open: [0.3272, 0.3212] }, best: { riichi: [0.16, 0.2, 0.31], open: [0.25, 0.31, 0.44] }, plain: { riichi: [0.13, 0.16, 0.24], open: [0.14, 0.15, 0.18] }, rare: 4.2, tenpai: 0.28, level: { n: 64952, whole: 0.0151, five: 0.0732 } };
  const told = async (page) => { await page.press(page.$$("#tabs button").find((x) => x.getAttribute("data-to") === "rules")); return page.$("#rules").textContent; };
  const bare = await told(await visitOf(h)); assert.doesNotMatch(bare, /undefined|NaN|null|道题的真实结果|真的中 \d/); // a bank that brings no such numbers: the page quotes none
  h.facts = facts; h.newBank(many(40)); const full = await told(await visitOf(h));
  for (const words of ["副露的单项填空，它选的那张平均说 32.7%，真的中 32.1%；立直的说 22.3%，真的中 22.3%", "立直家：平均估成 8.0% 的那些牌，真的中 7.9%；估成 11.5% 的，真的中 10.7%；估成 22.5% 的，真的中 21.8%", "真中的也只有 22%；副露的有 32%", "每题平均有 4.2 种这样的牌", "现在场上 64952 道题", "最多的一种差 1.5 个百分点", "最多的一档差 7.3 个", "最好的常常只有 20%，扣"]) assert.ok(full.includes(words), words);
  assert.doesNotMatch(full, /undefined|NaN/);
});

test("the machine team on a player's own questions: the fair comparison for somebody who has not played much", async () => {
  const h = harness(many(200));
  h.who = "copy"; // answers what the machine team answers: the same questions, the same points
  const said = new Map(many(200).map(({ q: { id: _, ...q }, a }) => [JSON.stringify(q), a.machine]));
  const { player } = await h.play(await h.post("start", setup({ size: 20, passes: false })), (question) => said.get(JSON.stringify(question)));
  assert.equal(player.onSame, player.points);
  h.who = "poor";
  const poor = (await h.play(await h.post("start", setup({ size: 20 })), (_, seq) => (seq === 3 ? null : "1m"))).player, board = await h.get("board");
  assert.ok(poor.onSame > poor.points + 200 && poor.onSame !== board.machine.points, `${poor.onSame} ${poor.points}`);
  assert.deepEqual([board.top.find((x) => x.you).onSame, board.machine.onSame], [poor.onSame, null]);
  h.newBank(many(200)); // worked out again after a restart: the same
  assert.equal((await h.get("record")).player.onSame, poor.onSame);
});

test("whoever is off the board through another account of the same person is in the owner's list too", async () => {
  const h = harness(many(60)), off = async () => (await h.admin("GET", "players?show=off")).data.players.map((x) => x.number).sort();
  place(h, "a", 0.9); place(h, "b", 0.8, { sameAs: "a" }); place(h, "c", 0.7);
  assert.deepEqual(await off(), []);
  assert.equal((await h.admin("POST", "players/1", { action: "hide" })).status, 200);
  assert.deepEqual(await off(), [1, 2]);
});

test("resigning: the result says what the question on the table cost, and the round adds up", async () => {
  const h = harness(many(60)), begun = await h.post("start", setup());
  await h.post("answer", { roundId: begun.roundId, seq: 0, answer: "2m" });
  const { over, player } = await h.post("resign", { roundId: begun.roundId });
  assert.ok(over.forfeit < 0 && over.gain === over.closed.reduce((sum, x) => sum + x.gain, 0) + over.forfeit && player.points === 1500 + over.gain);
});

test("what was never on the table goes back: spare questions, and the rest of a resigned round", async () => {
  const h = harness(many(100)), unused = async () => (await h.get("status")).unused["four|open|j"];
  const begun = await h.post("start", setup({ size: 20 })); // twenty and twenty-one spares
  assert.equal(await unused(), 59);
  await h.post("answer", { roundId: begun.roundId, seq: 0, answer: "2m" });
  await h.post("resign", { roundId: begun.roundId });
  assert.equal(await unused(), 98); // one answered, one given up
  await h.play(await h.post("start", setup()), right);
  assert.equal(await unused(), 88); // no spare was needed
  await h.play(await h.post("start", setup()), (_, seq) => (seq === 3 ? null : "2m"));
  assert.equal(await unused(), 77); // a passed question has been seen
  assert.equal(Number(h.db.prepare("SELECT SUM(times) AS n FROM arena_dealt").get().n), 23);
});

test("strangers with the same phone model are not one person; the same phone at the same address is", async () => {
  const h = harness(many(200));
  h.db.prepare("INSERT INTO identity_cluster_members VALUES ('one', 'model', 1), ('two', 'model', 1), ('three', 'model', 1)").run();
  for (const [who, at] of [["one", "10.0.0.1"], ["two", "10.9.9.9"], ["three", "10.0.0.1"]]) { h.who = who; h.at = at; await h.play(await h.post("start", setup()), wrong); }
  assert.deepEqual(h.db.prepare("SELECT identity_id AS who, person FROM arena_players WHERE number > 0 ORDER BY number").all().map((x) => ({ ...x })), [{ who: "one", person: 1 }, { who: "two", person: 2 }, { who: "three", person: 1 }]);
  assert.equal((await h.get("board")).players, 2);
});

test("addresses: an IPv6 connection counts as one, new players per address are capped, what others resigned does not lock anybody out", async () => {
  assert.equal(addressBlock("2001:db8:1:2:aaaa::1"), addressBlock("2001:0DB8:0001:0002::ffff"));
  assert.notEqual(addressBlock("2001:db8:1:2::1"), addressBlock("2001:db8:1:3::1"));
  assert.deepEqual(["::ffff:10.1.2.3", "10.1.2.3", "::1", "fe80::1%eth0", ""].map(addressBlock), ["10.1.2.3", "10.1.2.3", "0:0:0:0::/64", "fe80:0:0:0::/64", "noip"]);
  const h = harness(many(700));
  for (let i = 0; i < NEW_PER_DAY_ADDRESS + 5; i += 1) { h.who = `idle${i}`; h.at = `2001:db8:1:2::${i + 1}`; assert.equal((await h.call("POST", "start", setup({ passes: false }))).status, 200); } // opening rounds without playing uses nothing up
  h.db.exec("UPDATE arena_rounds SET status = 'void'");
  for (let i = 0; i < NEW_PER_DAY_ADDRESS; i += 1) { h.who = `new${i}`; h.at = `2001:db8:1:2::${i + 1}`; await h.post("resign", { roundId: (await h.post("start", setup({ size: 10 }))).roundId }); }
  h.who = "late";
  assert.match((await h.call("POST", "start", setup())).data.error, /新来的选手太多/);
  h.at = "2001:db8:1:3::1";
  assert.equal((await h.call("POST", "start", setup())).status, 200);
  h.who = "new0"; h.at = "2001:db8:1:2::77"; h.clock += 86400000;
  assert.equal((await h.call("POST", "start", setup())).status, 200); // old players come back
});

test("one address cannot set aside a whole kind of question: what its open rounds hold is counted in full, spares and all", async () => {
  const rounds = async (h, list) => { const out = []; for (const [who, at, size, passes] of list) { h.who = who; h.at = at; out.push(await h.call("POST", "start", setup({ size, passes }))); } return out; }, held = (h, at) => { h.at = at; return h.db.prepare("SELECT order_json AS o FROM arena_rounds WHERE status = 'active'").all().reduce((n, x) => n + JSON.parse(x.o).length, 0); };
  // new accounts by the dozen from one address, none of which ever answers: the rest of the world still has questions
  const h = harness(many(1400)), crowd = await rounds(h, Array.from({ length: 14 }, (_, i) => [`x${i}`, "10.0.0.1", 50, true]));
  assert.deepEqual(crowd.map((x) => x.status), Array.from({ length: 14 }, (_, i) => (i < 6 ? 200 : 400))); assert.match(crowd[6].data.error, /^这个网络开着的轮太多了，等有人打完再来。$/);
  assert.equal(held(h), 6 * 104); assert.equal((await rounds(h, [["y", "10.0.0.2", 50, true]]))[0].status, 200);
  // what does not fit any more may still do in a smaller size; a round that is over makes room again, whichever way it ended
  assert.deepEqual((await rounds(h, [["z", "10.0.0.1", 10, false]])).map((x) => x.status), [400]);
  h.who = "x0"; await h.post("resign", { roundId: crowd[0].data.roundId }); assert.equal((await rounds(h, [["z", "10.0.0.1", 50, true]]))[0].status, 200);
  // fifteen rounds of twenty are no trouble; whoever has one open comes back to it, full or not
  const home = harness(many(1400)), family = await rounds(home, Array.from({ length: 16 }, (_, i) => [`f${i}`, "10.0.0.1", 20, true])); assert.deepEqual([family.filter((x) => x.status === 200).length, family[15].status], [15, 400]);
  home.who = "f3"; const back = await home.post("start", setup({ size: 20 })); assert.deepEqual([back.roundId, back.resumed], [family[3].data.roundId, true]);
  // a round that is kept alive by one move a day holds its questions just the same
  const slow = harness(many(1400)), kept = await rounds(slow, Array.from({ length: 6 }, (_, i) => [`s${i}`, "10.0.0.1", 50, true]));
  for (let day = 0; day < 3; day += 1) { slow.clock += 23 * 3600000; for (const [i, x] of kept.entries()) { slow.who = `s${i}`; assert.equal((await slow.call("POST", "answer", { roundId: x.data.roundId, seq: day, answer: "2m" })).status, 200); } }
  assert.equal((await rounds(slow, [["t", "10.0.0.1", 10, true]]))[0].status, 400); assert.equal((await rounds(slow, [["t", "2001:db8::1", 10, true]]))[0].status, 200);
});

test("the shared allowance charges only the actual questions and spares available", async () => {
  for (const stock of [624, 625]) {
    const h = harness(many(stock));
    const begin = (who, size, passes) => {
      h.who = who;
      return h.call("POST", "start", setup({ size, passes }));
    };
    for (let i = 0; i < 5; i++) assert.equal((await begin("large"+i, 50, true)).status, 200);
    for (let i = 0; i < 9; i++) assert.equal((await begin("small"+i, 10, false)).status, 200);
    const held = () => h.db.prepare("SELECT SUM(json_array_length(order_json)) AS n FROM arena_rounds WHERE status='active'").get().n;
    assert.equal(held(), 610);
    const last = await begin("last", 10, true);
    if (stock === 624) {
      assert.equal(last.status, 200);
      assert.equal(held(), 624);
    } else {
      assert.equal(last.status, 400);
      assert.equal(held(), 610);
      assert.equal((await begin("last", 10, false)).status, 200);
      assert.equal(held(), 620);
    }
  }
});

test("nobody meets the same question twice, not even on a second account of the same person; when a kind runs out it says so", async () => {
  const h = harness(many(40));
  const used = new Set();
  const note = (over) => over.closed.forEach((x) => { const key = JSON.stringify(x.question); assert.ok(!used.has(key)); used.add(key); });
  note((await h.play(await h.post("start", setup({ passes: false })), wrong)).over);
  note((await h.play(await h.post("start", setup({ passes: false })), wrong)).over);
  h.db.prepare("INSERT INTO identity_cluster_members VALUES ('u1', 'c', 1), ('u1-again', 'c', 1)").run(); // the same phone, the same address
  h.who = "u1-again";
  note((await h.play(await h.post("start", setup({ passes: false })), wrong)).over);
  note((await h.play(await h.post("start", setup({ passes: false })), wrong)).over);
  assert.equal(used.size, 40);
  assert.match((await h.call("POST", "start", setup())).data.error, /只剩 0 道您没做过/);
});

test("a day has a limit for a player and for an address; the day turns at midnight UTC+8", async () => {
  const h = harness(many(1500));
  h.clock = Date.parse("2026-12-24T15:00:00Z"); // 23:00 in UTC+8
  assert.equal(PER_DAY, 200);
  for (let i = 0; i < 3; i += 1) await h.play(await h.post("start", setup({ size: 50 })), wrong);
  await h.post("resign", { roundId: (await h.post("start", setup({ size: 20 }))).roundId }); // a resigned round counts in full
  assert.equal((await h.get("status")).quota.left, 30);
  assert.match((await h.call("POST", "start", setup({ size: 50 }))).data.error, /今天还能打 30 题/);
  await h.play(await h.post("start", setup({ size: 20 })), wrong);
  await h.play(await h.post("start", setup({ size: 10 })), wrong);
  assert.match((await h.call("POST", "start", setup())).data.error, /明天再来/);
  h.clock = Date.parse("2026-12-24T16:00:01Z"); // midnight has passed
  assert.equal((await h.get("status")).quota.left, PER_DAY);
  // the address allowance is 1,000 here: five players answer a hundred each and leave fifty on the table, five more only open a round
  for (let i = 0; i < 10; i += 1) { h.who = `crowd${i}`; for (let k = 0; k < (i < 5 ? 3 : 1); k += 1) { const begun = await h.post("start", setup({ size: 50, passes: false })); if (i < 5 && k < 2) await h.play(begun, wrong); } }
  h.who = "one-more";
  assert.match((await h.call("POST", "start", setup())).data.error, /这个网络/); // rounds that are open count in full
  h.at = "elsewhere";
  assert.equal((await h.call("POST", "start", setup())).status, 200);
});

test("the record: every round, where the machine was beaten, and a finished round can be opened again", async () => {
  const h = harness([...many(60), ...many(60, filled)]);
  const first = await h.play(await h.post("start", setup({ passes: false })), (_, seq) => (seq < 7 ? "2m" : "1m"));
  const second = await h.play(await h.post("start", setup({ mode: "multi", sits: ["riichi"] })), (_, seq) => (seq === 0 ? null : ["2p", "5p"]));
  const open = await h.post("start", setup());
  const { gain } = await h.post("answer", { roundId: open.roundId, seq: 0, answer: "2m" });
  const { rounds, places, player, pending } = await h.get("record");
  assert.equal(pending, gain);
  assert.equal(1500 + rounds.reduce((sum, x) => sum + x.gain, 0) + pending, player.points);
  assert.deepEqual(rounds.map((x) => [x.id, x.mode, x.size, x.answered, x.result]), [[second.over.roundId, "multi", 10, 10, "win"], [first.over.roundId, "four", 10, 10, first.over.result]]);
  assert.deepEqual(rounds.map((x) => [x.mine, x.machine]), [[100, 70], [7, first.over.standing.machine]]);
  const multi = places.find((x) => x.mode === "multi"), one = places.find((x) => x.mode === "four");
  assert.equal(multi.better, multi.n);
  assert.deepEqual([one.n, one.mine, one.better], [10, 7, first.over.closed.filter((x) => x.points > x.machinePoints).length]);
  assert.equal(player.won, 1 + (first.over.result === "win"));
  const again = await h.get(`round?id=${first.over.roundId}`);
  assert.deepEqual(again.over, first.over);
});

test("a new bank under a live round: the round is void, what was not answered comes back for the day; old results stay", async () => {
  const h = harness(many(60));
  const done = await h.play(await h.post("start", setup()), right);
  const begun = await h.post("start", setup());
  const { ladder } = await h.post("answer", { roundId: begun.roundId, seq: 0, answer: "2m" });
  h.newBank(many(60, four, "riichi"));
  const status = await h.get("status");
  assert.deepEqual([status.unfinished, status.quota.left, status.player.points], [null, PER_DAY - 11, ladder.points]); // the one that was answered stays settled and counts for the day
  assert.equal(ladder.points > done.player.points, true);
  assert.equal((await h.call("POST", "answer", { roundId: begun.roundId, seq: 0, answer: "2m" })).status, 400);
  assert.match((await h.call("GET", `round?id=${done.over.roundId}`)).data.error, /题库更新过/);
  assert.equal((await h.get("record")).rounds.length, 1);
  // The same questions with other answers of the machine team are another bank too: the seal would not open.
  h.who = "u2";
  const other = await h.post("start", setup({ sits: ["riichi"] }));
  h.newBank(many(60, four, "riichi").map((item) => ({ ...item, a: { ...item.a, machine: "4m" } })));
  assert.equal((await h.get("status")).unfinished, null);
  assert.equal((await h.call("POST", "answer", { roundId: other.roundId, seq: 0, answer: "2m" })).status, 400);
});

test("a new bank while a player reads an explanation: the next question, which nobody has seen, is new again", async () => {
  for (const asked of [false, true]) {
    const h = harness(many(60)), { roundId } = await h.post("start", setup());
    await h.post("answer", { roundId, seq: 0, answer: "2m", hold: true });
    if (asked) await h.post("next", { roundId, seq: 1 });
    h.newBank(many(60).map((item) => ({ ...item, a: { ...item.a, machine: "4m" } })));
    const { unfinished, unused } = await h.get("status");
    assert.deepEqual([unfinished, unused["four|open|j"]], [null, asked ? 58 : 59]);
  }
});

test("nonsense is refused politely, whatever its shape", async () => {
  const h = harness(many(60));
  const odd = [{ sits: [] }, { rooms: ["nowhere"] }, { mode: "constructor" }, { mode: "__proto__" }, { size: 7 }, { size: "1e1" === 10 }, { sits: ["closed"] }, { mode: "name" }, { rooms: "j" }, { sits: { 0: "open" } }, { size: 1e9 }, { size: { valueOf: "x" } }, { mode: { toString: "x" } }, { sits: [{ toString: "x" }] }];
  for (const bad of odd) assert.equal((await h.call("POST", "start", setup(bad))).status, 400, JSON.stringify(bad));
  for (const body of [null, [], "x", 3, new Error("broken json")]) assert.equal((await h.call("POST", "start", body)).status, 400);
  const a = await h.post("start", setup());
  for (const answer of [undefined, null, {}, [], ["2m", "3m"], "right", 0, { toString: "x" }]) assert.equal((await h.call("POST", "answer", { roundId: a.roundId, seq: 0, answer })).status, 400);
  for (const seq of [-1, 0.5, "x", null, {}, 1e9]) if (Number(seq) !== 0) assert.equal((await h.call("POST", "answer", { roundId: a.roundId, seq, answer: "2m" })).status, 400);
  for (const [method, route] of [["GET", "start"], ["POST", "status"], ["GET", "constructor"], ["POST", "toString"], ["GET", "arena-bank.json"], ["GET", ""]]) assert.equal((await h.call(method, route, {})).handled, false);
  assert.equal((await h.get("status")).unfinished.closed.length, 0);
});

test("the bank refuses to live where the web server could hand it out", () => {
  const inside = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "public", "arena-test-bank");
  const dir = decodeURIComponent(inside);
  fs.mkdirSync(dir);
  try {
    fs.writeFileSync(path.join(dir, "arena-bank.sqlite"), "");
    process.env.ARENA_BANK_ROOT = dir;
    assert.throws(() => createArenaService({ db: null, sourceRoot: dir }).init(), /must not live inside the public directory/);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

const DAY = 86400000;
test("a round nobody touches for a day is lost by itself, whether or not anybody comes by, and its questions go back", async () => {
  const h = harness(many(30));
  h.who = "gone";
  const begun = await h.post("start", setup());
  assert.equal(Math.round((Date.parse(begun.until) - h.clock) / 60000), 24 * 60);
  await h.post("answer", { roundId: begun.roundId, seq: 0, answer: "2m" });
  h.clock += 23 * DAY / 24;
  h.sweep();
  h.who = "u2";
  await h.post("resign", { roundId: (await h.post("start", setup())).roundId });
  h.who = "gone";
  const still = await h.get("status");
  assert.deepEqual([still.unfinished.closed.length, still.idleHours, still.lately], [1, 24, null]); // there is still time, and every answer starts the clock again
  h.clock += DAY / 24;
  h.sweep(); // by the clock alone
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM arena_rounds WHERE status = 'active'").get().n, 0);
  const { unfinished, player, unused, lately } = await h.get("status");
  assert.deepEqual([unfinished, player.lost, player.answered, unused["four|open|j"]], [null, 1, 1, 30 - 2 - 1]); // the question on the table is gone, though it is no answer of his; the rest is new again
  assert.deepEqual([lately.roundId, lately.answered, lately.closed, lately.total], [begun.roundId, 1, 1, 10]);
  const { over } = await h.get(`round?id=${begun.roundId}`), { rounds } = await h.get("record");
  assert.deepEqual([over.result, over.late, over.closed.length, rounds[0].late, rounds[0].result], ["resigned", true, 1, true, "resigned"]);
  assert.ok(over.forfeit < 0 && over.forfeit === lately.forfeit); // walking away is not free
  h.who = "u2"; // whoever gave up himself is not told that he ran out of time
  assert.deepEqual([(await h.get("status")).lately, (await h.get("record")).rounds[0].late], [null, false]);
});

test("rounds begun under the longer limit get the whole day from the moment the shorter one comes into force", async () => {
  // as a round from before the reason was written down: the server works it out once, when it starts
  const items = many(60), h = harness(items), ago = (days) => new Date(h.clock - days * DAY).toISOString(), late = async (issued, ended) => { h.db.prepare("UPDATE arena_rounds SET issued_at = ?, completed_at = ?, late = NULL WHERE id = ?").run(ago(issued), ago(ended), id); h.newBank(items); return (await h.get("record")).rounds.find((x) => x.id === id).late; };
  const { roundId: id } = await h.post("start", setup());
  h.db.prepare("UPDATE arena_rounds SET started_at = ?, issued_at = ?").run(ago(3), ago(3));
  h.sweep();
  const { unfinished } = await h.get("status");
  assert.equal(Math.round((Date.parse(unfinished.until) - h.clock) / 60000), 24 * 60);
  h.clock += DAY + 60000;
  h.sweep();
  assert.deepEqual([(await h.get("status")).unfinished, (await h.get("status")).lately.roundId], [null, id]);
  assert.deepEqual([await late(9, 1.5), await late(4, 1.5)], [true, false]); // over before the change: it took a week then, and somebody who came back after two days and gave up did so himself
});

test("the page and the time limit: said before the round, while it waits, and once when it has run out", async () => {
  const h = harness(Array.from({ length: 80 }, (_, n) => drawable("four", "open", n))), { $, $$, press, settle } = await visitOf(h);
  await press($("#startBtn"));
  assert.match($("#readyIdle").textContent, /^一轮放着 24 小时不动，算超时，自动判负。认输、超时的时候，桌上没答的那一题按答错扣分。$/); // both, before he begins
  await press($("#readyYes")); await press($$("#ask .opt")[1]); await press($("#ask .go")); await press($(".leave"));
  h.clock = Date.now(); h.db.prepare("UPDATE arena_rounds SET issued_at = ?").run(new Date(Date.now() - 1000).toISOString()); h.db.exec("UPDATE arena_meta SET value = '2026-01-01T00:00:00.000Z' WHERE name LIKE 'idle-%'");
  await press($("#tabs [data-to=lobby]"));
  const end = new Date(Date.now() - 1000 + DAY); assert.ok($("#unfinished").textContent.includes(`请在 ${end.getMonth() + 1} 月 ${end.getDate()} 日 ${end.getHours()}:${String(end.getMinutes()).padStart(2, "0")} 以前接着打，过了算超时，自动判负。`), $("#unfinished").textContent); assert.doesNotMatch($("#unfinished").textContent, /还剩/); assert.ok($("#lately").hidden); // the moment itself: a page that is left open does not go stale
  await press($$("#unfinished button")[0]); await press($(".leave")); // he turns up the second question
  h.clock += DAY; await press($("#tabs [data-to=lobby]"));
  assert.ok($("#unfinished").hidden && !$("#lately").hidden); assert.match($("#lately").textContent, /您上一轮超时判负了.*答了 1 \/ \d+ 题.*桌上没答的那一题按答错扣，−\d+ 分/);
  await press($$("#lately button")[0]); await settle();
  assert.match($(".final-head h2").textContent, /这一轮超时，判负/); assert.match($(".final-head").textContent, /其中桌上没答的那一题按答错扣，−\d+ 分/); assert.match($(".cta-row").textContent, /^← 回大厅/);
  await press($("#tabs [data-to=record]")); assert.match($("#record .rounds").textContent, /超时判负/);
  await press($("#tabs [data-to=lobby]")); assert.ok($("#lately").hidden); // told once
  await press($("#tabs [data-to=rules]")); assert.match($("#rulesLists").textContent, /时限：一轮放着 24 小时不动，算超时，自动判负。答一题、pass 一题、翻开下一题，都从头再算 24 小时。到了时间，桌上没答的那一题按答错扣分，还没翻开的不算。/);
});

// ----- the time limit, and questions nobody answered -------------------------------------------
const until = async (h) => Date.parse((await h.get("status?hold=1")).unfinished.until);
test("time is up at one and the same moment, whatever he does and whichever page he comes back to: a moment before everything goes, from then on nothing", async () => {
  const items = many(60).map((x) => ({ ...x, a: { ...x.a, machine: "2m" } }));
  for (const [route, extra] of [["answer", { answer: "2m" }], ["answer", { answer: "2m", hold: true }], ["pass", {}], ["next", {}], ["next", { whole: true }], ["resign", {}]]) for (const before of [null, "status", "record", "clues", "board", "modes?mode=four", "sweep"]) for (const late of [-1, 0, 15000]) {
    const h = harness(items); h.step = 0;
    const { roundId } = await h.post("start", setup()); h.clock = await until(h) + late;
    if (before === "sweep") h.sweep(); else if (before) await h.get(before);
    const res = await h.call("POST", route, { roundId, seq: 0, ...extra }), said = `${route} ${JSON.stringify(extra)}, first ${before}, ${late} ms`;
    if (late < 0) { assert.equal(res.status, 200, said); continue; }
    assert.deepEqual([res.status, res.data.late], [400, roundId], said); assert.match(res.data.error, /^这一轮放着超过 24 小时没有动，已经判负/);
    const { rounds, player } = await h.get("record"), { late: told, result, answered, gain } = rounds[0];
    assert.deepEqual([rounds.length, told, result, answered, player.lost, player.resigned, player.points], [1, true, "resigned", 0, 1, 1, 1500 + gain], said); assert.ok(gain < 0, said);
    assert.deepEqual([(await h.get("clues")).locked, (await h.get("status")).unfinished], [undefined, null], said); // nothing stays locked behind it
  }
  // many of them at once: the last one is treated like the first
  const h = harness(many(200)); let last = null; h.step = 0;
  for (let i = 1; i <= 9; i += 1) { h.who = `m${i}`; h.at = `10.0.0.${i}`; h.clock += 1000; last = await h.post("start", setup()); }
  h.clock += DAY; assert.equal((await h.call("POST", "answer", { roundId: last.roundId, seq: 0, answer: "2m" })).data.late, last.roundId);
});

test("the next question is handed out when he asks for it: until then nobody has seen it, and it is nobody's fault", async () => {
  const items = many(60), plain = new Map(items.map(({ q: { id, ...q } }) => [id, JSON.stringify(q)]));
  for (const how of ["gives up", "runs out of time"]) for (const asked of [false, true]) {
    const h = harness(items), { roundId } = await h.post("start", setup()), order = JSON.parse(h.db.prepare("SELECT order_json AS o FROM arena_rounds").get().o), second = plain.get(order[1]), free = async () => (await h.get("status?hold=1")).unused["four|open|j"], unused = await free();
    const res = await h.call("POST", "answer", { roundId, seq: 0, answer: "1m", hold: true });
    assert.deepEqual([res.data.waiting, res.data.question, "counts" in res.data, res.data.truth.right], [true, null, false, "2m"]);
    const look = await h.call("GET", "status?hold=1"); assert.deepEqual([look.data.unfinished.waiting, look.data.unfinished.question, look.data.unfinished.closed.length], [true, null, 1]);
    for (const x of [res, look, await h.call("GET", "record")]) assert.ok(!x.text.includes(second)); // it has not left the server
    assert.equal((await h.call("POST", "next", { roundId, seq: 0 })).status, 400); assert.equal((await h.call("POST", "next", { roundId, seq: 2 })).status, 400);
    if (asked) { const one = await h.post("next", { roundId, seq: 1 }), again = await h.post("next", { roundId, seq: 1 }); assert.deepEqual([JSON.stringify(one.question), one.counts, again.question], [second, true, one.question]); } // asked twice, the answer may have got lost: the same one
    if (how === "gives up") await h.post("resign", { roundId }); else { h.clock += DAY; h.sweep(); }
    const { over } = await h.get(`round?id=${roundId}`), rows = h.db.prepare("SELECT seq, forfeited FROM arena_answers ORDER BY seq").all().map((x) => ({ ...x })), { player } = await h.get("status");
    assert.deepEqual([over.result, over.late, over.closed.length, over.forfeit < 0], ["resigned", how !== "gives up", 1, asked], `${how} ${asked}`);
    assert.deepEqual([rows.length, player.points, player.lost, player.answered], [asked ? 2 : 1, 1500 + res.data.gain + over.forfeit, 1, 1]); // the round is lost either way; only what he has seen costs anything
    assert.equal(await free(), unused + items.length - unused - (asked ? 2 : 1)); // and what nobody has seen can be dealt again as new
  }
  // after a pass there is nothing to read: the next one comes at once. So it does for a page from before, which would not ask
  const h = harness(items), { roundId } = await h.post("start", setup({ size: 20 }));
  assert.ok((await h.post("pass", { roundId, seq: 0, hold: true })).question); assert.ok((await h.post("answer", { roundId, seq: 1, answer: "2m" })).question);
  await h.post("answer", { roundId, seq: 2, answer: "2m", hold: true }); const old = (await h.get("status")).unfinished; assert.ok(old.question && !old.waiting); assert.deepEqual((await h.get("status?hold=1")).unfinished.question, old.question);
  await h.post("answer", { roundId, seq: 3, answer: "2m", hold: true }); assert.ok((await h.post("start", setup())).question); // he presses start in another window: he is on his way to the table
  await h.post("answer", { roundId, seq: 4, answer: "2m", hold: true }); const whole = await h.post("next", { roundId, whole: true }); assert.deepEqual([whole.closed.length, whole.waiting, Boolean(whole.question)], [5, false, true]); // back from the lobby
  h.who = "u2"; assert.equal((await h.call("POST", "next", { roundId, whole: true })).status, 400);
  // the clock runs from the moment the question is there, for the time it took and for the limit
  h.who = "u1"; await h.post("answer", { roundId, seq: 5, answer: "2m", hold: true }); h.clock += DAY / 2; await h.post("next", { roundId, seq: 6 }); assert.ok(await until(h) - h.clock > DAY - 60000); h.clock += 5000; await h.post("answer", { roundId, seq: 6, answer: "2m", hold: true });
  assert.ok(h.db.prepare("SELECT elapsed_ms AS ms FROM arena_answers WHERE seq = 6").get().ms < 20000);
});

test("rounds that are open when this comes into force: nobody is taken to have seen the question behind his last answer; why a round was lost does not change with the limit", async () => {
  const items = many(120), h = harness(items), open = {};
  for (const [who, moves] of [["fresh", []], ["answered", ["answer"]], ["passed", ["answer", "pass"]]]) { h.who = who; h.at = who; const { roundId } = await h.post("start", setup()); open[who] = roundId; for (const [seq, move] of moves.entries()) await h.post(move, { roundId, seq, answer: "2m" }); }
  h.db.exec("ALTER TABLE arena_rounds DROP COLUMN waiting; ALTER TABLE arena_rounds DROP COLUMN late; DELETE FROM schema_migrations WHERE id LIKE '012%'"); h.newBank(items);
  assert.deepEqual(Object.values(open).map((id) => h.db.prepare("SELECT waiting FROM arena_rounds WHERE id = ?").get(id).waiting), [0, 1, 0]);
  h.who = "answered"; const { question } = (await h.get("status")).unfinished; assert.ok(question); // his page is from before: he goes on where he was
  assert.equal((await h.post("answer", { roundId: open.answered, seq: 1, answer: "2m" })).error, undefined);
  // three days old when the limit came, given up by hand an hour later: that is not running out of time, though it is longer than a day
  h.who = "hand"; h.at = "hand"; const { roundId } = await h.post("start", setup()), since = Date.parse(h.db.prepare("SELECT value FROM arena_meta WHERE name = 'idle-24h'").get().value); h.db.prepare("UPDATE arena_rounds SET issued_at = ? WHERE id = ?").run(new Date(since - 3 * DAY).toISOString(), roundId);
  const { over } = await h.post("resign", { roundId }); assert.deepEqual([over.late, (await h.get("status")).lately, (await h.get("record")).rounds[0].late], [false, null, false]);
  h.db.prepare("UPDATE arena_rounds SET late = NULL WHERE id = ?").run(roundId); h.newBank(items); assert.equal((await h.get("record")).rounds[0].late, false); // as a round from before the reason was written down
});

test("a question nobody answered costs points and proves nothing: no place, no count, no share right, no better reader on either side", async () => {
  const both = { sits: ["riichi", "open"], passes: false }, h = harness([...many(400), ...many(400, four, "riichi")]), lose = async (how) => { const { roundId, error } = await h.post("start", setup(both)); assert.equal(error, undefined); if (how) await h.post("resign", { roundId }); else { h.clock += DAY; h.sweep(); } };
  for (let i = 0; i < 110; i += 1) { await lose(i % 2); if (i % 2) h.clock += DAY; }
  const { player, machine, players, top } = await h.get("status");
  assert.deepEqual([players, top, player.rank, player.why, player.answered, player.proof.n, player.lost], [0, [], null, "fresh", 0, 0, 110]); assert.ok(player.points < 1500);
  assert.deepEqual([player.ledger.n, player.ledger.lead, player.ledger.better, player.ledger.passed, machine.ledger.better, machine.walked, machine.won], [0, 0, null, 110, null, 110, 110]); // the machine team has beaten nobody
  // somebody who has answered ten and then walks away ten times is still somebody who has answered ten
  h.who = "u2"; h.at = "u2"; const facts = async () => { const { me, guard } = await h.get("modes?mode=four"), { player: x } = await h.get("status"); return [me.sides, me.few, me.n, me.got, me.theirs, me.chose, guard, x.answered, x.proof.n, x.proof.got, x.proof.chose, x.proof.out, x.ledger.n, x.ledger.lead]; };
  await h.play(await h.post("start", setup(both)), (_, seq) => (seq % 3 ? "2m" : "1m")); const before = await facts(), points_ = (await h.get("status")).player.points;
  for (let i = 0; i < 10; i += 1) { await lose(i % 2); if (i % 2) h.clock += DAY; }
  assert.deepEqual(await facts(), before); assert.deepEqual([before[0], before[1], before[2]], [{ riichi: 5, open: 5 }, true, 10]); assert.ok((await h.get("status")).player.points < points_ - 50); // but it is not free
  // worked out again from the first answer on, everything is the same
  const rows = () => h.db.prepare("SELECT number, skill, state, ledger, answered, beaten FROM arena_players ORDER BY number").all().map((x) => ({ ...x })), was = rows();
  h.db.exec("UPDATE arena_meta SET value = 'x' WHERE name = 'rules'"); h.newBank([...many(400), ...many(400, four, "riichi")]); assert.deepEqual(rows(), was);
});

test("giving up on hard questions makes nobody the champion, and an account that never answered takes nobody's place", async () => {
  const h = harness(many(60).map((x) => ({ ...x, a: { ...x.a, machine: "3m" } })));
  await h.play(await h.post("start", setup({ passes: false })), right);
  // just short of the badge (as with passes): a resigned question must not bring it, an answer does
  const near = { ...core.newLedger(), n: 200, lead: 40, you: core.newLedger().you.map(() => 99.9), machine: core.newLedger().machine.map(() => 0.01) }; h.db.prepare("UPDATE arena_players SET ledger = ? WHERE identity_id = 'u1'").run(JSON.stringify(near));
  const { player } = await h.post("resign", { roundId: (await h.post("start", setup())).roundId }); assert.deepEqual([player.ledger.better, player.ledger.n], [null, 200]);
  const { roundId } = await h.post("start", setup()); assert.equal((await h.post("answer", { roundId, seq: 0, answer: "2m" })).ladder.ledger.better, "you");
  // the same person again, first seen with a round he only looked at: his place is the account that has answers
  const two = harness(many(60)); two.db.exec("INSERT INTO identity_cluster_members VALUES ('look', 'p', 1), ('play', 'p', 1)");
  two.who = "look"; await two.post("resign", { roundId: (await two.post("start", setup())).roundId }); two.who = "play"; await two.play(await two.post("start", setup()), right);
  const board = await two.get("board"); assert.deepEqual([board.players, board.top.map((x) => x.name), board.player.why], [1, [nameFor(null, "play")], "few"]);
});

test("many rounds run out at once: a moment at a time, nobody waits for it, and one that cannot be settled does not hold up the others", async () => {
  const h = harness(many(1400)); h.cacheMs = 5000; for (let i = 0; i < 300; i += 1) place(h, `p${i}`, Math.sin(i));
  for (let i = 0; i < 120; i += 1) { h.who = `gone${i}`; h.at = `10.${i}.0.1`; assert.ok((await h.post("start", setup({ passes: false }))).roundId); }
  h.db.exec("UPDATE arena_players SET state = 'broken' WHERE identity_id = 'gone0'"); h.clock += DAY;
  const left = () => Number(h.db.prepare("SELECT COUNT(*) AS n FROM arena_rounds WHERE status = 'active'").get().n), error = console.error, said = []; console.error = (...x) => said.push(x.join(" "));
  try {
    const from = performance.now(); h.sweep(); const took = performance.now() - from; assert.ok(took < 400, `${took} ms at a stretch`);
    for (let i = 0; i < 200 && left() > 1; i += 1) await new Promise((go) => setTimeout(go, 50));
  } finally { console.error = error; }
  assert.equal(left(), 1); assert.match(said[0], /was not settled/); assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM arena_rounds WHERE late = 1").get().n, 119);
  assert.equal((await h.get("board")).players, 300);
});

test("the page and a round that has run out: straight to the result, nothing to look at where nothing was answered, and a lobby left open notices by itself", async () => {
  const h = harness(Array.from({ length: 160 }, (_, n) => drawable("four", "open", n))); h.step = 0; h.clock = Date.now();
  const { $, $$, press, settle, ticks, window } = await visitOf(h), begin = async () => { await press($("#tabs [data-to=lobby]")); await press($("#startBtn")); await press($("#readyYes")); }, answer = async () => { await press($$("#ask .opt")[1]); await press($("#ask .go")); }, end = async () => { h.clock = await until(h) + 1; };
  // while a question is on the table
  await begin(); await answer(); assert.match($("#ask .actions.after .go").textContent, /下一题/); await press($("#ask .go")); await end(); await answer();
  assert.ok($("#result").classList.contains("is-active")); assert.match($(".final-head h2").textContent, /这一轮超时，判负/); assert.equal($$(".review button").length, 1); assert.match($(".cta-row").textContent, /^← 回大厅/);
  await press($(".cta-row button")); assert.ok($("#lately").hidden && !$("#setupPanel").hidden); // he has just been told
  // while he is reading the explanation: no second question, and it costs nothing
  await begin(); await answer(); const lost = $("#duel .round em").textContent; await end(); await press($("#ask .go"));
  assert.match($(".final-head h2").textContent, /这一轮超时，判负/); assert.match($("#result .gain").textContent, new RegExp(`总榜这一轮 ${lost.replace("+", "\\+")} 分`)); assert.doesNotMatch($(".final-head").textContent, /桌上没答的那一题/);
  // from the lobby
  await begin(); await answer(); await press($("#ask .go")); await press($(".leave")); assert.ok(!$("#unfinished").hidden); await end(); await press($$("#unfinished button")[0]); assert.match($(".final-head h2").textContent, /这一轮超时，判负/);
  // the lobby stays open and nobody touches it; and a round without a single answer has nothing to turn over
  await begin(); await press($(".leave")); assert.ok(!$("#unfinished").hidden && $("#setupPanel").hidden); await end(); vm.runInContext("Date.now = ((now) => () => now() + 2 * 86400000)(Date.now)", window); for (const tick of ticks) tick(); await settle(); // two days later
  assert.ok($("#unfinished").hidden && !$("#setupPanel").hidden && !$("#lately").hidden && $("#lobby").classList.contains("is-active")); assert.match($("#lately").textContent, /一题都没有答，一共 \d+ 题/); assert.deepEqual($$("#lately button").map((x) => x.textContent), ["知道了"]);
  await press($("#tabs [data-to=record]")); assert.equal($$(".rounds button").length, 3); assert.equal($$(".rounds div").length, 1); assert.match($(".rounds div").textContent, /答了 0 \/ \d+ 题.*超时判负/);
  // giving up: what it costs is said as it is, with a question on the table or without
  await begin(); await answer(); await press($(".leave")); await press($$("#unfinished button")[1]); assert.match($("#unfinished").textContent, /认输算输一轮。这一轮的 \d+ 题，开局那天已经算进题量，认输不退。/); assert.doesNotMatch($("#unfinished").textContent, /按答错扣分|今天的题量/);
  await press($$("#unfinished button")[0]); await press($(".leave")); await press($$("#unfinished button")[1]); assert.match($("#unfinished").textContent, /桌上没答的那一题按答错扣分，也不给看答案/);
  assert.ok($("#oops").hidden);
});

test("the machine team's share of rounds won: only those played to the end, on the page and in the details", async () => {
  const h = harness(many(200)), { $, press, settle } = await visitOf(h), head = async () => { await press($("#tabs [data-to=lobby]")); await settle(); return $("#tallyAll .guard").textContent; };
  h.who = "gone"; for (let i = 0; i < 3; i += 1) await h.post("resign", { roundId: (await h.post("start", setup())).roundId }); h.who = "u1";
  assert.match(await head(), /^擂主机器队等人来打擂$/); // three walked away: nobody has been beaten yet
  await h.play(await h.post("start", setup({ passes: false })), right); await h.play(await h.post("start", setup({ passes: false })), wrong);
  assert.match(await head(), /^擂主机器队按轮胜率50%$/); assert.match($("#topBoard .line.boss").textContent, /1 胜 0 平 1 负按轮胜率50%$/);
  await press($("#topBoard .line.boss")); assert.match($("#topBoard .line-more .fine").textContent, /^胜负和胜率只算打完的轮次，另有 3 轮对手没有打完。/);
});

test("two people with the same nickname: each line opens by itself, and the number of the default name tells them apart", async () => {
  const h = harness(many(60)); h.named = true; for (const who of ["a", "b", "c"]) { place(h, who, 0.5); h.db.prepare("INSERT INTO identities (id, nickname, excluded_from_board) VALUES (?, ?, 0)").run(who, who === "c" ? "别人" : "小明"); }
  const { $$, press } = await visitOf(h), lines = () => $$("#topBoard button.line").filter((x) => !x.classList.contains("boss")), tags = lines().map((x) => x.querySelector(".twin")?.textContent || "");
  assert.deepEqual(tags.toSorted(), ["", ...["a", "b"].map((who) => nameFor(null, who).slice(-4))].toSorted());
  await press(lines()[0]); assert.deepEqual(lines().map((x) => x.getAttribute("aria-expanded")), ["true", "false", "false"]);
  assert.doesNotMatch(JSON.stringify((await h.get("board")).top), /identity|"id"/);
});

// ----- the site owner's page -------------------------------------------------------------

test("the owner's page: who is playing and how it goes, but no answer to a question that is still open", async () => {
  const h = harness([...many(90), ...many(40, filled)]), all = (x) => JSON.stringify(x);
  h.who = "u1"; const one = await h.post("start", setup({ size: 20 }));
  await h.post("answer", { roundId: one.roundId, seq: 0, answer: "2m" }); await h.post("answer", { roundId: one.roundId, seq: 1, answer: "1m" }); await h.post("pass", { roundId: one.roundId, seq: 2 });
  h.who = "u2"; const two = await h.post("start", setup({ mode: "multi", sits: ["riichi"] })); await h.play(two, () => ["2p"]);
  h.who = "u3"; await h.post("resign", { roundId: (await h.post("start", setup())).roundId });
  const live = (await h.admin("GET", "live")).data, row = live.rounds[0];
  assert.deepEqual([live.rounds.length, row.name, row.playing, row.answered, row.marks.map((x) => (x.passed ? "p" : x.points)), row.mine, row.asked.mode], [1, nameFor(null, "u1"), true, 2, [1, 0, "p"], 1, "four"]);
  assert.deepEqual([live.today.players, live.today.lost + live.today.won + live.today.drawn, live.today.answers, live.idleHours], [2, 2, 12, 24]);
  const said = live.answers.filter((x) => x.round === one.roundId);
  assert.deepEqual(said.map((x) => [x.seq, x.passed, x.right, x.machine === null]), [[2, true, null, true], [1, false, "2m", false], [0, false, "2m", false]]); // what is closed to the player is closed here
  assert.deepEqual(live.answers.filter((x) => x.given).map((x) => [x.late, x.right]), [[false, null]]);
  const look = (await h.admin("GET", `rounds/${one.roundId}`)).data, order = JSON.parse(h.db.prepare("SELECT order_json AS o FROM arena_rounds WHERE id = ?").get(one.roundId).o);
  assert.deepEqual([look.over.closed.map((x) => Boolean(x.truth)), look.over.opened, look.over.question.mode, look.questions.map((x) => x.id)], [[true, true, false], null, "four", order.slice(0, 3)]);
  for (const id of order.slice(3)) assert.ok(!all(look).includes(`"${id}"`)); // nothing about what comes next, not even which question is on the table
  assert.deepEqual([(await h.admin("GET", "rounds/nothing")).status, (await h.admin("GET", "players/99/profile")).status], [404, 404]);
});

test("the owner's lists: rounds by how they ended, by name and by number, players by what he asks for, one player in full", async () => {
  const h = harness([...many(80), ...many(80, filled)]), rounds = async (query) => (await h.admin("GET", `rounds?${query}`)).data.rounds;
  h.who = "u1"; const lost = await h.post("start", setup()); await h.play(lost, wrong); h.who = "u2"; const won = await h.post("start", setup({ passes: false })); await h.play(won, right); const gave = await h.post("start", setup()); await h.post("resign", { roundId: gave.roundId });
  h.who = "u3"; const gone = await h.post("start", setup()); h.clock += DAY + 5000; h.sweep(); h.who = "u4"; const now = await h.post("start", setup());
  const ids = (list) => list.map((x) => x.id).sort();
  assert.deepEqual([ids(await rounds("show=active")), ids(await rounds("show=resigned")), ids(await rounds("show=late")), ids(await rounds("show=win"))], [[now.roundId], [gave.roundId], [gone.roundId], [won.roundId]]);
  assert.deepEqual([(await rounds("show=all")).length, (await rounds("show=late"))[0].late], [5, true]);
  assert.deepEqual([ids(await rounds("q=1")), ids(await rounds(`q=${encodeURIComponent(nameFor(null, "u3"))}`)), ids(await rounds(`q=${gave.roundId}`)), await rounds("q=nobody")], [[lost.roundId], [gone.roundId], [gave.roundId], []]);
  const names = async (query) => (await h.admin("GET", `players?${query}`)).data.players.map((x) => x.number);
  assert.deepEqual([(await names("sort=points"))[0], (await names("sort=points&dir=up"))[0] !== 2, await names("show=live")], [2, true, [4]]);
  const { player, curve, start, proof, byMode, pace } = (await h.admin("GET", "players/2/profile")).data;
  assert.deepEqual([start, curve.length, curve.at(-1)[1], proof.n, byMode.find((x) => x.mode === "four").answered], [1500, 11, player.points, 10, 10]); // the curve ends where the player stands; what giving up cost is on it, but it is no answer
  assert.ok(pace.least <= pace.middle && pace.middle <= pace.slow && pace.slow <= pace.most);
  assert.deepEqual((await h.admin("GET", "kinds")).data.kinds.filter((x) => x.n).map((x) => x.mode), ["four"]);
  h.who = "u4"; await h.post("answer", { roundId: now.roundId, seq: 0, answer: "2m" });
  const { byDay, hours } = (await h.admin("GET", "trend")).data;
  assert.deepEqual([byDay.length, byDay.map((x) => x.answers).slice(-2), hours.reduce((sum, x) => sum + x[1], 0)], [14, [20, 1], 1]); // yesterday and today; by the hour only the last 24
});

test("the owner opens a round on the arena's own table: he sees it as the player did, called by name, and cannot answer", async () => {
  const h = harness(Array.from({ length: 60 }, (_, n) => drawable("four", "open", n)));
  h.who = "u1"; const begun = await h.post("start", setup({ rooms: ["j", "t"] })); await h.post("answer", { roundId: begun.roundId, seq: 0, answer: "3m" });
  const page = openPage(read("../public/arena.html"), { location: { search: `?id=${begun.roundId}`, href: "" }, URLSearchParams, fetch: async (url) => { const res = await h.admin("GET", url.slice("/api/admin/arena/".length)); return { ok: res.status === 200, status: res.status, json: async () => res.data }; } }), { $, $$ } = page, settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((r) => setImmediate(r)); };
  $("h1").setAttribute("id", "lookTitle"); vm.createContext(page.window); // the server names the heading when it serves the page
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "admin/look.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
  await settle();
  assert.ok($("#play").classList.contains("is-active")); assert.match($("#ask").textContent, /选手还没有答这一题/); assert.equal($("#ask .go"), null); assert.equal($("#lookTitle").textContent, "正在打");
  assert.match($("#duel").textContent, new RegExp(nameFor(null, "u1"))); assert.doesNotMatch($("#play").textContent, /您/);
  const n = h.db.prepare("SELECT COUNT(*) AS n FROM arena_answers").get().n; for (const el of $$("#ask .opt")) el.click(); await settle(); assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM arena_answers").get().n, n);
  await h.post("answer", { roundId: begun.roundId, seq: 1, answer: "2p" }); for (const run of page.ticks) run(); await settle(); // he answers one more: the page follows
  assert.equal($$("#duel .you .pip.hit").length, 1); assert.match($("#duel .leave").textContent, /回后台/);
  await h.post("resign", { roundId: begun.roundId }); for (const run of page.ticks) run(); await settle();
  assert.ok($("#result").classList.contains("is-active")); assert.match($(".final-head h2").textContent, /这一轮认输了/); assert.doesNotMatch($("#result").textContent, /您/); assert.match($(".cta-row").textContent, /回后台/);
});

test("a bank without usable difficulties does not start", () => {
  for (const k of [{}, { low: 0.3, high: 0.5, p: undefined }, { low: 0.5, high: 0.5 }, { low: 0, high: 0.4 }, { low: 0.3 }, { low: "x", high: 0.6 }]) assert.throws(() => harness([...many(20), { ...four(99), k: { sure: 0.4, p: [0.05, 0.45, 0.45, 0.05], table: "4m", ...k } }]), /without a usable difficulty/);
});

test("the owner's script: what is left, where people beat the machine team, and decisions about accounts", async () => {
  const h = harness(many(60)), root = fs.mkdtempSync(path.join(os.tmpdir(), "arena-review-")), file = path.join(root, "app.sqlite"), out = path.join(root, "beaten.json");
  const { over } = await h.play(await h.post("start", setup({ passes: false })), right);
  place(h, "two", 0.7, { sameAs: "u1" });
  h.db.exec(`VACUUM INTO '${file.replace(/\\/g, "/")}'`);
  const run = (...args) => execFileSync(process.execPath, ["--no-warnings", fileURLToPath(new URL("../scripts/arena-review.mjs", import.meta.url)), ...args], { env: { ...process.env, DB_PATH: file }, encoding: "utf8" });
  assert.match(run(), /automatic|seconds a question/);
  assert.match(run("stock"), /four\|open\|j.*60.*50/);
  run("beaten", out);
  const list = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(list.length, over.closed.filter((x) => x.points > x.machinePoints).length);
  assert.ok(list.every((x) => x.answer === "2m" && x.truth.right === "2m" && x.truth.machine === "3m" && x.question.hand.length === 1));
  for (const [args, column, value] of [[["split", "2"], "person", 2], [["hide", "2"], "review", "hide"], [["clear", "2"], "review", "clear"], [["auto", "2"], "review", null]]) { run(...args); const db = new DatabaseSync(file); assert.equal(db.prepare(`SELECT ${column} AS x FROM arena_players WHERE number = 2`).get().x, value); assert.equal(db.prepare("SELECT action FROM audit_logs ORDER BY rowid DESC LIMIT 1").get().action, `arena_${args[0]}`); db.close(); }
  assert.throws(() => run("clear", "0"));
});

// ----- the page itself ------------------------------------------------------------------------
const YAKU = ["tanyao", "honitsu", "chinitsu", "toitoi", "sanshoku", "ittsu", "chanta", "junchan", "sanankou", "doukou", "honroutou", "shousangen", "haku", "hatsu", "chun", "round", "seat", "none"];
// Every amount a discard can cost, copied from the table of points: one to four han with every fu there is, then mangan and up to a double yakuman, a dealer's hand and anybody else's.
const AMOUNTS = "1000 1300 1500 1600 2000 2300 2400 2600 2900 3200 3400 3600 3900 4400 4500 4800 5200 5300 5800 6400 6800 7100 7700 8000 8700 9600 10600 11600 12000 16000 18000 24000 32000 36000 48000 64000 96000".split(" ");
// Some answer that can be given, whatever is asked.
const anything = (q) => (q.options ? q.options[0] : q.mode === "multi" ? ["2p"] : q.mode === "valuefill" ? "2000" : "2p");
// Puts an amount together the way a player does: one digit for each of the three places.
const enter = async ({ $$ }, press, amount) => { for (const [place, digit] of [...amount.padStart(5, "0").slice(0, 3)].entries()) await press($$("#ask .dk").find((x) => x.getAttribute("data-key") === `${place}${digit}`)); };
// Chooses what is read and how it is answered the way a player does, by clicking. Without `forms` everything stays ticked.
const chooseRound = async ({ $$ }, press, theme, forms) => {
  await press($$(".play-card").find((x) => x.querySelector("b").textContent === theme));
  const name = (x) => x.querySelector("b").textContent, box = (word) => $$("#formRow .tick").find((x) => name(x) === word), on = (x) => x.classList.contains("is-on");
  for (const word of forms || []) if (!on(box(word))) await press(box(word));
  for (const word of forms ? $$("#formRow .tick").map(name) : []) if (!forms.includes(word) && on(box(word))) await press(box(word));
};
// Questions a page can really draw. Seat 3 has called once, seat 1 has declared riichi (or nobody has).
const drawable = (mode, sit, n) => {
  const riichi = sit === "riichi", target = mode === "who" ? [3, 1] : [riichi ? 1 : 3], seat = target[0];
  const ev = [["t", 0, "9s"], ["d", 0, "9s", 1], ["t", 1], ["d", 1, "1z", 0], ["t", 2], ["d", 2, "2s", 0], ["c", 3, "2s", ["3s", "4s"], 2], ["d", 3, "9m", 0], ["t", 0, "2z"], ["d", 0, "5z", 0], ["t", 1], ...(riichi ? [["r", 1], ["d", 1, "8s", 0], ["a", 1]] : [["d", 1, "8s", 0]]), ["t", 2], ["d", 2, "3z", 1], ["t", 3], ["d", 3, "4z", 0], ["t", 0, "9p"]];
  const q = { id: `${mode}${sit}${n}`, wind: 1, kyoku: 2, honba: n, sticks: 0, oya: 0, scores: [25000, 24000, 26000, 25000], dora: "4p", me: 0, hand: ["1m", "2m", "3m", "4m", "0m", "6m", "7p", "8p", "9p", "1s", "1s", "5z", "6z"], ev, mode, sit, room: n % 2 ? "j" : "t", target };
  const shape = ["1m", "1m", "1m", "3p", "4p", "6p", "7p", "8p", "5s", "5s"].concat(riichi ? ["7s", "8s", "9s"] : []), a = { hands: { [seat]: shape }, waits: { [seat]: ["2p", "5p", "8p"] }, ron: { [seat]: ["2p", "5p"] }, far: { [seat]: 0 } };
  if (mode === "who") { a.hands[1] = ["1m", "9m", "1p", "9p", "1s", "3s", "5s", "7s", "9s", "1z", "2z", "3z", "4z"]; a.waits[1] = []; a.ron[1] = []; a.far[1] = 3; }
  if (mode === "four") Object.assign(q, { options: ["2p", "7s", "3m", "6z"] }), Object.assign(a, { right: "2p", machine: n % 3 ? "2p" : "7s" });
  if (mode === "single" || mode === "multi") Object.assign(a, { right: ["2p", "5p"], machine: mode === "single" ? (n % 3 ? "5p" : "7s") : ["2p", "5p", "8p"] });
  if (mode === "who") Object.assign(q, { options: ["3", "1"] }), Object.assign(a, { right: "3", machine: n % 3 ? "3" : "1" });
  if (mode === "ready") Object.assign(q, { options: ["0", "1", "2", "3"] }), Object.assign(a, { right: "0", machine: n % 3 ? "0" : "1" });
  // the kinds without scoring
  if (mode === "wall") { q.target = []; Object.assign(a.hands, { 1: a.hands[1] || ["1m", "9m", "1p", "9p", "1s", "3s", "5s", "7s", "9s", "1z", "2z", "3z", "4z"], 2: ["1m", "1p", "2p", "2p", "3p", "9p", "9p", "1s", "6s", "7s", "1z", "1z", "7z"], 3: a.hands[3] || shape.slice(0, 10) }); for (const who of [1, 2, 3]) { a.waits[who] ||= []; a.ron[who] ||= []; a.far[who] ??= 3; } }
  const text = { yaku: YAKU, flush: ["no", "yes"], held: ["1m", "2m", "9s", "3z"], wall: ["3m", "2p", "4s", "6s"], value: ["1000", "2000", "3900", "7700"] }[mode], truth = { yaku: "sanshoku", flush: "no", held: "1m", wall: "3m", value: "2000" }[mode], price = mode === "value";
  if (text) Object.assign(q, { options: text }, price ? { tile: n % 2 ? "2p" : "7p" } : {}), Object.assign(a, { right: mode === "yaku" ? ["tanyao", "sanshoku"] : truth, machine: n % 3 ? truth : text.find((x) => x !== truth && x !== "tanyao") }, mode === "yaku" || price ? { win: [["2p", ["三色同顺", "宝牌 1"], 2, 30, 2000]] } : {});
  if (mode === "valuefill") Object.assign(q, { tile: n % 2 ? "2p" : "7p" }), Object.assign(a, { right: "2000", machine: n % 3 ? "2000" : "3900", win: [["2p", ["三色同顺", "宝牌 1"], 2, 30, 2000]] });
  if (mode === "heldfill") Object.assign(a, { right: ["1m", "3p", "4p", "6p", "7p", "8p", "5s"], machine: n % 3 ? "3p" : "9m" });
  const p = text ? text.map(() => 1 / text.length) : mode === "heldfill" ? core.TILES.map(() => 0.2) : mode === "valuefill" ? AMOUNTS.map((x) => ({ 2000: 0.5, 3900: 0.3, 1000: 0.2 })[x] || 0) : { four: [0.5, 0.5, 0, 0], single: mode === "single" ? core.TILES.map((tile) => ({ "2p": 0.4, "5p": 0.5, "7s": 0.5, "9m": 0, "8s": 0, "1z": 0, "4z": 0 })[tile] ?? 0.03) : null, multi: [[["2p", "5p", "8p"], 0.5], [["7s"], 0.2]], who: [0.5, 0.5], ready: [0.5, 0.25, 0.15, 0.1] }[mode];
  return { q, a, k: { sure: 0.3 + n / 1000, p, ...(core.FILL.includes(mode) ? { safe: ["9m", "8s", "1z", "4z"] } : {}), low: 0.28, high: 0.5, guess: 0.2, table: "4m" } };
};
const SITS = { four: ["riichi", "open"], single: ["riichi", "open"], multi: ["riichi", "open"], who: ["open"], ready: ["open"] }, NEWER = { yaku: ["open"], flush: ["open"], held: ["riichi", "open"], heldfill: ["open"], wall: ["riichi", "open"], value: ["open"], valuefill: ["open"] };
const allKinds = (kinds = { ...SITS, ...NEWER }) => Object.entries(kinds).flatMap(([mode, sits]) => sits.flatMap((sit) => Array.from({ length: 40 }, (_, n) => drawable(mode, sit, n))));
const read = (name) => fs.readFileSync(new URL(name, import.meta.url), "utf8");

// Walks through everything a player can do, the way a player does it: by clicking.
async function walk(page, settle, newer = 0) {
  const { $, $$, clip } = page, shown = (id) => $(`#${id}`).classList.contains("is-active"), press = async (el) => { assert.ok(el, "nothing to click"); el.click(); await settle(); }, cta = (words) => $$(".final .cta-row button").find((x) => x.textContent.includes(words));
  const pick = async (n) => { if ($("#ask .pads")) { await enter(page, press, AMOUNTS[(n * 7 + 1) % AMOUNTS.length]); await press($("#ask .go")); return; } const open = $$("#ask .opt").concat($$("#ask .pk")).filter((x) => !x.disabled); await press(open[(n * 7 + 1) % open.length]); if ($(".pk") && !$(".pk.is-on")) await press(open[0]); await press($("#ask .go")); };
  // after every answer all options stand in a row, best first, with his own marked
  const ranked = (mine) => {
    const [, theme, form] = $$("#ask .marks .mark").map((x) => x.textContent), long = /单项填空|一点读/.test(form), face = (x) => x.querySelector("img")?.getAttribute("alt") || x.querySelector(".face").textContent;
    assert.doesNotMatch($("#ask").textContent, /先不计积分|undefined|NaN/); // every kind has its scoring
    const rows = $$("#ask .ranks .rank"), few = long ? 0 : $$("#ask .opt").length, said = rows.map((x) => x.querySelector("b").textContent), size = (x) => (x === "不到 1%" ? 0.5 : Number(x.replace("%", "")));
    assert.ok(few ? rows.length === few : rows.length >= (theme === "读打点" ? 3 : 10), `${theme} ${form} ${few} ${rows.length}`);
    assert.ok(said.every((x, i) => /^(不到 1%|[0-9]+%)$/.test(x) && (!i || size(x) <= size(said[i - 1]))), said.join());
    if (few) { const small = said.filter((x) => x === "不到 1%").length, sum = said.reduce((n, x) => n + (x === "不到 1%" ? 0 : size(x)), 0); assert.ok(small ? sum <= 100 && sum >= 100 - small : sum === 100, said.join()); } // exactly one is right: they add up
    const place = rows.map((x) => x.querySelector("small")?.textContent), shown_ = Object.fromEntries(rows.map((x, i) => [face(x), said[i]])); place.forEach((x, i) => { if (i && x && said[i] === said[i - 1]) assert.equal(x, place[i - 1]); }); // what looks the same has the same place
    if (!few && mine && !/张/.test($("#ask .odds .face").textContent)) for (const x of $$("#ask .odds .odd")) assert.equal(x.querySelector("b").textContent, shown_[face(x)]); // one number for one tile, above and below
    if (!few && mine && /张/.test($("#ask .odds .face").textContent)) assert.ok($$("#ask .odds .odd b").every((x) => /^(\d+\.\d 分|不到 0\.1 分|0 分)$/.test(x.textContent)), $("#ask .odds").textContent); // several tiles: points, not a chance
    assert.equal(rows.some((x) => x.classList.contains("mine")), mine);
    assert.ok(rows.some((x) => x.classList.contains("hit")));
    // and what the number means: a deal-in rate only against a riichi and with every tile to choose from
    const read = $("#ask .ranks .read").textContent, riichi = !/听牌了。/.test($("#ask h2").textContent); // somebody who has declared riichi needs no "he is tenpai"
    assert.match(read, theme !== "读铳牌" && theme !== "读听牌" ? /^这个数怎么读？/ : few === 4 && theme === "读听牌" ? /^这个数怎么读？这种题里真听牌的占 \d+%。牌桌上，和他一样副露 1 次、打过 [\d、到 ]+ 张、(最后一次手切以后又摸切了 \d 张(以上)?的|最近一张就是手切的)，平均 \d+% 真的听牌(，和这种题差不多|。这说的是平均，不是他这一手(：放回牌桌，“听牌”这一行要往上调一些)?)。三向听以上在这种题里占 \d+%，牌桌上不分副露几次，平均只有 1\.4%/ : few ? (few === 4 ? /^不能当铳率看，怎么读？不能当铳率看。.*牌桌上没有这个前提：可能几张都是铳牌，也可能一张都不是。放回牌桌，这种题平均只有这个数的四五成，具体到一张，有高有低/ : /^这个数怎么读？/) : riichi ? /^可以当铳率看吗？可以.*被他荣和的机会/ : /^这是他听牌时的铳率.*牌桌上的铳率比这里低。和他一样副露 1 次、打过 [\d、到 ]+ 张、(最后一次手切以后又摸切了 \d 张(以上)?的|最近一张就是手切的)，平均 \d+% 真的听牌；眼前这一家像不像听牌/);
    assert.doesNotMatch(read, /undefined|NaN/);
  };
  let earned = 0;
  assert.ok(shown("lobby"));
  assert.match($("#topBoard").textContent, /还没有人上榜/); // the board is on the front page
  assert.match($("#nickname").textContent, /^(逍遥雀士[0-9a-f]{4}|本机试玩)$/); // the name of the whole site
  assert.match($("#tallyAll").textContent, /^擂主机器队等人来打擂您.+还没上榜人人从 1500 分起步，答一题就上榜。.*积分只给人排名，机器队不参加。/); // no number for somebody who has not played
  const begin = async (button) => { await press(button); assert.equal($("#ready").hidden, false); assert.match($("#readyList").textContent, /玩法.*题.*题型.*对手.*牌桌.*pass.*算分(每题都算分|约 \d+ 题算积分，其余是新玩法，先只算胜负|新题只剩 \d+ 道|只剩 \d+ 道新题算分)/); assert.ok(!shown("play")); await press($("#readyYes")); assert.equal($("#ready").hidden, true); assert.ok(shown("play")); };
  await press($("#startBtn")); // asked first, and free to say no
  await press($("#readyNo"));
  assert.ok($("#ready").hidden && shown("lobby"));
  assert.deepEqual($$(".play-card b").map((x) => x.textContent), ["综合", "读铳牌", "读听牌", "读手役", "读手牌", "读山存量", "读打点"].slice(0, 3 + newer).concat(newer ? ["读鸣牌", "读攻防"] : [])); // what is read, and the two that are still being planned
  assert.deepEqual($$(".play-name em").map((x) => x.textContent), newer ? ["筹划中", "筹划中"] : []); // nothing else is marked
  assert.deepEqual($$("#formRow .tick b").map((x) => x.textContent), ["四选一", "单项填空", "一点读", "判断题"]); // how it is answered, apart from it
  // everything is ticked to begin with, whatever is chosen and in whatever order: nothing is taken out by going through a reading that has only open hands
  const ticked = () => ["#formRow", "#sitRow", "#roomRow"].map((row) => $$(`${row} .tick`).filter((x) => !x.classList.contains("is-on")).length);
  for (const x of ["读听牌", "读铳牌", "综合"]) { await press($$(".play-card").find((y) => y.querySelector("b").textContent === x)); assert.deepEqual(ticked(), [0, 0, 0], x); assert.equal($("#sitSet").hidden, x === "读听牌"); }
  // what somebody takes out himself stays out of this reading and of no other; the last one of a row cannot be taken out
  await press($$(".play-card")[1]); await press($$("#sitRow .tick")[0]); assert.match($("#outlook").textContent, /· 副露 · 读铳牌/);
  await press($$("#sitRow .tick")[1]); assert.match($("#lobbyMessage").textContent, /对手至少留一样/); assert.match($("#outlook").textContent, /· 副露 · 读铳牌/);
  await press($$(".play-card")[0]); assert.deepEqual(ticked(), [0, 0, 0]); await press($$(".play-card")[1]); assert.deepEqual(ticked(), [0, 1, 0]); await press($$("#sitRow .tick")[0]); await press($$(".play-card")[0]);
  assert.ok($$("#roomRow .tick").length > 1 && $$("#roomRow .tick").every((x) => x.classList.contains("is-on"))); // every table is in unless somebody takes one out
  assert.match($$("#sizeRow button").find((x) => x.classList.contains("is-on")).textContent, /20 题/);
  const ROUNDS = [["综合"], ["读铳牌", ["四选一"]], ["读铳牌", ["单项填空"]], ["读铳牌", ["一点读"]], ["读听牌", ["判断题"]], ["读听牌", ["四选一"]]].concat(newer ? [["读手役", ["单项填空"]], ["读手役", ["判断题"]], ["读手牌", ["四选一"]], ["读手牌", ["单项填空"]], ["读山存量", ["四选一"]], ["读打点", ["四选一"]], ["读打点", ["单项填空"]]] : []);
  for (let m = 0; m < ROUNDS.length; m += 1) {
    await chooseRound(page, press, ...ROUNDS[m]);
    await press($$("#sizeRow button")[0]);
    await begin($("#startBtn"));
    assert.match($(".pass-btn").textContent, /剩 1 次/);
    await press($(".pass-btn"));
    assert.match($(".pass-btn").textContent, /剩 0 次/);
    assert.match($("#askMessage").textContent, /已 pass（[−±]\d+ 分）/);
    for (let n = 0; n < 40 && !shown("result"); n += 1) { if ($("#ask .verdict") || $("#ask .held")) { if ($("#ask .verdict")) ranked(true); else assert.equal($("#ask .ranks"), null); await press($("#ask .go")); } else await pick(n); }
    assert.ok(shown("result"), "the last button leads to the result");
    assert.match($(".final-head h2").textContent, /^这一轮/);
    assert.match($(".seal-check").textContent, /核对一致/);
    assert.match($(".final .ledger p").textContent, m < 9 ? /分不出|不分上下/ : /分不出|不分上下|机器队读得更准/); // blind clicking is found out in the end
    assert.match($(".final").textContent, m ? /不看中没中，选得怎么样.*真得了.*照机会该得.*多得少得.*您\d.*一轮里多半是手气.*这个玩法您一共答了 \d+ 题/ : /不看中没中，选得怎么样.*真得了.*照机会该得.*多得少得.*您\d.*一轮里多半是手气/);
    assert.match($("#result .gain").textContent, m ? /总榜这一轮 .+ 分　现在 \d+ 分（上下 \d+），人类队第 1 名（共 1 人）单项榜 · 读.{2,3} · .{3,4}：\d+ 分，再答 \d+ 题.*就排名次$/ : /总榜这一轮 .+ 分　现在 \d+ 分（上下 \d+），再答 10 题就排名次$/); // a place takes twenty, on every board assert.doesNotMatch($("#result").textContent, /离机器队|比机器队高|让机器队也从/);
    earned += $$(".review button").length;
    assert.equal($$(".review button").length, 11);
    for (const x of [0, 5]) { await press($$(".review button")[x]); assert.ok(shown("play")); ranked(x > 0); await press($(".leave")); assert.ok(shown("result")); }
    await press($("#copy"));
    assert.match(clip.at(-1), /总账 \d+ 题：(还分不出谁更准|机器队更准)/);
    await press(cta("大厅"));
    assert.ok(shown("lobby"));
    assert.match($("#topBoard .line.you").textContent, m ? /^1.+您\d+\d+ 题对\d+%机器队\d+%判断\d+%\d+ 胜 \d+ 平 \d+ 负$/ : /^—.+您题少\d+10 题对\d+%机器队\d+%判断\d+%\d+ 胜 \d+ 平 \d+ 负$/); // what the points rest on, next to them
    assert.match($("#topBoard .line.boss").textContent, /^擂主机器队\d+ 题\d+ 胜 \d+ 平 \d+ 负按轮胜率\d+%$/); // no place and no points
    if (m) assert.doesNotMatch($("#topBoard .line.top1").textContent, /擂主/); else assert.deepEqual([$("#topBoard .line.top1"), $$("#topBoard .line.faint").length], [null, 1]); // one champion; nobody is the first with ten answers
    if (!m) { await press($("#topBoard .line.you")); assert.match($("#topBoard .line-more").textContent, /玩法答了正确率机器队同题判断.*读(铳牌|听牌|手役|手牌|山存量|打点) · (四选一|单项填空|一点读|谁听牌|差几步|真假染手)\d+ 题\d+%\d+%\d+%.*真中没中占 \d+%.*总账比了 \d+ 题/); await press($("#topBoard .line.you")); assert.equal($("#topBoard .line-more"), null); }
    assert.match($("#tallyAll").textContent, m ? /榜首您.*人类队第 1 名。.*积分只给人排名，机器队不参加。/ : /榜首答满 20 题才排名次还空着您.*再答 10 题就排名次。.*积分只给人排名，机器队不参加。/);
  }
  assert.doesNotMatch($("body").textContent, /\d,\d{3}/); // no thousands separators in Chinese
  for (const tick of page.ticks) tick(); // the front page looks after itself
  await settle();
  assert.ok($("#topBoard .line.top1"));
  // one board for everything and one for every kind; the same number stands on the player's own page
  // two rows: what is read, then how it is answered. Every kind has a board of its own
  const boards = (row = 0) => ($$("#topBoard .board-tabs")[row]?.querySelectorAll("button") || []), tab = async (name, row = 0) => press([...boards(row)].find((x) => x.textContent === name)), alone = {};
  assert.deepEqual([...boards()].map((x) => x.textContent), ["总榜", "读铳牌", "读听牌", "读手役", "读手牌", "读山存量", "读打点"].slice(0, 3 + newer)); assert.equal(boards(1).length, 0);
  for (const [theme, forms] of [["读铳牌", ["四选一", "单项填空", "一点读"]], ["读听牌", ["谁听牌", "差几步"]]].concat(newer ? [["读手役", ["单项填空", "真假染手"]], ["读手牌", ["四选一", "单项填空"]], ["读山存量", ["四选一"]], ["读打点", ["四选一", "单项填空"]]] : [])) {
    await tab(theme); assert.deepEqual([...boards(1)].map((x) => x.textContent), forms.length > 1 ? forms : []);
    for (const form of forms) {
      if (forms.length > 1) await tab(form, 1);
      const row = $("#topBoard .line.you"), name = `${theme} · ${form}`;
      assert.ok($("#topBoard h3").textContent.startsWith(`单项榜 · ${name}`) && $$("#topBoard .line.boss").length === 1 && row, name); assert.match($("#topBoard .line.boss").textContent, form === "一点读" ? /^擂主机器队\d+ 题它得分\d+%大家得分\d+%(按题胜率\d+%|还没分出高下)$/ : /^擂主机器队\d+ 题它对\d+%大家对\d+%(按题胜率\d+%|还没分出高下)$/);
      alone[name] = row.querySelector("strong").textContent;
      const [, r, o] = /立直(\d+) 题副露(\d+) 题/.exec(row.querySelector(".facts").textContent) || [0, 0, /(\d+) 题/.exec(row.querySelector(".facts").textContent)[1]], n = Number(r) + Number(o), thin = r ? Math.min(r, o) : 99; assert.equal(row.querySelectorAll("em.few").length, n < 20 || thin < 8 ? 1 : 0, `${name} ${r} ${o}`);
    }
  }
  await tab("总榜");
  assert.ok($("#topBoard .line.boss") && $("#topBoard h3").textContent.startsWith("排行榜"));
  await press($("#tabs [data-to=rules]"));
  assert.ok(shown("rules") && $$("#rulesLists li").length > 8);
  assert.match($("#rulesLists").textContent, /单项榜：每种题各有一张.*和两样各打一半的人一样算.*四回里有三回排得对先后.*水平很接近的人，20 题分不出高下/); // what the boards can tell, and what they cannot
  assert.match($("#rules").textContent, /答完看到的百分比，就是铳率吗？.*这些百分比准不准？/); assert.doesNotMatch($("#rules").textContent, /先不计积分|先不算在里面|undefined|NaN/);
  if (newer) assert.match($("#rulesLists").textContent, /算积分：六种玩法都算.*综合：每 20 题里，读铳牌 10 题，读手役 3，读听牌、读手牌、读打点各 2，读山存量 1/);
  await press($("#tabs [data-to=record]"));
  assert.ok(shown("record"));
  const names = $$(".modes b").map((x) => x.textContent), sums = $$(".modes strong").map((x) => x.textContent);
  assert.deepEqual(Object.keys(alone).map((name) => sums[names.findIndex((x) => x.startsWith(name))]), Object.values(alone));
  const every = newer ? 12 : 5; // the first pass has the five older kinds only
  assert.equal(($(".modes").textContent.match(/单项第 1 名|再答 [^，]+(，其中[^，]+)?排单项名次/g) || []).length, every);
  assert.equal($$(".rounds button").length, ROUNDS.length);
  assert.equal($$(".modes > div").length || $$(".modes b").length, every);
  await press($$(".rounds button")[3]);
  assert.ok(shown("result"));
  await press(cta("回到战绩"));
  await press($("#tabs [data-to=lobby]"));
  assert.equal(earned, 11 * ROUNDS.length);
  await chooseRound(page, press, "读铳牌", ["四选一"]); await press($$("#sizeRow button")[0]);
  await begin($("#startBtn")); // leave a round, come back, give up
  await pick(1);
  await press($(".leave"));
  assert.ok(shown("lobby") && $("#setupPanel").hidden && !$("#unfinished").hidden);
  await press($$("#unfinished button")[0]);
  assert.ok(shown("play"));
  await press($(".leave"));
  await press($$("#unfinished button")[1]);
  await press($$("#unfinished button")[1]);
  assert.ok(shown("result"));
  assert.match($(".final-head h2").textContent, /认输/);
  await press($("#copy"));
  assert.match(clip.at(-1), /答了 1 \/ \d+ 题，认输/);
  await begin(cta("再来一轮"));
  // looking at another question while an answer is on its way: it lands on its own question
  await pick(2); await press($("#ask .go")); // the first one answered, on to the second
  const open = $$("#ask .opt").concat($$("#ask .pk")).filter((x) => !x.disabled); await press(open[1]);
  $("#ask .go").click(); $("#duel .cell").click(); await settle();
  assert.equal($$("#duel .you .pip").filter((x) => /hit|miss|part/.test(x.getAttribute("class"))).length, 2);
  assert.match($("#duel .round").textContent, /答了 2 \/ /);
  assert.equal($("#oops").hidden, true);
}

test("the page against the real service: every kind of round from the lobby to the result, the record, an old round, giving up", async () => {
  const h = harness(allKinds());
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  let pending = 0;
  const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } };
  vm.createContext(page.window);
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
  await settle();
  await walk(page, settle, 4);
});

// ----- kinds of question without scoring -----------------------------------------------------
const truthOf = (h) => { const book = new Map(allKinds(NEWER).map(({ q: { id, ...q }, a }) => [JSON.stringify(q), a])); return (q) => book.get(JSON.stringify(q)); };
test("kinds without scoring decide a round like any other, but move no points and no account, and say nothing about the choice; the answers are kept", unscored(async () => {
  for (const [mode, sits] of Object.entries(NEWER)) {
    const h = harness(allKinds({ [mode]: sits })), first = await h.post("start", { mode, sits, rooms: ["j", "t"], size: 10, passes: true, all: true }), roundId = first.roundId;
    let now = first, seq = 0;
    for (;;) {
      assert.ok(!PRIVATE.test(JSON.stringify(now.question)) && now.counts === true, mode);
      const passed = seq === 1;
      now = await h.post(passed ? "pass" : "answer", { roundId, seq, answer: core.openOf(now.question)[seq % core.openOf(now.question).length] });
      const last = now.over && now.over.closed.at(-1), x = last || now;
      assert.deepEqual([x.gain, x.odds, x.chances, x.grade, x.expected, x.dead], [0, null, null, null, null, []], mode);
      assert.deepEqual([now.ladder.gain, now.ladder.split, now.ladder.points, now.ladder.rank, now.ladder.machinePoints, now.ladder.machineGain, now.ladder.ledger.n, now.ladder.ledger.passed], [0, null, 1500, null, 1500, 0, 0, 0], mode);
      if (now.over) break;
      assert.equal(now.truth === null, passed);
      seq += 1;
    }
    const { over } = now, { mine, machine } = over.standing;
    assert.deepEqual([over.standing.answered, over.closed.length, over.standing.dropped.length, over.gain, over.fair], [10, 11, 1, 0, null]);
    assert.equal(over.result, mine > machine ? "win" : mine < machine ? "loss" : "draw");
    assert.deepEqual([now.fight.rounds, now.fight.won, now.fight.drawn, now.fight.lost, now.fight.n], [1, Number(mine > machine), Number(mine === machine), Number(mine < machine), 10]);
    const status = await h.get("status"), rows = h.db.prepare("SELECT counted, gain, chance, expected, answer_json, points FROM arena_answers").all();
    assert.deepEqual([status.player.answered, status.player.points, status.player.rank, status.player.why, status.top.length, status.machine.answered], [0, 1500, null, "fresh", 0, 0]);
    assert.deepEqual([status.player.won + status.player.drawn + status.player.lost, status.machine.won + status.machine.drawn + status.machine.lost], [1, 1]); // the round itself is told like any other
    assert.ok(rows.length === 11 && rows.every((x) => x.counted === 1 && x.gain === 0 && x.chance === null && x.expected === null) && rows.filter((x) => x.answer_json !== "null").length === 10);
    assert.deepEqual((await h.get("record")).rounds.map((x) => [x.mode, x.gain]), [[mode, 0]]);
  }
}));

test("when the scoring of a kind is ready, the answers people have already given count from the first one on", unscored(async () => {
  const items = allKinds({ value: ["open"] }), h = harness(items), tell = truthOf(h);
  const { over } = await h.play(await h.post("start", { mode: "value", sits: ["open"], rooms: ["j", "t"], size: 10, passes: false, all: true }), (q) => tell(q).right);
  assert.equal((await h.get("status")).player.points, 1500);
  core.SCORED.push("value"); core.LADDER.SHARE.value = 0.1;
  try {
    h.newBank(items.map((x) => ({ ...x, k: { ...x.k, p: x.q.options.map((o) => (o === x.a.machine ? 0.5 : 0.15)), low: 0.35, high: 0.5 } })));
    const { player, machine } = await h.get("status");
    assert.ok(player.answered === 10 && player.points > 1500 && player.why === "few" && machine.answered === 10 && player.ledger.n === 10);
    assert.ok(h.db.prepare("SELECT chance FROM arena_answers").all().every((x) => x.chance > 0));
    assert.equal((await h.get(`round?id=${over.roundId}`)).over.closed.length, 10);
  } finally { core.SCORED.pop(); delete core.LADDER.SHARE.value; }
  h.newBank(items);
  assert.deepEqual([(await h.get("status")).player.points, (await h.get("status")).player.answered], [1500, 0]);
}));

test("a fill-in of yaku: every one the hand has is right, one is enough, and what cannot be is not pointed out beforehand", () => {
  const q = { mode: "yaku", sit: "open", options: YAKU }, truth = { right: ["tanyao", "sanshoku"] };
  assert.deepEqual(["tanyao", "sanshoku", "ittsu"].map((x) => core.pointsFor(q, truth, x)), [1, 1, 0]);
  assert.deepEqual([core.several(q), core.several({ mode: "yaku", options: ["a", "b", "c", "d"] }), core.several({ mode: "single" }), core.several({ mode: "heldfill" }), core.several({ mode: "valuefill" })], [true, false, true, true, false]);
  assert.equal(core.normalizeAnswer({ mode: "heldfill", sit: "open" }, "7z"), "7z"); assert.throws(() => core.normalizeAnswer({ mode: "heldfill", sit: "open" }, "8z"));
  assert.equal(core.normalizeAnswer(q, "none"), "none"); assert.throws(() => core.normalizeAnswer(q, "riichi")); assert.throws(() => core.normalizeAnswer(q, "")); assert.throws(() => core.normalizeAnswer(q, ["chun"].concat("haku")));
  assert.deepEqual(core.percentsOf(q, YAKU.map((_, i) => (i === 0 ? 0.6 : i === 9 ? 0.4 : 0.0001))).slice(0, 2), [60, null]); // the chances of several do not add up to a hundred, so they are left as they are
});

test("how many steps from tenpai: four answers, for points as before; a question of the old kind, tenpai or not, is still read and counted the same", async () => {
  const old = Array.from({ length: 24 }, (_, n) => { const x = drawable("ready", "open", n + 100); return { ...x, kept: 0, q: { ...x.q, id: `old${n}`, options: ["yes", "no"] }, a: { ...x.a, right: "yes", machine: n % 3 ? "yes" : "no" }, k: { ...x.k, p: [0.5, 0.5] } }; });
  const fresh = Array.from({ length: 24 }, (_, n) => drawable("ready", "open", n)), h = harness(old.map((x) => ({ ...x, kept: 1 })));
  const first = await h.play(await h.post("start", { mode: "ready", sits: ["open"], rooms: ["j", "t"], size: 10, passes: false, all: true }), (q) => { assert.deepEqual(q.options, ["yes", "no"]); return "yes"; });
  const { points } = first.player;
  h.newBank([...old, ...fresh]); // the old ones are not dealt any more
  const now = await h.get("status"); assert.deepEqual([now.player.points, now.player.answered], [points, 10]);
  const second = await h.play(await h.post("start", { mode: "ready", sits: ["open"], rooms: ["j", "t"], size: 10, passes: false, all: true }), (q) => { assert.deepEqual(q.options, ["0", "1", "2", "3"]); return "0"; });
  assert.ok(second.player.points > points && second.over.closed.every((x) => x.counted && x.chances.list.length === 4 && x.odds.best === 0.5));
  assert.deepEqual(second.player.byMode.filter((x) => x.answered).map((x) => [x.mode, x.answered]), [["ready", 20]]); // one kind, old and new together
  assert.equal((await h.get(`round?id=${first.over.roundId}`)).over.closed.length, 10);
  // a question that carries its own measure is weighed by it, one that does not as it always was
  const item = { low: 0.4, high: 0.6 }, mark = (x) => core.markOf("ready|open", x, 0.6, 1).full;
  assert.ok(Math.abs(mark(item) - 0.1 / core.LADDER.FULL.ready) < 1e-9 && Math.abs(mark({ ...item, unit: 0.05 }) - 2) < 1e-9);
});

test("a page from before an update is never dealt what it cannot show, and is asked to reload where nothing else helps; the present one gets all twelve kinds", async () => {
  const h = harness(allKinds()), kinds = async (extra) => { const seen = new Set(); const { over } = await h.play(await h.post("start", { mode: "mix", sits: ["riichi", "open"], rooms: ["j", "t"], size: 20, passes: false, ...extra }), (q) => { seen.add(q.mode); return anything(q); }); return [[...seen].sort(), over.fair.n]; };
  // no word of itself, the first page with the newer kinds (`all`), the last one that called them kinds without scoring (4), the present one
  const first = ["four", "multi", "single", "who"], all = Object.keys({ ...SITS, ...NEWER }).sort();
  assert.deepEqual([(await kinds({ all: undefined, knows: undefined })), (await kinds({ all: true, knows: undefined }))[0], (await kinds({ knows: 4 }))[0], await kinds({ knows: core.KNOWS })], [[first, 20], first, [...first, "ready"].sort(), [all, 20]]);
  const ask = (mode, knows) => h.call("POST", "start", { mode, sits: ["riichi", "open"], rooms: ["j", "t"], size: 10, passes: false, all: true, knows });
  for (const [mode, knows] of [["ready"], ["yaku"], ["value"], ["steps"], ["yaku", 2], ["heldfill", 4], ["wall", 4], ["steps", 2]]) { const res = await ask(mode, knows); assert.deepEqual([res.status, res.data.error], [400, "网页更新过了，请刷新一下，再开擂。"], `${mode} ${knows}`); }
  assert.match((await ask("steps", core.KNOWS)).data.error, /请选择玩法和题数/);
  const listed = await h.call("POST", "start", { mode: "mix", modes: ["yaku", "flush"], sits: ["open"], rooms: ["j", "t"], size: 10, passes: false, all: true, knows: 4 }); assert.deepEqual([listed.status, listed.data.error], [400, "网页更新过了，请刷新一下，再开擂。"]); // a list of kinds none of which it can draw
  for (const [mode, knows] of [["who"], ["four"], ["ready", 4]]) { const res = await ask(mode, knows); assert.equal(res.status, 200, mode); await h.post("resign", { roundId: res.data.roundId }); }
});

test("a round of the kinds somebody has ticked: only those come up, in their usual share, and the round remembers which they were", async () => {
  const h = harness(allKinds()), start = (body) => h.call("POST", "start", { rooms: ["j", "t"], size: 20, passes: false, knows: core.KNOWS, sits: ["riichi", "open"], ...body }), pick = (q) => anything(q);
  const seen = async (body) => { const res = await start(body); assert.equal(res.status, 200, JSON.stringify(res.data).slice(0, 200)); const { over } = await h.play(res.data, pick), n = {}; for (const x of over.closed) n[x.question.mode] = (n[x.question.mode] || 0) + 1; return [n, over.mode, over.modes]; };
  assert.deepEqual(await seen({ modes: ["single", "four", "multi"] }), [{ four: 8, single: 8, multi: 4 }, "mix", ["single", "four", "multi"]]);
  assert.deepEqual(await seen({ modes: ["who", "flush"] }), [{ who: 10, flush: 10 }, "mix", ["who", "flush"]]);
  assert.deepEqual(await seen({ modes: ["heldfill"], sits: ["open"] }), [{ heldfill: 20 }, "heldfill", null]); // one kind is a round of that kind, as ever
  assert.deepEqual((await seen({ modes: [...core.ALL] })).slice(1), ["mix", null]); // and all of them is the plain mixed round
  assert.deepEqual((await h.get("record")).rounds.map((x) => [x.mode, x.modes]), [["mix", null], ["heldfill", null], ["mix", ["who", "flush"]], ["mix", ["single", "four", "multi"]]]);
  // nothing ticked, something that does not exist, or a choice for which there is no question
  for (const body of [{ modes: [] }, { modes: ["nope"] }, { modes: ["who", "flush"], sits: ["riichi"] }]) assert.equal((await start(body)).status, 400, JSON.stringify(body));
  // an address with a mode that is not there does not slip through beside real ones
  assert.deepEqual((await seen({ modes: ["wall", "nope", "wall"] })).slice(1), ["wall", null]);
});

test("the board of a kind without scoring: rounds won and lost, best share first, one round alone says nothing, hidden players stay away", unscored(async () => {
  const h = harness(allKinds({ yaku: ["open"], flush: ["open"], value: ["open"], four: ["open"] })), tell = truthOf(h), results = {};
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0), ('u2', NULL, 0), ('u3', NULL, 0), ('u4', NULL, 1)");
  const u1 = nameFor(null, "u1"), u2 = nameFor(null, "u2");
  const fight = async (who, good, mode = "flush") => { h.who = who; const x = await h.play(await h.post("start", { mode, sits: ["open"], rooms: ["j", "t"], size: 10, passes: false, all: true }), (q) => (good ? tell(q).right : q.options.find((o) => o !== tell(q).right))); (results[who] ||= []).push(x.over.result); };
  assert.deepEqual((await h.get("modes?mode=flush")).all, { won: 0, drawn: 0, lost: 0, rounds: 0, rate: null, n: 0, got: null, theirs: null });
  // forty questions of the kind: one round each for two people, and one for somebody who is hidden
  await fight("u2", true); await fight("u1", false); await fight("u4", true);
  let list = await h.get("modes?mode=flush");
  assert.deepEqual([list.fights, list.players, list.top.map((x) => x.name), list.top.map((x) => x.few), list.all.rounds, list.all.n], [3, 2, results.u2[0] === "win" ? [u2, u1] : list.top.map((x) => x.name), [true, true], 3, 30]);
  assert.deepEqual([list.top.find((x) => x.name === u1).lost, list.top.find((x) => x.name === u1).got, list.me], [1, 0, null]); // u4 looks at it: hidden, but he sees what he did
  assert.deepEqual([list.own.rounds, list.own.got], [1, 1]);
  // whoever has played enough rounds comes first, whatever the share of somebody with fewer
  h.db.prepare("INSERT INTO arena_rounds (id, identity_id, bank_version, mode, sits, rooms, swaps, size, order_json, salt, seal, status, started_at, gain, result) SELECT 'x' || value, 'u1', '', 'flush', 'open', 'j', 0, 10, '[]', '', '', 'completed', '', 0, CASE value WHEN 1 THEN 'win' ELSE 'loss' END FROM json_each('[1,2]')").run();
  h.who = "u1"; list = await h.get("modes?mode=flush");
  assert.deepEqual([list.top[0].name, list.top[0].few, list.top[0].rounds, list.top[0].rate, list.top[1].few, list.me.you], [u1, false, 3, 0.333, true, true]);
  // questions met in a mixed round count as answers of the kind, not as a round of it
  h.who = "u3"; await h.play(await h.post("start", { mode: "mix", sits: ["open"], rooms: ["j", "t"], size: 20, passes: false, all: true }), (q) => q.options[0]);
  list = await h.get("modes?mode=price");
  assert.ok(list.me === null && list.own.rounds === 0 && list.own.n > 0 && list.all.n === list.own.n && list.players === 0);
  // one board for a reading, whatever the kinds: rounds of one kind of it, or of several together. An older page asks by the kind and gets the same
  const rounds = async () => (await h.get("modes?mode=yakus")).own.rounds, before = await rounds(), round = async (modes) => h.play(await h.post("start", { modes, sits: ["open"], rooms: ["j", "t"], size: 10, passes: false }), (q) => q.options[0]);
  await round(["yaku", "flush"]); assert.equal(await rounds(), before + 1);
  await round(["yaku"]); assert.equal(await rounds(), before + 2);
  const both = await round(["flush", "value"]); assert.deepEqual([await rounds(), both.fight], [before + 2, null]); // two readings: a round of neither
  assert.deepEqual(await h.get("modes?mode=flush"), await h.get("modes?mode=yakus"));
  for (const mode of ["mix", "nope", "steps", "waits", "tenpai", ""]) assert.equal((await h.call("GET", `modes?mode=${mode}`)).status, 400);
  assert.ok("own" in (await h.get("modes?mode=four")) && !("fights" in (await h.get("modes?mode=four")))); // the kinds with scoring keep their own board
}));

test("a question of a kind without scoring that is taken out: never dealt again, and nothing else moves", unscored(async () => {
  const h = harness(allKinds({ held: ["open"] })), tell = truthOf(h), { over } = await h.play(await h.post("start", { mode: "held", sits: ["open"], rooms: ["j", "t"], size: 10, passes: false, all: true }), (q) => tell(q).right);
  const before = await h.get("record"), id = h.db.prepare("SELECT question_id AS id FROM arena_answers LIMIT 1").get().id;
  const told = await h.admin("GET", `questions/${id}`);
  assert.deepEqual([told.data.question.mode, told.data.question.played, told.data.question.good], ["held", 1, 1]);
  assert.equal((await h.admin("POST", `questions/${id}`, { action: "withdraw" })).data.changed, true);
  const after = await h.get("record");
  assert.deepEqual([after.player.points, after.player.won, after.player.answered, after.rounds[0].mine], [before.player.points, before.player.won, 0, over.standing.mine]);
  assert.equal(h.db.prepare("SELECT counted FROM arena_answers WHERE question_id = ?").get(id).counted, -1);
  assert.equal((await h.admin("POST", `questions/${id}`, { action: "restore" })).data.changed, true);
  assert.equal(h.db.prepare("SELECT counted FROM arena_answers WHERE question_id = ?").get(id).counted, 1);
}));

test("the page and the kinds without scoring: what is asked, how the answer is explained, the result, the board, the record and the rules", unscored(async () => {
  const h = harness(allKinds()); h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  let pending = 0;
  const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } };
  vm.createContext(page.window);
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) { vm.runInContext(read(`../public/${file}`), page.window, { filename: file }); if (file === "arena-core.js") unscore(page.window.ArenaCore); }
  await settle();
  const { $, $$ } = page, press = async (el) => { assert.ok(el, "nothing to click"); el.click(); await settle(); }, text = (sel) => $(sel).textContent;
  // reading, answering, the question, how many options, how the answer is explained, how many hands are opened, the first option, how many are right
  const SAID = [
    ["读手役", "单项填空", /^上家听牌了。他有哪个役？$/, 18, /^荣和三色同顺、宝牌 1，2 翻 30 符，2000 点$/, 1, /^断幺$/, 2],
    ["读手役", "判断题", /^上家真在做染手吗？$/, 2, /^他暗手里索子以外的数牌有 8 张：1万、1万、1万、3筒、4筒、6筒、7筒、8筒。(听牌要用到，全扔掉就不听了；和出来也不是染手|全扔掉，离听牌就更远了)，是假的。$/, 1, /^假的只是看着像$/, 1],
    ["读手牌", "四选一", /^(下家|上家)暗手里有哪一种？$/, 4, /^他有 3 张，另外三种一张都没有。$/, 1, /^$/, 1],
    ["读手牌", "单项填空", /^上家暗手里有哪种牌？$/, 34, /^(他有 \d 张。){0,2}$/, 1, /^$/, 0],
    ["读山存量", "四选一", /^哪一种牌在牌山里剩得最多？$/, 4, /^牌山（连王牌）下家对家上家(\d 枚[\d·]{3}){4}$/, 3, /^$/, 1],
    ["读打点", "四选一", /^(假如您摸到一张 2筒 打出去|假如您把手里的 7筒 打出去)，被上家荣和，要付多少？$/, 4, /^荣和三色同顺、宝牌 1，2 翻 30 符，2000 点$/, 1, /^1000 点$/, 1],
    ["读打点", "单项填空", /^(假如您摸到一张 2筒 打出去|假如您把手里的 7筒 打出去)，被上家荣和，要付多少？$/, 30, /^荣和三色同顺、宝牌 1，2 翻 30 符，2000 点$/, 1, /^0$/, 1],
  ], fought = {};
  assert.match($("#modeRow").textContent, /读手役先不计积分.*读手牌先不计积分.*读山存量先不计积分.*读打点先不计积分/);
  for (const [theme, form, asks, options, explains, opened, face, hits] of SAID) {
    const all = () => $$("#ask .opt").concat($$("#ask .pk"), $$("#ask .dk"));
    await chooseRound(page, press, theme, [form]);
    assert.match(text("#outlook"), /先不计积分，只算胜负；作答都留着，评分做好以后再算/); assert.doesNotMatch(text("#outlook"), /占总分|单项榜/);
    await press($$("#sizeRow button")[0]); await press($("#startBtn"));
    assert.match(text("#readyList"), new RegExp(`玩法${theme}，10 题题型${form}对手.*算分先不计积分，只算这一轮的胜负`));
    await press($("#readyYes"));
    for (let n = 0; n < 10; n += 1) {
      assert.match(text("#ask h2"), asks); assert.equal(all().length, options, theme + form); assert.match(all()[0].textContent, face);
      assert.deepEqual($$("#ask .marks .mark").slice(1).map((x) => x.textContent), [theme, form, "先不计积分"]); assert.equal(text("#duel .round"), `答了 ${n} / 10 题`);
      // the question says what is asked and how it is counted, and nothing that lies on the table for everybody to see
      assert.doesNotMatch(text("#ask h2") + (text("#ask .hint") || ""), /没露面|副露 ?\d|副露里|打过|打了 ?\d|亲家|子家|立直了|\d 枚/);
      if (theme === "读打点") assert.match(text("#ask .asked"), options > 4 ? /^打出去的是00000点$/ : /^打出去的是$/);
      if (theme === "读手役" && options > 4) { assert.match(text("#ask .hint"), /都没有的选“其他”，形式听牌也算。$/); assert.equal(text("#ask .yakus"), "断幺混一色清一色对对和三色同顺一气通贯混全带幺九纯全带幺九役牌 白役牌 发役牌 中场风自风三暗刻三色同刻混老头小三元其他"); assert.equal($$("#ask .yakus *").filter((x) => x.tagName === "BUTTON").length, 18); } // every word in it can be clicked
      if (theme === "读山存量") assert.equal($$("#felt .target").length, 0);
      if (options === 30) await enter(page, press, AMOUNTS[n * 4]); else await press(all()[(n * 3) % options]);
      await press($("#ask .go"));
      assert.equal($$("#ask .opt.right").length, hits); assert.equal($$("#ask .opened").length, opened, theme);
      assert.match($("#ask .facts-of") ? text("#ask .facts-of") : "", explains); // a kind of tile he does not hold has its cross already
      assert.match(text("#ask .ladder"), /^(两边都对了|您对了，机器队没对|机器队对了，您没对|两边都没对).*新玩法先不计积分，只算这一轮的胜负。$/);
      assert.equal($("#ask .ranks"), null); assert.doesNotMatch(text("#play"), /undefined|NaN/);
      await press($("#ask .go"));
    }
    assert.doesNotMatch(text("#lobby") + text("#result"), /后付|先付|暗刻：|没有役/); // a word without one meaning has no place here
    const n = fought[theme] = (fought[theme] || 0) + 1;
    assert.match(text("#result .gain"), new RegExp(`^先不计积分，只算胜负　${theme}您打了 ${n} 轮：\\d 胜 \\d 平 \\d 负$`));
    assert.equal($("#result .ledger"), null); assert.match(text("#result"), /这一轮答得怎么样两边都答了的 10 题：都对 \d+，只有您对 \d+，只有机器队对 \d+，都没对 \d+。这个玩法您一共答了 10 题：您答对 \d+%，机器队 \d+%。/); assert.match(text(".seal-check"), /核对一致/); assert.doesNotMatch(text("#result"), /undefined|NaN|照机会该得/);
    assert.equal($$(".review button").length, 10);
    await press($$(".final .cta-row button").find((x) => x.textContent.includes("大厅")));
    await press($$("#topBoard .board-tabs button").find((x) => x.textContent === theme)); assert.equal($$("#topBoard .board-tabs").length, 1);
    assert.match(text("#topBoard"), new RegExp(`^战绩 · ${theme}还没有评分，先只看和机器队打的胜率.*大家一共打了 ${n} 轮：人类队赢 \\d，平 \\d，机器队赢 \\d。答了 ${10 * n} 题（综合里碰到的也算），人对 \\d+%，机器队对 \\d+%。.*您轮数少\\d+%\\d 胜 \\d 平 \\d 负${10 * n} 题对\\d+%机器队\\d+%按胜率排，打满 3 轮的在前面`));
    assert.match(text("#tallyAll"), /还没上榜人人从 1500 分起步，新玩法先不计积分，答一题别的玩法就上榜。/); // points are for the other kinds
  }
  // a whole reading at once: its kinds take turns, and the round is called by the reading alone
  await chooseRound(page, press, "读手役", ["单项填空", "判断题"]); await press($("#startBtn")); assert.match(text("#readyList"), /玩法读手役，10 题题型单项填空、判断题对手/); await press($("#readyYes"));
  for (let n = 0; n < 10; n += 1) { await press($$("#ask .opt")[0]); await press($("#ask .go")); await press($("#ask .go")); }
  assert.match(text("#result .final-head"), /· 副露 · 读手役，10 题先不计积分，只算胜负　读手役您打了 3 轮/);
  await press($$(".final .cta-row button").find((x) => x.textContent.includes("大厅")));
  await press($("#tabs [data-to=rules]")); assert.match(text("#rulesLists"), /玩法和题型玩法是读什么，题型是怎么答，两样分开选。读铳牌：.*读听牌：.*读手役：.*一个都没有的算“其他”，形式听牌也在里面.*读手牌：.*读山存量：.*王牌也算.*读打点：/);
  assert.doesNotMatch(text(".new-kinds"), /没露面的枚数一样|打过六张|副露里没有/); // nor do the rules give away how the questions were chosen
  await press($("#tabs [data-to=record]")); assert.equal($$(".rounds button").length, 8); assert.ok($$(".rounds button").every((x) => x.textContent.includes("不计积分"))); assert.match(text(".places"), /读手役 · 单项填空副露，\d+ 题/); assert.doesNotMatch(text("#record"), /undefined|NaN/);
  assert.equal($("#oops").hidden, true);
}));

test("an amount is put together digit by digit, by clicking or on the keyboard: every one can be given and sent, and one that does not exist is simply wrong", async () => {
  assert.deepEqual(core.PRICES, AMOUNTS);
  const h = harness(allKinds({ valuefill: ["open"] })); h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  // the question does not say which amounts are possible, and nothing is refused for being impossible: only what is no amount at all
  const direct = await h.post("start", { mode: "valuefill", sits: ["open"], rooms: ["j", "t"], size: 10, passes: false }); assert.equal(direct.question.mode, "valuefill"); assert.ok(!("options" in direct.question));
  for (const none of [undefined, "", null, "03900", "3900 ", "100000", 3950, "77005", "x"]) { const res = await h.call("POST", "answer", { roundId: direct.roundId, seq: 0, answer: none }); assert.deepEqual([res.status, res.data.error], [400, "请先填点数。"], String(none)); }
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM arena_answers").get().n, 0);
  const wrong = await h.post("answer", { roundId: direct.roundId, seq: 0, answer: "18600" }); assert.deepEqual([wrong.answer, wrong.points], ["18600", 0]);
  const zero = await h.post("answer", { roundId: direct.roundId, seq: 1, answer: "0" }); assert.equal(zero.points, 0);
  const k = { p: AMOUNTS.map((x) => ({ 2000: 0.5, 3900: 0.3, 1000: 0.2 })[x] || 0) }, told = core.chancesOf({ mode: "valuefill" }, k, ["18600", "2000", "3900"]); assert.deepEqual([core.chanceOf({ mode: "valuefill" }, k, "18600"), core.chanceOf({ mode: "valuefill" }, k, "3900")], [0, 0.3]); assert.deepEqual([told.list, told.more], [[["2000", 0.5, 1, 50], ["3900", 0.3, 2, 30], ["1000", 0.2, 3, 20], ["18600", 0, 0, 0]], 0]); // his number stands in the row of chances too
  let pending = 0;
  const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } }, { $, $$ } = page, press = async (el) => { assert.ok(el, "nothing to click"); el.click(); await settle(); };
  vm.createContext(page.window);
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
  await settle(); await press($("#unfinished button"));
  const now = () => [$("#dialed").textContent, $("#ask .go").textContent, $("#ask .go").disabled], type = (...keys) => { for (const key of keys) page.window.document.fire("keydown", { key }); return now(); }, full = (x) => [`${x.padStart(5, "0")}点`, `就填 ${x} 点，开牌`, false], empty = ["00000点", "先填点数", true];
  assert.deepEqual(now(), empty);
  // every amount there is, and as many that do not exist: nothing is held back and nothing is said about it
  for (const x of [...AMOUNTS, "18600", "3800", "100", "99900", "39100", "3000", "10100", "50000"]) {
    await enter(page, press, x); assert.deepEqual(now(), full(x), x);
    assert.deepEqual($$("#ask .dk.is-on").map((el) => el.getAttribute("data-key")), [...x.padStart(5, "0").slice(0, 3)].map((digit, place) => `${place}${digit}`)); assert.ok($$("#ask .dk.is-on").every((el) => el.getAttribute("aria-pressed") === "true"));
    assert.deepEqual(type("Escape"), empty); if (x.length > 3) assert.deepEqual(type(...x), full(x), `${x} written out`);
    type("Escape"); assert.deepEqual(type(...x.slice(0, -2)), full(x), `${x} without its last two zeros`);
  }
  // a slip of the finger, and digits in any order
  type("Escape"); assert.deepEqual(type(..."38"), full("3800")); assert.deepEqual(type("Backspace", "9"), full("3900")); assert.deepEqual(type("Backspace", "Backspace"), empty); assert.deepEqual(type("0"), empty);
  const key = (k) => $$("#ask .dk").find((x) => x.getAttribute("data-key") === k); await press(key("29")); assert.deepEqual(now(), full("900")); await press(key("13")); assert.deepEqual(now(), full("3900")); await press(key("22")); assert.deepEqual(now(), full("3200"));
  page.window.document.fire("keydown", { key: "7", ctrlKey: true }); assert.deepEqual(now(), full("3200")); // a shortcut of the browser is no digit
  // one that does not exist is sent like any other and is wrong; afterwards the page says why
  assert.deepEqual(type("Escape", ..."18600"), full("18600")); type("Enter"); await settle(); assert.deepEqual({ ...h.db.prepare("SELECT answer_json AS x, points AS p FROM arena_answers WHERE seq = 2").get() }, { x: '"18600"', p: 0 });
  assert.equal($$("#ask .opt").map((x) => x.textContent).at(-1), "18600 点您"); assert.match($("#ask .verdict").textContent, /^您错了/); assert.match($("#ask .facts-of").textContent, /点数表里没有 18600 点。$/); assert.equal($("#ask .pads"), null);
  page.window.document.fire("keydown", { key: "Enter" }); await settle(); assert.deepEqual(now(), empty); // the next question starts from nothing
  assert.deepEqual(type(..."20"), full("2000")); type("Enter"); await settle(); assert.match($("#ask .verdict").textContent, /^您对了/); assert.doesNotMatch($("#ask .facts-of").textContent, /点数表里没有/);
  assert.equal($("#oops").hidden, true); assert.doesNotMatch($("#play").textContent, /undefined|NaN/);
});

test("rounds whose options were asked in another way are still in the record and read as they were played", async () => {
  // four classes of yaku, three steps, four bands of value: none of them is dealt any more
  const OLD = { yaku: ["tanyao", "yakuhai", "honitsu", "other"], steps: ["0", "1", "2"], value: ["1", "2", "3", "4"] }, second = ["tanyao", "haku", "hatsu", "chun", "round", "seat", "honitsu", "chinitsu", "toitoi", "sanshoku", "ittsu", "chanta", "junchan", "sanankou", "doukou", "honroutou", "shousangen"];
  const old = Object.entries(OLD).flatMap(([mode, options]) => Array.from({ length: 10 }, (_, n) => {
    const x = drawable(mode === "steps" ? "ready" : mode, "open", n + 50), last = options[options.length - 1];
    return { ...x, kept: 0, q: { ...x.q, mode, id: `first-${mode}${n}`, options }, a: { ...x.a, right: last, machine: n % 2 ? options[0] : last }, k: { ...x.k, p: options.map(() => 1 / options.length) } };
  }));
  const h = harness([...allKinds({ flush: ["open"] }), ...old]); h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  const { over } = await h.play(await h.post("start", { mode: "flush", sits: ["open"], rooms: ["j", "t"], size: 10, passes: false, all: true }), () => "no");
  const copy = (table, change) => { for (const row of h.db.prepare(`SELECT * FROM ${table}`).all()) { const x = change({ ...row }); if (x) h.db.prepare(`INSERT INTO ${table} (${Object.keys(x).join()}) VALUES (${Object.keys(x).map(() => "?").join()})`).run(...Object.values(x)); } };
  for (const mode of Object.keys(OLD)) {
    // sealed the way the server seals: print of the question, the machine's answer, how sure it was within the round, a grain made of the salt
    const items = old.filter((x) => x.q.mode === mode), rank = []; items.map((_, i) => i).sort((a, b) => items[a].k.sure - items[b].k.sure || a - b).forEach((i, place) => { rank[i] = place; });
    copy("arena_rounds", (x) => (x.id === over.roundId ? { ...x, id: `was-${mode}`, mode, order_json: JSON.stringify(items.map((y) => y.q.id)), seal: core.sealOf(sha, items.map((y, i) => core.leaf(sha, sha(JSON.stringify({ ...y.q, id: undefined })), y.a.machine, rank[i], sha(`${x.salt}|${i}`)))) } : null));
    copy("arena_answers", (x) => (x.round_id === over.roundId ? { ...x, round_id: `was-${mode}`, mode, question_id: `first-${mode}${x.seq}`, answer_json: JSON.stringify(OLD[mode][1]), points: x.seq < 3 ? 1 : 0, machine_points: x.seq % 2 ? 0 : 1 } : null));
  }
  let pending = 0;
  const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } }, { $, $$ } = page, press = async (el) => { assert.ok(el, "nothing to click"); el.click(); await settle(); };
  vm.createContext(page.window);
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
  await settle();
  for (const [name, asks, last, options] of [["读手役 · 单项填空", /他有哪个役？$/, "别的", 4], ["读听牌 · 差几步", /离听牌还差几步？$/, "两向听以上", 3], ["读打点 · 四选一", /荣和，要付多少？$/, "满贯以上", 4]]) {
    await press($("#tabs [data-to=record]")); assert.match($(".places").textContent, new RegExp(`${name}副露，10 题您赢 1　一样 6　机器队赢 3`)); // questions 1 to 3 hers, every other one the machine's
    await press($$(".rounds button").find((x) => x.textContent.includes(name)));
    // three steps never had any scoring and never will; the other two kinds have it now, for the old questions as well
    assert.match($("#result").textContent, name.includes("差几步") ? /这一轮答得怎么样两边都答了的 10 题：都对 2，只有您对 1，只有机器队对 3，都没对 4。/ : /不看中没中，选得怎么样真得了照机会该得多得少得您3/); assert.doesNotMatch($("#result").textContent, /undefined|NaN|这个玩法您一共/);
    assert.ok($$(".review button").every((x) => x.textContent.startsWith(last)), name);
    await press($$(".review button")[0]); assert.match($("#ask h2").textContent, asks); assert.equal($$("#ask .opt").length, options); assert.doesNotMatch($("#play").textContent, /undefined|NaN/);
    await press($("#duel .leave"));
  }
  // the seventeen yaku, before there was a last one for "none of these"
  h.db.exec("UPDATE arena_rounds SET mode = 'gone' WHERE id = 'was-yaku'");
  const item = drawable("yaku", "open", 7); item.q.options = second; item.a.right = ["haku", "tanyao"]; item.a.machine = "seat"; item.a.win = [["2p", ["役牌 白"], 1, 30, 1000]]; item.kept = 0; h.newBank([...allKinds({ flush: ["open"] }), ...old, item]);
  copy("arena_rounds", (x) => (x.id === over.roundId ? { ...x, id: "was-second", mode: "yaku", size: 1, order_json: JSON.stringify([item.q.id]), seal: core.sealOf(sha, [core.leaf(sha, sha(JSON.stringify({ ...item.q, id: undefined })), "seat", 0, sha(`${x.salt}|0`))]) } : null));
  copy("arena_answers", (x) => (x.round_id === over.roundId && x.seq === 0 ? { ...x, round_id: "was-second", mode: "yaku", question_id: item.q.id, answer_json: JSON.stringify("round"), points: 0, machine_points: 0 } : null));
  await press($("#tabs [data-to=record]")); await press($$(".rounds button").find((x) => /读手役 · 单项填空1 题/.test(x.textContent))); await press($$(".review button")[0]);
  assert.deepEqual($$("#ask .opt").map((x) => x.textContent), ["断幺", "役牌 白", "场风您", "自风机器队"]);
  assert.equal($("#oops").hidden, true);
});

test("the river: when the riichi tile has been called away and called tiles are hidden, the next tile that stays lies sideways", async () => {
  const ev = [["t", 0, "9s"], ["d", 0, "9s", 1], ["t", 1], ["d", 1, "1z", 0], ["t", 2], ["d", 2, "2z", 0], ["t", 3], ["d", 3, "9m", 0], ["t", 0, "2z"], ["d", 0, "5z", 0], ["t", 1], ["r", 1], ["d", 1, "8s", 0], ["p", 3, "8s", ["8s", "8s"], 1], ["a", 1], ["d", 3, "4z", 0],
    ["t", 0, "9p"], ["d", 0, "6z", 0], ["t", 1], ["d", 1, "7s", 1], ["c", 2, "7s", ["5s", "6s"], 1], ["d", 2, "3z", 0], ["t", 3], ["d", 3, "1p", 1], ["t", 0, "1m"], ["d", 0, "1m", 1], ["t", 1], ["d", 1, "6z", 1], ["t", 2], ["d", 2, "9p", 1], ["t", 3], ["d", 3, "2m", 1], ["t", 0, "3z"], ["d", 0, "3z", 1], ["t", 1], ["d", 1, "7z", 1], ["t", 2], ["d", 2, "1p", 1], ["t", 3], ["d", 3, "1s", 1], ["t", 0, "8m"]];
  const h = harness(Array.from({ length: 40 }, (_, n) => { const x = drawable("four", "riichi", n); return { ...x, q: { ...x.q, room: "j", ev } }; }));
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  let pending = 0;
  const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } }, { $, $$ } = page;
  vm.createContext(page.window);
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
  await settle();
  await chooseRound(page, async (el) => { el.click(); await settle(); }, "读铳牌", ["四选一"]); $("#startBtn").click(); await settle(); $("#readyYes").click(); await settle();
  const river = () => $$("#felt .r1 .river .tile").map((x) => `${/第 (\d+) 张/.exec(x.getAttribute("title") || x.getAttribute("aria-label"))[1]}${x.classList.contains("side") ? "横" : ""}${x.classList.contains("called") ? "走" : ""}`), show = (on) => { $("#showCalled").checked = on; $("#showCalled").fire("change"); }, step = (n) => { $("#seek").value = String(n); $("#seek").fire("input"); };
  assert.deepEqual([river(), $("#showCalled").checked, $("#goneKey").hidden], [["1", "4横", "5"], false, false]); // called tiles are not in the river unless somebody asks for them
  show(true); assert.deepEqual(river(), ["1", "2横走", "3走", "4", "5"]); // the riichi tile itself lies sideways, also after it has been called
  assert.deepEqual([page.window.localStorage.getItem("arena-show-called-2"), $("#goneKey").hidden], ["true", true]); // remembered on this device
  show(false); assert.deepEqual(river(), ["1", "4横", "5"]); // both the riichi tile and the next one are gone: the one after them lies sideways, and only that one
  step(14); assert.deepEqual(river(), ["1"]); // just called: nothing of his lies there yet
  step(20); assert.deepEqual(river(), ["1", "3横"]); // his next discard, before it is called too
  step(21); assert.deepEqual(river(), ["1"]);
  step(28); assert.deepEqual(river(), ["1", "4横"]);
  show(true); assert.deepEqual(river(), ["1", "2横走", "3走", "4"]);
});

test("why the points moved: the chance of the pick and of the best one, and the two parts of the points, with every answer and never before", async () => {
  const h = harness([...many(60), ...many(60, filled)]), open = await h.post("start", setup({ size: 10 }));
  assert.doesNotMatch(JSON.stringify(open), /odds|split/);
  const right = await h.post("answer", { roundId: open.roundId, seq: 0, answer: "2m" }), poor = await h.post("answer", { roundId: open.roundId, seq: 1, answer: "1m" }), passed = await h.post("pass", { roundId: open.roundId, seq: 2 });
  assert.equal(right.odds.mine, right.odds.best); assert.ok(poor.odds.mine < poor.odds.best && poor.odds.best <= 1); assert.equal(passed.odds, null); assert.equal(passed.ladder.split, null);
  for (const res of [right, poor]) assert.equal(res.ladder.split[0] + res.ladder.split[1], res.gain); // the two parts are the whole
  assert.ok(right.ladder.split[0] > 0 && poor.ladder.split[0] < 0 && poor.ladder.split[1] < 0 && poor.ladder.split[0] < poor.ladder.split[1], String(poor.ladder.split)); // early on it is the choice that costs
  assert.deepEqual((await h.get("status")).unfinished.closed.map((x) => x.odds), [right.odds, poor.odds, null]); // the same after a reload
  // the best choice that comes to nothing: the choice still gives, the miss takes a little
  for (const n of [0, 5, 60]) { let state = ladder.fresh(); const k = { low: 0.15, high: 0.33 }; for (let i = 0; i < n; i += 1) state = ladder.rate(state, "single|open", k, { value: 0.33, result: i % 3 ? 0 : 1 }, 0); const before = ladder.overall(state), miss = { value: 0.33, result: 0 }, choice = ladder.chosen(state, "single|open", k, miss); assert.ok(choice > before && ladder.overall(ladder.rate(state, "single|open", k, miss, 0)) < choice, String(n)); }
});

test("the page says why, to whoever opens it: after an answer there is the answer and the next question, and the rest is behind one button that stays as he left it; the rules answer what people ask", async () => {
  const h = harness(Array.from({ length: 60 }, (_, n) => drawable("single", "riichi", n)));
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  let pending = 0;
  const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } }, { $, $$ } = page, find = (re) => $$("#ask button").find((x) => re.test(x.textContent));
  vm.createContext(page.window);
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
  await settle(); $(".how").click(); await settle(); // from the front page straight to the rules
  const rules = $("#rulesLists").textContent, table = $$("#rulesLists .scoring tr").slice(1).map((x) => x.querySelectorAll("td").map((y) => y.textContent));
  assert.doesNotMatch(rules, /为什么它扣了/); for (const words of ["机器队为什么不参加排名", "选了现物为什么扣这么多", "有的牌明明能选，怎么扣得和现物一样多", "都没中，为什么有时扣得多，有时扣得少"]) assert.ok(rules.includes(words), words);
  assert.deepEqual(table.map((x) => x[0]), ["33%", "25%", "12%", "2%", "0%"]);
  const moved = table.map((x) => Number(x[1].replace("−", "-").replace("+", ""))); assert.ok(moved[0] > 0 && moved.every((x, i) => !i || x < moved[i - 1]) && moved[3] - moved[4] < 10, moved.join()); // worse picks cost more, and hardly any chance costs what none at all does
  assert.doesNotMatch(rules, /NaN|undefined|null/);
  page.$$("#tabs button")[0].click(); await settle(); await chooseRound(page, async (el) => { el.click(); await settle(); }, "读铳牌", ["单项填空"]); $("#startBtn").click(); await settle(); $("#readyYes").click(); await settle();
  const seen = [];
  for (const pick of [0, 9, 26, 3, 12]) {
    $$("#ask .pk")[pick].click(); await settle(); assert.equal($$("#ask .odds").length, 0); find(/开牌/).click(); await settle();
    // at once: right or wrong, what he was waiting for with his hand, the points in one line; nothing else is in the way of the next question
    const more = $("#more"), button = $("#moreBtn"), kids = $("#ask").kids.filter((x) => x.attrs), shown_ = kids.filter((x) => x !== more).map((x) => x.textContent).join("｜"); assert.ok(kids.indexOf(more) === kids.indexOf(button.parentNode || kids.find((x) => x.querySelector && x.querySelector("#moreBtn"))) - 1);
    assert.match(shown_, /您(对了|错了)/); assert.match(shown_, /听/); assert.match(shown_, /看解释|收起解释/); assert.match(shown_, /下一题/); assert.doesNotMatch(shown_, /照场上的线索|为什么|依据|单项榜|总榜|真中没中/); assert.ok($("#ask .ladder span").textContent.length <= 24, $("#ask .ladder span").textContent);
    const words = $("#ask .score-of").textContent, lost = /机器队估的，最大的有 (\d+)%，您选的(?: (\d+)|不到 1)%，差(将近)? ?(\d+) 个百分点/.exec(words);
    if (lost) assert.equal(lost[1] - (lost[2] || 0), Number(lost[4]), words); if (/差得越多/.test(words)) assert.ok(lost, words);
    assert.match($("#ask .odds").textContent, /您选的.*%/); assert.match($("#ask .score-of .notes").textContent, /^单项榜 · 读铳牌 · 单项填空：再答 \d+ 题.*上榜总榜 \d+ 分[+−]\d+　再答 \d+ 题就排名次$/); assert.doesNotMatch(words, /机器队这题|离机器队/); assert.match(words, /选得好不好 [+−±]\d+真中没中 [+−±]\d+/); assert.doesNotMatch(words, /NaN|undefined/);
    assert.equal(button.textContent, more.hidden ? "看解释" : "收起解释"); assert.equal(button.getAttribute("aria-expanded"), String(!more.hidden)); seen.push(!more.hidden); if (seen.length === 2 || seen.length === 4) { button.click(); assert.equal(more.hidden, seen.length === 4); assert.equal(button.textContent, more.hidden ? "看解释" : "收起解释"); }
    find(/下一题/).click(); await settle(); assert.equal($("#more"), null); // the next question starts clean
  }
  assert.deepEqual(seen, [false, false, true, true, false]);
});

test("hardly any chance is not no chance: a pick that can win is never called impossible, least of all when it has just won points", async () => {
  assert.deepEqual([0, 1e-9, 0.00004, 0.00006, 0.0096, 0.2345].map(core.fine), [0, 0.0001, 0.0001, 0.0001, 0.0096, 0.235]);
  const odds = core.oddsOf({ high: 0.2344, whole: 1 }, 0.23399); assert.deepEqual([odds.mine, odds.best, odds.top, odds.none], [0.234, 0.234, false, false]); assert.deepEqual([core.oddsOf({ high: 0.2 }, 0.2).top, core.oddsOf({ high: 0.2 }, 0).none], [true, true]); // the same when rounded, and still not the best
  // he waits on 5m 6m, which hardly ever happens; 7z is possible as well, and as rare
  const items = ["riichi", "open"].flatMap((sit) => Array.from({ length: 40 }, (_, n) => { const x = drawable("multi", sit, n), k = { ...x.k, whole: 1, p: [[["2p", "5p", "8p"], 0.6], [["7s"], 0.39994], [["5m", "6m"], 0.00004], [["7z"], 0.00002]] }, a = { ...x.a, machine: ["2p", "5p", "8p"], right: ["5m", "6m"] }; const seat = Object.keys(a.ron)[0]; a.ron = { [seat]: ["5m", "6m"] }; a.waits = { [seat]: ["5m", "6m"] }; k.high = core.chanceOf(x.q, k, a.machine); k.sure = k.high; return { ...x, k, a }; }));
  for (const [picks, points, words] of [[["7z"], 0, /照机器队估的，平均比最好的选法少将近 6\.0 分。这次没得分/], [["5m", "6m", "1p", "3p", "9s"], 1, /这次 10 分里得了 1 分/], [["1p", "3p", "9s", "1s", "2s", "3m"], 0, /选得太多/]]) {
    const { $, $$, press, find } = await playing(items, "一点读"); for (const code of picks) await press($$("#ask .pk")[core.TILES.indexOf(code)]); await press(find(/开牌/));
    const text = $("#ask").textContent; assert.match($("#ask .verdict").textContent, new RegExp(`您${points} 分`)); assert.match(text, words); if (picks.length < 6) assert.doesNotMatch(text, /选得太多|都不剩分|机器队说不可能/); assert.doesNotMatch(text, /NaN|undefined/);
  }
});

// Opens the page on the real service and starts a round of the given kind.
async function playing(items, form, extra = {}, theme = "读铳牌") {
  const h = harness(items);
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  let pending = 0;
  const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, status: res.status, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } }, ...extra });
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } }, { $, $$ } = page, press = async (el) => { assert.ok(el, "nothing to click"); el.click(); await settle(); }, find = (re) => $$("#ask button").find((x) => re.test(x.textContent));
  vm.createContext(page.window);
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
  await settle(); await chooseRound(page, press, theme, [form]); await press($("#startBtn")); await press($("#readyYes"));
  return { h, page, $, $$, settle, press, find };
}

test("several tiles, some of them right: the page never says that he missed and that he got everything in one breath, and points are not written as a chance", async () => {
  // waits 2p 5p; the machine team picks both and one too many. Three tiles that hold one of the two are worth something, and that is all
  const items = (machine) => ["riichi", "open"].flatMap((sit) => Array.from({ length: 40 }, (_, n) => { const x = drawable("multi", sit, n); return { ...x, a: { ...x.a, machine } }; }));
  for (const [machine, points, verdict, why] of [[["2p", "5p"], 10, /和机器队选得一样，平均得分最高。全中了/, /又全中了，两份都拿满/], [["2p", "7s"], 2, /和机器队选得一样，平均得分最高。这次 10 分里得了 2 分/, /“选得好不好”这一份拿满；10 分里得了 2 分，“真中没中”那一份按两成算/], [["9p", "7s"], 0, /和机器队选得一样，平均得分最高。这次没得分/, /“选得好不好”这一份拿满；没中，“真中没中”那一份照没中算/]]) {
    const { $, $$, press, find } = await playing(items(machine), "一点读"), tiles = core.TILES;
    for (const code of machine) await press($$("#ask .pk")[tiles.indexOf(code)]);
    await press(find(/开牌/));
    const words = $("#ask .score-of").textContent, odds = $("#ask .odds").textContent, brief = $("#ask .ladder").textContent;
    assert.match($("#ask .verdict").textContent, new RegExp(`您${points} 分`)); assert.match(words, verdict); assert.match(words, why);
    if (points < 10) assert.doesNotMatch(words, /全中|两份都拿满/); if (points > 0) assert.doesNotMatch(words, /[^中]没中，|这次没中|没得分/);
    assert.match(odds, /这样选平均得几分（满分 10）/); assert.doesNotMatch(odds, /%/); assert.equal(/多 1 次 pass/.test(brief), points >= 5); assert.match(brief, points === 10 ? /选得最好，全中了/ : points ? /选得最好，10 分里得 2 分/ : /选得最好，没中/);
  }
  { const { $, $$, press, find } = await playing(items(["2p", "5p"]), "一点读"); for (const code of ["2p", "7s"]) await press($$("#ask .pk")[core.TILES.indexOf(code)]); await press(find(/开牌/)); assert.match($("#ask .why").textContent, /，差 \d+\.\d 分。“选得好不好”这一份看的就是差多少，差得越多越低；这次 10 分里得了 2 分，差的这些只扣八成。/); assert.doesNotMatch($("#ask .why").textContent, /拿满/); } // half right: two tenths of it are let off
  const { $, $$, press, find } = await playing(items(["2p", "5p"]), "一点读"); // picked badly and got nothing: how many points were given away, in points
  await press($$("#ask .pk")[core.TILES.indexOf("1z")]); await press($$("#ask .pk")[core.TILES.indexOf("3s")]); await press(find(/开牌/));
  const lost = /机器队估的，最好的搭配平均能得 (\d+\.\d) 分，您这样选平均 ?(不到 )?(\d+(?:\.\d)?) 分，差(?:将近)? ?(\d+\.\d) 分/.exec($("#ask .why").textContent);
  assert.ok(lost, $("#ask .why").textContent); assert.ok(Math.abs(Number(lost[1]) - (lost[2] ? 0 : Number(lost[3])) - Number(lost[4])) < 0.11, lost[0]);
});

test("pictures of tiles that did not come: asked for again by themselves, no answer is taken while some are missing, and nobody is locked in", async () => {
  let there = false; const asked = [];
  class Picture { decode() { return Promise.resolve(); } set src(value) { this.url = value; if (!this.onload) return; asked.push(value); setImmediate(() => (there ? this.onload() : this.onerror())); } get src() { return this.url; } }
  const queue = [], { h, $, $$, settle, press, find } = await playing(Array.from({ length: 40 }, (_, n) => drawable("single", "riichi", n)), "单项填空", { Image: Picture, setTimeout: (run) => { queue.push(run); return queue.length; }, clearTimeout: (n) => { queue[n - 1] = null; } });
  const turn = async () => { for (const run of queue.splice(0)) if (run) run(); await settle(); }, written = () => Number(h.db.prepare("SELECT COUNT(*) AS n FROM arena_answers").get().n), img = $("#play img"), src = img.getAttribute("src");
  await press($$("#ask .pk")[4]);
  assert.deepEqual([$("#lost").hidden, $("#ask .go").disabled, /开牌/.test($("#ask .go").textContent)], [true, false, true]);
  img.fire("error"); img.fire("error"); // the same picture, twice on the table
  assert.deepEqual([$("#lost").hidden, $("#ask .go").disabled, $("#ask .go").textContent, $("#ask .pass-btn").disabled, $("#lostSkip").hidden], [false, true, "牌图还没载入齐", true, true]);
  assert.match($("#lostText").textContent, /^有 1 种牌的图没载入，正在重新取。题目和进度都在，不会变。$/);
  await press($$("#ask .pk")[7]); assert.equal($("#ask .go").disabled, true); // choosing goes on, answering waits
  await turn(); assert.deepEqual([asked, $("#lost").hidden, written()], [[src], false, 0]); // asked once for it, in vain
  there = true; await turn();
  assert.deepEqual([asked.length, $("#lost").hidden, $("#ask .go").disabled, /开牌/.test($("#ask .go").textContent)], [2, true, false, true]); // it came: the way is free
  await press(find(/开牌/)); assert.equal(written(), 1); await press(find(/下一题/));
  // it never comes: after a while he may go on without it
  there = false; $("#play img").fire("error"); await press($$("#ask .pk")[9]); assert.equal($("#lostSkip").hidden, true);
  for (let i = 0; i < 6; i += 1) await turn();
  assert.deepEqual([$("#lost").hidden, $("#lostSkip").hidden, $("#ask .go").disabled], [false, false, true]);
  await press($("#lostAgain")); assert.equal($("#ask .go").disabled, true);
  await press($("#lostSkip")); assert.deepEqual([$("#lost").hidden, $("#ask .go").disabled], [true, false]);
  await press(find(/开牌/)); assert.equal(written(), 2);
});

test("while the site is being updated an answer waits and goes in by itself, once; if it takes too long the page says so and nothing is lost", async () => {
  const h = harness(Array.from({ length: 60 }, (_, n) => drawable("single", "riichi", n)));
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  let pending = 0, down = 0, knocks = 0;
  const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { if (down > 0) { down -= 1; knocks += 1; return { ok: false, status: 502, json: async () => { throw new SyntaxError("Unexpected end of JSON input"); } }; } const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, status: res.status, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
  const settle = async () => { for (let calm = 0; calm < 8;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } }, { $, $$ } = page, find = (re) => $$("#ask button").find((x) => re.test(x.textContent)), written = () => Number(h.db.prepare("SELECT COUNT(*) AS n FROM arena_answers").get().n);
  vm.createContext(page.window);
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
  await settle(); await chooseRound(page, async (el) => { el.click(); await settle(); }, "读铳牌", ["单项填空"]); $("#startBtn").click(); await settle(); $("#readyYes").click(); await settle();
  down = 3; $$("#ask .pk")[4].click(); await settle(); find(/开牌/).click(); await settle();
  assert.deepEqual([knocks, written(), Boolean($("#ask .verdict")), $("#askMessage").textContent], [3, 1, true, ""]); // it went in after the third try, and the player saw nothing of it
  find(/下一题/).click(); await settle();
  down = 99; knocks = 0; $$("#ask .pk")[9].click(); await settle(); find(/开牌/).click(); await settle();
  assert.deepEqual([knocks, written(), Boolean($("#ask .verdict"))], [7, 1, false]);
  assert.match($("#askMessage").textContent, /^网站正在更新，请过一会儿再点一次。$/); // in Chinese, not what the browser says about an empty reply
  down = 0; find(/开牌/).click(); await settle();
  assert.deepEqual([written(), Boolean($("#ask .verdict"))], [2, true]); // the choice was still there
});

test("several marks between the same two tiles: the solid line lies below in full, the broken one on top of it", async () => {
  // Seat 1 takes 7m and discards 6z, which I take; he then takes 2s and discards 9s. With the called tiles hidden, three marks stand before his 9s.
  const ev = [["t", 0, "7m"], ["d", 0, "7m", 1], ["p", 1, "7m", ["7m", "7m"], 0], ["d", 1, "6z", 0], ["p", 0, "6z", ["6z", "6z"], 1], ["d", 0, "2s", 0], ["c", 1, "2s", ["3s", "4s"], 0], ["d", 1, "9s", 0], ["t", 2], ["d", 2, "1z", 1], ["t", 3], ["d", 3, "2z", 1], ["t", 0, "9p"], ["d", 0, "9p", 1], ["t", 1], ["d", 1, "8s", 0], ["p", 3, "8s", ["8s", "8s"], 1], ["d", 3, "9m", 0], ["t", 0, "3z"]];
  const h = harness(Array.from({ length: 40 }, (_, n) => { const x = drawable("four", "open", n); return { ...x, q: { ...x.q, room: "j", ev, hand: ["1m", "2m", "3m", "4m", "0m", "6m", "2s", "8p", "9p", "1s", "1s", "6z", "6z"] } }; }));
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  let pending = 0;
  const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } }, { $, $$ } = page;
  vm.createContext(page.window);
  for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
  await settle(); await chooseRound(page, async (el) => { el.click(); await settle(); }, "读铳牌", ["四选一"]); $("#startBtn").click(); await settle(); $("#readyYes").click(); await settle();
  const row = (seat = 1) => $(`#felt .r${seat} .river .row`).kids.map((x) => (x.classList.contains("seam") ? `${x.classList.contains("gone") ? "虚" : "实"}${x.className.match(/c\d/)[0]}${x.classList.contains("over") ? "压着" : ""} ${x.querySelectorAll(".core").map((line) => `${line.getAttribute("y1")}-${line.getAttribute("y2")}`).join(" ")}` : /张 (\S+?)，/.exec(x.getAttribute("title"))[1]));
  // both calls were made on me: one solid line; I took the tile in between: a broken line over it
  assert.deepEqual(row(), ["实c0 0%-100%", "虚c0压着 14%-36% 64%-86%", "9索", "虚c3 0%-22% 39%-61% 78%-100%"]);
  assert.equal($("#felt .r1 .river .seam").getAttribute("title"), "下家在这里碰了自己的 7万；这里手切的 发 被自己碰走了；下家在这里吃了自己的 2索"); // the words name all of it, in order
  // mine: 7m taken by seat 1, my call from him, 2s taken by him. The solid line is below although a tile was taken first.
  assert.deepEqual(row(0).slice(0, 3), ["实c1 0%-100%", "虚c1压着 14%-36% 64%-86%", "9筒"]);
  $("#showCalled").checked = true; $("#showCalled").fire("change");
  assert.deepEqual(row(), ["实c0 0%-100%", "发", "实c0 0%-100%", "9索", "8索"]);
});

test("a tile called away keeps, in the meld, the look it had when it was discarded: dark if it was drawn and cut", async () => {
  for (const cut of [0, 1]) {
    // 2s: seat 2 discards it, seat 3 (the hand to read) takes it. 7m: I discard it, seat 1 takes it. 6z: seat 1 discards it, I take it.
    const ev = [["t", 0, "7m"], ["d", 0, "7m", cut], ["p", 1, "7m", ["7m", "7m"], 0], ["d", 1, "6z", 1 - cut], ["p", 0, "6z", ["6z", "6z"], 1], ["d", 0, "1m", 0], ["t", 1], ["d", 1, "1z", 0], ["t", 2], ["d", 2, "2s", cut], ["c", 3, "2s", ["3s", "4s"], 2], ["d", 3, "9m", 0], ["t", 0, "9p"]];
    const h = harness(Array.from({ length: 40 }, (_, n) => { const x = drawable("four", "open", n); return { ...x, q: { ...x.q, room: "j", ev, hand: ["1m", "2m", "3m", "4m", "0m", "6m", "7p", "8p", "9p", "1s", "1s", "6z", "6z"] } }; }));
    h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
    let pending = 0;
    const page = openPage(read("../public/arena.html"), { fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
    const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } }, { $, $$ } = page;
    vm.createContext(page.window);
    for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
    await settle(); await chooseRound(page, async (el) => { el.click(); await settle(); }, "读铳牌", ["四选一"]); $("#startBtn").click(); await settle(); $("#readyYes").click(); await settle();
    const took = (where) => { const list = $$(`${where} .meld .tile`), one = list.filter((x) => x.classList.contains("took")); assert.deepEqual([list.length, one.length], [3, 1], where); assert.equal(list.filter((x) => x !== one[0] && x.classList.contains("tsumogiri")).length, 0); assert.equal(one[0].querySelectorAll("line").length, 2); return [one[0].classList.contains("tsumogiri"), /，(.+)打的$/.exec(one[0].getAttribute("title"))[1]]; };
    const word = (dark) => (dark ? "摸切" : "手切");
    assert.deepEqual([took("#felt .r3"), took("#felt .r1"), took("#tray")], [[cut === 1, "对家" + word(cut)], [cut === 1, "自己" + word(cut)], [cut === 0, "下家" + word(1 - cut)]]);
    // after the answer the hand is shown again beside the table, with the same meld
    $$("#ask button").find((x) => x.querySelector("img")).click(); await settle(); $$("#ask button").find((x) => /开牌/.test(x.textContent)).click(); await settle();
    assert.deepEqual(took("#ask .opened"), [cut === 1, "对家" + word(cut)]);
    // with the called tiles hidden, the broken line in the river says it as well
    $("#showCalled").checked = false; $("#showCalled").fire("change");
    assert.match($("#felt .r2 .river .gone").getAttribute("title"), new RegExp(`这里${word(cut)}的 2索 被上家吃走了`));
  }
});

test("the board of one kind on the front page: chosen once, it is still there after a reload, and a round counts as soon as he is back", async () => {
  const h = harness([...["riichi", "open"].flatMap((sit) => Array.from({ length: 40 }, (_, n) => drawable("four", sit, n))), ...Array.from({ length: 30 }, (_, n) => drawable("ready", "open", n))]), kept = new Map(), localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); } };
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  let pending = 0, broken = false;
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } };
  const visit = async () => {
    const page = openPage(read("../public/arena.html"), { localStorage, fetch: async (url, options) => { pending += 1; try { if (broken && url.includes("/modes")) return { ok: false, status: 500, json: async () => ({}) }; const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } });
    vm.createContext(page.window);
    for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file });
    await settle();
    const { $, $$ } = page, press = async (el) => { assert.ok(el); el.click(); await settle(); };
    // a round of ten; with `stop`, given up after so many answers
    const round = async ([theme, form], stop = 10) => {
      await chooseRound(page, press, theme, [form]); await press($$("#sizeRow button")[0]); await press($("#startBtn")); await press($("#readyYes"));
      for (let n = 0; n < stop; n += 1) { const all = $$("#ask .opt"); await press(all[n % all.length]); await press($("#ask .go")); if (n + 1 < stop || stop === 10) await press($("#ask .go")); }
      if (stop < 10) { await press($(".leave")); await press($$("#unfinished button")[1]); await press($$("#unfinished button")[1]); }
      assert.ok($("#result").classList.contains("is-active"));
      const said = $("#result .gain").textContent;
      await press($$(".final .cta-row button").find((x) => x.textContent.includes("大厅")));
      return said;
    };
    return { again: () => press($("#topBoard .lost-board button")), board: () => $("#topBoard").textContent, tab: (name) => press($$("#topBoard .board-tabs button").find((x) => x.textContent === name)), round };
  };
  let page = await visit();
  await page.tab("读铳牌"); // the first kind of it is on top
  assert.match(page.board(), /^单项榜 · 读铳牌 · 四选一.*擂主机器队等人来打擂还没有人上这张榜。一共答满 10 题，立直、副露各至少 4 题就上榜，打一轮就够。$/);
  assert.match(await page.round(["读铳牌", "四选一"]), /，再答 10 题就排名次单项榜 · 读铳牌 · 四选一：\d+ 分，再答 10 题，其中立直、副露各至少 3 题，就排名次$/);
  assert.match(page.board(), /^单项榜 · 读铳牌 · 四选一.*一共 1 人，都还没答够，先不排名次.*—逍遥雀士.{4}您题少\d+立直5 题副露5 题对/); // no waiting for the next look at the server
  page = await visit(); // the page opened again
  assert.match(page.board(), /^单项榜 · 读铳牌 · 四选一.*一共 1 人.*您题少\d+立直5 题副露5 题对/);
  assert.match(await page.round(["读铳牌", "四选一"]), /，人类队第 1 名（共 1 人）单项榜 · 读铳牌 · 四选一：\d+ 分，第 1 名（共 1 人）$/);
  assert.match(page.board(), /一共 1 人机器队|一共 1 人总榜/); assert.match(page.board(), /1逍遥雀士.{4}您\d+立直10 题副露10 题对/); assert.doesNotMatch(page.board(), /您题少/);
  // three answers and a round given up are not enough for the board of another kind (the question left open is wrong, but no answer of his);
  // he is told how many are missing
  assert.match(await page.round(["读听牌", "四选一"], 3), /单项榜 · 读听牌 · 差几步：再答 7 题就上榜$/);
  await page.tab("读听牌"); await page.tab("差几步");
  assert.match(page.board(), /^单项榜 · 读听牌 · 差几步.*还没有人上这张榜。一共答满 10 题就上榜，打一轮就够。您现在 \d+ 分。再答 7 题就上这张榜。机器队的按题胜率：同一道题，两边一对一错的，它对的占几成。$/);
  // the server does not answer: the page says so, keeps what it had, and asks again when told to
  broken = true;
  await page.tab("读铳牌"); await page.tab("单项填空"); assert.match(page.board(), /这张榜没有载入成。再试一次$/); assert.doesNotMatch(page.board(), /正在载入/);
  await page.tab("四选一"); assert.match(page.board(), /没有更新成，列的还是刚才的。再试一次.*您\d+立直10 题副露10 题对/);
  await page.again(); assert.match(page.board(), /没有更新成/);
  broken = false;
  await page.again(); assert.doesNotMatch(page.board(), /没有更新成|再试一次/); assert.match(page.board(), /您\d+立直10 题副露10 题对/);
  await page.tab("总榜");
  assert.match(page.board(), /^排行榜/);
});

// ----- why an option has the chance it has: the evidence -----------------------------------------
const why = require("../public/arena-why.js");
// The bank with evidence: for every option the clues one after another, each a node that knows the one before it. `counts` are how often it came up and how it ended.
const evidenced = (items) => {
  const nodes = [], add = (up, v, c) => { nodes.push([nodes.length + 1, up, v, c]); return nodes.length; };
  for (const { q, k } of items) {
    const open = core.openOf(q), order = why.ORDER[why.poolOf(q)], ends = { ready: 4, value: 14, valuefill: 14, wall: 5 }[q.mode] || 2, split = (n, i, deep = 0) => { if (ends > 2) return Array.from({ length: ends }, (_, x) => Math.floor(n / ends) + ((x + i) % ends) * 10); const hit = Math.round((n * 0.3 * (1 + 0.3 * deep)) / (1 + i)); return [n - hit, hit]; };
    const chain = (i) => { const a = split(90000, i), b = split(9000, i, 1), c = split(700, i, 2); return add(add(add(0, 0, [a.reduce((x, y) => x + y), ...a]), 1, [b.reduce((x, y) => x + y), ...b]), order.length - 1, [c.reduce((x, y) => x + y), ...c]); };
    k.w = why.oneRow(q) ? [chain(0)] : open.map((code, i) => ((k.safe || []).includes(code) ? 0 : chain(i)));
    if (["four", "single", "multi", "held", "heldfill"].includes(q.mode)) k.m = Object.fromEntries(open.map((_, i) => [i, [[0, 0, 0.1], [0, 1, 0.6]]]));
  }
  return Object.assign(items, { why: nodes });
};
// A table on which everything can be counted by hand: the target is seat 1, seat 0 sits before him and answers.
const spot = (extra) => ({ wind: 0, kyoku: 1, honba: 0, sticks: 0, oya: 3, scores: [25000, 25000, 25000, 25000], dora: "1p", me: 0, hand: ["1m", "1m", "4m", "5m", "9m", "2p", "3p", "7p", "8p", "1s", "3s", "9s", "7z"], sit: "open", room: "j", mode: "four", target: [1], options: ["6p", "4s", "9m", "6z"],
  ev: [["t", 0, "7p"], ["d", 0, "9s", 0], ["t", 1], ["d", 1, "8p", 0], ["t", 2], ["d", 2, "5z", 0], ["p", 1, "5z", ["5z", "5z"], 2], ["d", 1, "1m", 0], ["t", 2], ["d", 2, "4s", 0], ["t", 3], ["d", 3, "6z", 0], ["t", 0, "2z"], ["d", 0, "4s", 0], ["t", 1], ["d", 1, "9m", 1], ["t", 2], ["d", 2, "6z", 1], ["t", 3], ["d", 3, "2m", 0], ["t", 0, "1z"]], ...extra });

test("the tenpai rates behind the discount on the page are those of the clue table, cell by cell", () => {
  const page = read("../public/arena.js"), text = page.slice(page.indexOf("var HEARD = ") + 12, page.indexOf(";", page.indexOf("var HEARD = "))), K = JSON.parse(read("../src/arena-clues.json"));
  assert.deepEqual(JSON.parse(text), K.tenpai.both.map((calls) => calls.map((row) => row.map(Math.round)))); assert.deepEqual(K.tenpai.both.map((x) => x.map((y) => y.length)), Array.from({ length: 3 }, () => [6, 6, 6, 6]));
});

test("the evidence says who let the suji pass, and when: after a riichi his own drawn tiles are not somebody else's; what passed before it counts for nothing", () => {
  const open = spot().ev.slice(0, 5), said = (rest, tile = "4s") => why.facts(spot({ sit: "riichi", ev: [...open, ["d", 2, "5z", 0], ["t", 3], ["d", 3, "2m", 0], ...rest] }), tile), reach = [["t", 0, "3z"], ["d", 0, "7z", 0], ["t", 1], ["r", 1], ["d", 1, "3p", 0], ["a", 1]];
  const his = said([...reach, ["t", 2], ["d", 2, "9p", 1], ["t", 3], ["d", 3, "4z", 1], ["t", 0, "4z"], ["d", 0, "4z", 1], ["t", 1], ["d", 1, "7s", 1], ["t", 2], ["d", 2, "1s", 1], ["t", 3], ["d", 3, "4z", 1], ["t", 0, "2z"]], "7p"); // nothing about 7p has passed
  assert.match(his.cls.say, /^无筋的 7筒$/);
  const drawn = said([...reach, ["t", 2], ["d", 2, "9p", 1], ["t", 3], ["d", 3, "4z", 1], ["t", 0, "4z"], ["d", 0, "4z", 1], ["t", 1], ["d", 1, "5s", 1], ["t", 2], ["d", 2, "2z", 1], ["t", 3], ["d", 3, "4z", 1], ["t", 0, "2z"]], "2s");
  assert.match(drawn.cls.say, /^筋牌 2索（5索 他打过）$/); assert.equal(drawn.suji.l, 4); assert.match(drawn.suji.say, /^5索 是他立直以后自己摸切的$/); assert.equal(drawn.suji.on.length, 1); assert.deepEqual(drawn.cls.on, drawn.suji.on);
  const other = said([...reach, ["t", 2], ["d", 2, "5s", 1], ["t", 3], ["d", 3, "4z", 1], ["t", 0, "4z"]], "2s"); assert.equal(other.suji.l, 4); assert.match(other.suji.say, /^5索 是立直以后您的对家打过的$/); assert.match(other.cls.say, /^筋牌 2索（5索 立直以后您的对家打过）$/);
  const early = said([["t", 0, "3z"], ["d", 0, "5s", 0], ...reach.slice(2), ["t", 2], ["d", 2, "9p", 1], ["t", 3], ["d", 3, "4z", 1], ["t", 0, "4z"]], "2s"); assert.match(early.cls.say, /^无筋的 2索$/); assert.equal(early.cls.note, "5索 您打过，可那是您的下家立直以前，不算过。"); // thrown by somebody else before the riichi
});

test("after a riichi the evidence counts his discards up to the declaration tile, and says so: what lies on the table does not contradict it", () => {
  // 5p is the tile he declared with, 6p one he drew and threw away afterwards; of the characters he threw one before and one after
  const q = spot({ sit: "riichi", ev: [["t", 0, "7p"], ["d", 0, "9s", 0], ["t", 1], ["d", 1, "8m", 0], ["t", 2], ["d", 2, "5z", 0], ["t", 3], ["d", 3, "2m", 0], ["t", 0, "3z"], ["d", 0, "7z", 0], ["t", 1], ["r", 1], ["d", 1, "5p", 0], ["a", 1], ["t", 2], ["d", 2, "9s", 1], ["t", 3], ["d", 3, "4z", 1], ["t", 0, "4z"], ["d", 0, "4z", 1], ["t", 1], ["d", 1, "6p", 1], ["t", 2], ["d", 2, "2z", 1], ["t", 3], ["d", 3, "3m", 1], ["t", 0, "2z"], ["d", 0, "2z", 1], ["t", 1], ["d", 1, "9m", 1], ["t", 2], ["d", 2, "2z", 1], ["t", 3], ["d", 3, "4z", 1], ["t", 0, "1z"]] });
  const f = why.facts(q, "7p"); assert.match([f.broke.say, f.broke2.say].join(), /5筒、6筒，宣言牌以前他都没打过/); assert.match(f.hons.say, /^到宣言牌为止，字牌他一张都没打过$/); assert.match(f.good.say, /^没排除的筋 \d+ 条里，特别像他在等的有 10 条$/); assert.equal(f.good.note, "两头没过、中间也凑得出来的，算没排除。特别像的，还要中间两张宣言牌以前他自己没打过，搭子能凑 4 种以上。5筒 是宣言牌，不算在“打过”里。"); assert.match(f.broke2.say + f.broke.say, /（5筒 是宣言牌）/); assert.match(why.facts(q, "7m").suit.say, /^到宣言牌为止，万子他打过 1 张$/);
  const held = (tile) => why.facts({ ...q, mode: "held" }, tile); assert.match(held("6p").same.say, /^到宣言牌为止，他自己没打过 6筒$/); assert.match(held("4p").beside.say, /5筒 他立直前最后三张里（连宣言牌）打过/); assert.match(held("8m").suit.say, /^到宣言牌为止，万子他打过 1 张$/);
  assert.match(why.facts(spot(), "6p").good.say, /^没排除的筋 \d+ 条里，(特别像他在等的有|没有一条特别像他在等的)/); assert.match(why.facts(spot(), "6p").good.note, /^两头没过、中间也凑得出来的，算没排除。特别像的，还要中间两张他自己没打过，搭子能凑 4 种以上；两头您（他的上家）从他第一次副露以后也没打过（被他吃碰走的不算）。$/); // an open hand: up to now, nothing to add
});

test("four melds leave one tile: he is tenpai whatever the averages say, and the page says that", async () => {
  const ev = [["t", 0, "9s"], ["d", 0, "9s", 1], ["t", 1], ["d", 1, "1z", 0], ["t", 2], ["d", 2, "2s", 0], ["c", 3, "2s", ["3s", "4s"], 2], ["d", 3, "9m", 0], ["t", 0, "2z"], ["d", 0, "5z", 0], ["t", 1], ["d", 1, "8s", 0], ["t", 2], ["d", 2, "6s", 0], ["c", 3, "6s", ["7s", "8s"], 2], ["d", 3, "4z", 0], ["t", 0, "9p"], ["d", 0, "9p", 1], ["t", 1], ["d", 1, "3z", 0], ["t", 2], ["d", 2, "3m", 0], ["c", 3, "3m", ["4m", "5m"], 2], ["d", 3, "4z", 0], ["t", 0, "9p"], ["d", 0, "9p", 1], ["t", 1], ["d", 1, "3z", 0], ["t", 2], ["d", 2, "6p", 0], ["c", 3, "6p", ["7p", "8p"], 2], ["d", 3, "2z", 0], ["t", 0, "7z"]];
  const items = Array.from({ length: 30 }, (_, n) => { const x = drawable("four", "open", n); x.q.ev = ev; Object.assign(x.a, { hands: { 3: ["2p"] }, waits: { 3: ["2p"] }, ron: { 3: ["2p"] } }); return x; }), { page, press, find } = await playing(items, "四选一"), { $, $$ } = page;
  await press($$("#ask .opt")[0]); await press(find(/开牌/)); const read = $("#ask .ranks .read").textContent; assert.match(read, /牌桌上没有这个前提：他只剩一张牌，也可能四张都不是。放回牌桌，这种题平均只有这个数的四五成，具体到一张，有高有低：写着 50% 的，平均是 20% 到 25%。他副露了四组，手里只剩一张，一定听着，不用再打折/); assert.doesNotMatch(read, /真的听牌|不一定听牌/);
});

test("whether a tile an open hand let pass rules out the suji depends on his yaku: a 1 or 9 does not when his melds are all from 2 to 8", () => {
  // the 1 of bamboos passes after his last change of hand, he discards a drawn tile, and the 4 is asked about
  const told = (call, hand, passed = "1s", ask = "4s", late = false) => why.facts(spot({ ev: [["t", 0, "7p"], ["d", 0, "9s", 0], ["t", 1], ["d", 1, "8p", 0], ["t", 2], ["d", 2, call[1][2], 0], ...call.slice(1), ["d", 1, hand, 0], ["t", 2], ["d", 2, late ? "6z" : passed, 0], ["t", 3], ["d", 3, "6z", 0], ["t", 0, "2z"], ["d", 0, "6z", 0], ["t", 1], ["d", 1, "9m", 1], ["t", 2], ["d", 2, late ? passed : "3z", 1], ["t", 3], ["d", 3, "2m", 0], ["t", 0, "1z"]] }), ask);
  const simples = [0, ["p", 1, "5m", ["5m", "5m"], 2]], dragon = [0, ["p", 1, "5z", ["5z", "5z"], 2]], nines = [0, ["p", 1, "9p", ["9p", "9p"], 2]];
  const a = told(simples, "7z"); assert.equal(a.fan.l, 2); assert.equal(a.cls.l, 10); assert.match(a.cls.say, /^半筋的 4索（1索 您的对家打过，他没和）$/); assert.equal(a.cls.note, "1索 他没和，不等于他不听 1-4索：他像断幺，那时候 1索 不一定和得了。");
  const b = told(dragon, "7m"); assert.equal(b.fan.l, 1); assert.match(b.cls.say, /^半筋的 4索（1索 您的对家打过，他没和）$/); assert.equal(b.cls.note, ""); // a value triplet: any tile will do for him
  const c = told(nines, "7m"); assert.equal(c.fan.l, 3); assert.equal(c.cls.note, "1索 他没和，不等于他不听 1-4索：他没碰役牌，断幺也做不成，那时候 1索 不一定有役。"); assert.equal(told(nines, "7m", "5s", "2s").cls.note, "5索 他没和，不等于他不听 2-5索：他没碰役牌，断幺也做不成，那时候 5索 不一定有役。");
  assert.deepEqual([told(simples, "7z", "5s", "2s").cls.say, told(simples, "7z", "5s", "2s").cls.note], ["筋牌 2索（5索 您的对家打过，他没和）", ""]); // from 2 to 8 it holds for him too
  const none = why.facts(spot({ hand: ["1m", "1m", "4m", "5m", "9m", "2p", "3p", "7p", "2s", "2s", "2s", "2s", "7z"], ev: [["t", 0, "7p"], ["d", 0, "7z", 0], ["t", 1], ["d", 1, "8p", 0], ["t", 2], ["d", 2, "5m", 0], ["p", 1, "5m", ["5m", "5m"], 2], ["d", 1, "7z", 0], ["t", 2], ["d", 2, "1s", 0], ["t", 3], ["d", 3, "6z", 0], ["t", 0, "2z"], ["d", 0, "2z", 1], ["t", 1], ["d", 1, "9m", 1], ["t", 2], ["d", 2, "3z", 1], ["t", 3], ["d", 3, "2m", 0], ["t", 0, "1z"]] }), "4s"); assert.deepEqual([none.cls.say, none.cls.note], ["半筋的 4索（1索 您的对家打过，他没和）", ""]); // all four of the 2 are in sight: there is no 2-3 to wait on 1 and 4 with
  const now = told(simples, "7z", "1s", "4s", true); assert.deepEqual([now.cls.say, now.cls.note], ["半筋的 4索（1索 您的对家打过，他没和）", "1索 是他上一次打牌以后才过的：同一巡里没有役也算振听，这一刻 1-4索 他真的和不了。"]); // passed since his last discard: in furiten for this turn, whatever his yaku, and the page says so
});

// He (seat 1) throws `his`, one a turn: "4p*" is a drawn tile thrown at once, "4p!" is thrown with a riichi, "4p<5z" after calling
// that tile from the player before him. The others throw honours and tiles of other suits; `theirs` puts a tile of theirs in place: { "seat turn": tile }.
const turns = (his, theirs = {}, extra = {}) => {
  const ev = [], spare = "1z 2z 3z 4z 6z 7z 1z 2z 3z 4z 6z 7z 1z 2z 3z 4z 6z 7z 1m 2m 8m 9m 1m 2m 8m 9m 1m 2m 8m 9m 3m 7m 3m 7m 3m 7m 4m 6m".split(" ");
  his.forEach((move, i) => { const [, tile, kind, call] = /^(\w\w)([*!]?)(?:<(\w\w))?$/.exec(move);
    for (const seat of [0, 1, 2, 3]) {
      if (seat !== 1) { const code = seat === 0 && call ? call : theirs[`${seat} ${i + 1}`] || spare.shift(); ev.push(seat ? ["t", seat] : ["t", 0, code], ["d", seat, code, 1]); continue; }
      if (call) ev.push(["p", 1, call, [call, call], 0]); else ev.push(["t", 1]);
      if (kind === "!") ev.push(["r", 1]); ev.push(["d", 1, tile, kind === "*" ? 1 : 0]); if (kind === "!") ev.push(["a", 1]);
    } });
  return spot({ ev, hand: ["1s", "1s", "4s", "5s", "9s", "1p", "1p", "9p", "9p", "3s", "3s", "7s", "7s"], dora: "9s", sit: his.some((x) => x.endsWith("!")) ? "riichi" : "open", ...extra });
};
const thrown = (q, seat, code, turn) => { let n = 0; return q.ev.findIndex((e) => { if (e[0] !== "d" || e[1] !== seat) return false; n += 1; return e[2] === code && (!turn || n === turn); }); };

test("the evidence: a sentence holds for every tile it names, each at its own time, and what lights up is what it speaks of", () => {
  const q = turns(["3p", "9m<5z", "8m", "2s", "8s", "3p", "4p", "6z", "7z", "1z"]), f = why.facts(q, "5p");
  assert.equal(f.broke.say, "两面听它，6筒、7筒 这一边，他都没打过"); // the first 3 is early, the 4 came later: not "both early" because one of them was
  assert.equal(f.broke2.say, "两面听它，3筒、4筒 这一边，3筒 他前五张里打过，4筒 他第五张以后打过"); assert.deepEqual(f.broke2.on, [thrown(q, 1, "3p", 1), thrown(q, 1, "4p")]); // not the second 3, which came later
  const early = why.facts(turns(["3p", "9m<5z", "4p", "2s", "8s", "9s", "8m", "6z", "7z", "1z"]), "5p").broke2; assert.equal(early.say, "两面听它，3筒、4筒 这一边，他前五张里都打过"); assert.equal(early.on.length, 2);
  const last = why.facts(turns(["3p", "9m<5z", "8m", "2s", "8s", "9s", "7m", "6z", "4p", "1z"]), "5p").broke2; assert.equal(last.say, "两面听它，3筒、4筒 这一边，3筒 他前五张里打过，4筒 他最近三张里打过");
  // one ordinary discard from the hand is one, not none; the one after a call does not count
  const once = why.facts(turns(["3p", "9m<5z", "8m*", "2s*", "8s*", "9s*", "4p*", "6z*"]), "5p"); assert.equal(once.cut1.say, "不算吃碰以后马上打的，他最后一张手切是 3筒"); assert.equal(once.cut2.say, "不算吃碰以后马上打的，他只手切过一张（3筒）"); assert.equal(once.cut2.on.length, 1);
  assert.equal(why.facts(turns(["9m<5z", "8m*", "2s*"]), "5p").cut2.say, "不算吃碰以后马上打的，他没有手切过");
  assert.deepEqual([once.still.say, once.still.band, once.still.on.length], ["最后一次手切以后，他又摸切了 6 张", "5 张以上", 6]); // the exact number, with what it was counted together with beside it
  // after a riichi: early means early, the tile he declared with and what came after it are not "before"
  const r = why.facts(turns(["3p", "8m", "2s", "8s", "9s", "7m", "4p!", "6p*"]), "5p"); assert.equal(r.broke.say, "两面听它，6筒、7筒 这一边，宣言牌以前他都没打过"); assert.equal(r.broke2.say, "两面听它，3筒、4筒 这一边，3筒 他前五张里打过，4筒 是宣言牌，以前没打过");
  // a side whose tiles are all in sight is named, and nothing is said of the other
  const gone = why.facts(turns(["8m", "9m<5z", "4p", "2s"], { "2 1": "4p", "3 1": "4p", "2 2": "4p" }), "5p"); assert.deepEqual([gone.comb.say, gone.comb.band], ["两面听它，手里要有 6筒、7筒，还剩 4 枚、4 枚没见到，搭子能凑 16 种；另一边要有 3筒、4筒，4筒 四枚都见到了，凑不出来", "13 到 16 种"]); assert.equal(gone.broke2.say, "两面听它，3筒、4筒 这一边，4筒 四枚都见到了，凑不出来"); assert.match(gone.broke.say, /^两面听它，手里要有 6筒、7筒，/);
  // whole hands: that he has thrown no honour at all is said apart, it is no part of what was counted; lit are the melds and the discards it speaks of
  const ready = (his) => why.facts({ ...turns(his), mode: "ready" }, ""); const none = ready(["4p", "9m<5s", "6p", "2s"]).offmid; assert.equal(none.say, "他打第一张字牌以前，万子、筒子的三到七已经打了 2 张"); assert.equal(none.note, "他到现在还没打过字牌。"); assert.equal(ready(["4p", "9m<5s", "1z", "6p"]).offmid.note, ""); assert.match(ready(["4p", "9m<5s", "1z", "6p"]).offmid.say, /^他打第一张字牌以前，万子、筒子的三到七已经打了 1 张$/); const begins = ready(["1z", "9m<5s", "6p"]).offmid; assert.deepEqual([begins.say, begins.note, begins.band], ["他第一张打的就是字牌", "", "第一张字牌以前没打过万子、筒子三到七的都算"]); assert.equal(ready(["4p", "9m<5s", "1z", "6p*"]).offlast.say, "万子、筒子里，他最后一次手切的是 9万，那以后他一共又打了 2 张牌");
  const both = turns(["4p", "9m<5s", "8s", "2p<5z"]), h = why.facts({ ...both, mode: "ready" }, ""); assert.equal(h.nsuit.say, "索子副露了 1 组"); assert.deepEqual(h.nsuit.on, [both.ev.findIndex((e) => e[0] === "p")]); assert.deepEqual(h.honp.on, [both.ev.findLastIndex((e) => e[0] === "p")]); assert.equal(why.facts({ ...turns(["4p", "9m<5z", "8s"]), mode: "value", tile: "9p", options: ["1000", "1300", "2000", "2600"] }, "").tsuit.say, "他还没有副露数牌"); // no suited meld at all is not "more than one suit"
  const lost = turns(["3p", "9m<5z", "8m", "2s"]), at = thrown(lost, 1, "2s"); lost.ev[at + 1] = ["p", 2, "2s", ["2s", "2s"], 1]; const kept = why.facts({ ...lost, mode: "ready" }, ""); // his last tile lies in the melds of another: whoever looks for it in his river is told so
  assert.deepEqual([kept.kind1.say, kept.still.say, kept.offlast.say], ["他最后一张手切是 2索（二、八这一类，不分哪一门，被吃碰走了）", "他最近打的一张是手切（被吃碰走了）", "他还没有副露数牌"]); assert.equal(why.facts(lost, "5p").cut1.say, "不算吃碰以后马上打的，他最后一张手切在别的花色（2索，被吃碰走了）");
  const amount = (tile) => why.facts({ ...turns(["4p", "9m<5s", "8s"]), mode: "value", tile, options: ["1000", "1300", "2000", "2600"] }, "").fan.say; assert.equal(amount("6p"), "副露全是二到八，像断幺"); assert.equal(amount("7z"), "副露全是二到八；打出去的 中 不是，和这张就没有断幺"); // whatever his melds are, this tile ends it
});

test("the evidence: his neighbour is named from where the reader sits, and what he called himself is not something he let pass", () => {
  const q = turns(["3p", "9m<5z", "8m", "2s"], { "0 3": "8p", "3 3": "6p" }), say = (me) => why.facts({ ...q, me }, "8p").pass.say;
  assert.equal(say(0), "他第一次副露以后，您（他的上家）打过 8筒，他没吃也没碰"); assert.equal(say(3), "他第一次副露以后，他的上家（您的下家）打过 8筒，他没吃也没碰"); assert.equal(say(2), "他第一次副露以后，他的上家（您的对家）打过 8筒，他没吃也没碰");
  assert.equal(why.facts(turns(["3p", "9m<5z", "8m", "2s", "9s"], { "3 3": "6p" }), "6p").pass.say, "他第一次副露以后，您的上家打过 6筒，他没碰；您（他的上家）那以后没打过（他吃碰走的不算）");
  const took = why.facts(turns(["3p", "9m<5z", "8m", "2s<8p", "9s"]), "8p"); assert.equal(took.pass.say, "他第一次副露以后，别家还没有打过 8筒（他吃碰走的不算）"); // his neighbour threw it, and he called it
  assert.equal(why.facts(turns(["3p", "9m<5z", "8m", "2s", "9s"], { "0 3": "8p" }), "5p").pass3.say, "和它同筋的 8筒，他第一次副露以后，您（他的上家）打过，他没吃也没碰");
  assert.match(why.facts(turns(["3p", "9m<5z", "8m<6z", "2s", "9s"]), "8p").pass.say, /^他第一次副露以后，/); // called twice: from the first time on
  for (const me of [0, 2, 3]) for (const code of ["5p", "8p", "4s", "6z"]) for (const f of Object.values(why.facts({ ...q, me }, code))) if (f && f.say) assert.doesNotMatch(f.say.replace(/您（他的上家）|他的上家（您的[下对]家）/g, ""), /他的[上下对]家|别家打过|(?<!您的)[上下对]家打过/); // who it was is said, and whose neighbour
});

test("the answer page: a discard that was called lights up where it lies now, a caution stands on a line of its own, and no line contradicts the numbers beside it", async () => {
  const items = evidenced(Array.from({ length: 30 }, (_, n) => drawable("four", "open", n))), q = items[0].q, from = q.ev.findIndex((e) => e[0] === "c") - 1; assert.equal(q.ev[from][0], "d");
  const { page, press, find } = await playing(items, "四选一"), { $, $$ } = page; await press($$("#ask .opt")[0]); await press(find(/开牌/)); assert.deepEqual($$(".scene .meld .took").map((x) => x.getAttribute("data-ev")), [String(from)]);
  // he let the 1 of bamboos pass with nothing but 2 to 8 in his melds
  const soft = turns(["8p", "7z<5m", "9s*"], { "2 2": "1s" }), cautious = evidenced(Array.from({ length: 30 }, (_, n) => { const x = drawable("four", "open", n); Object.assign(x.q, { ev: soft.ev, hand: soft.hand, dora: soft.dora, target: [1], options: ["4s", "2p", "3m", "6z"] }); Object.assign(x.a, { right: "4s", machine: "4s", hands: { 1: ["2s", "3s"] }, waits: { 1: ["1s", "4s"] }, ron: { 1: ["1s", "4s"] }, far: { 1: 0 } }); return x; })), two = await playing(cautious, "四选一");
  await two.press(two.page.$$("#ask .opt").find((x) => /4索/.test(x.querySelector(".tile").getAttribute("title")))); await two.press(two.find(/开牌/)); const row = two.page.$$("#ask .clue")[0]; assert.equal(row.querySelector(".say").textContent, "半筋的 4索（1索 您的对家打过，他没和）"); assert.equal(row.querySelector(".but").textContent, "1索 他没和，不等于他不听 1-4索：他像断幺，那时候 1索 不一定和得了。开牌看得到：他听着 1索，那时候没有和。"); // the hand is open by now, and it shows that he was waiting on it
  // twice the limit hand: 64000 is what a child's hand is worth, 96000 a dealer's
  const seat = (oya) => ({ ...spot(), mode: "valuefill", tile: "6p", oya }); assert.deepEqual([[1, 96000], [1, 64000], [3, 64000], [3, 96000]].map(([oya, points]) => why.legal(seat(oya), points)), [true, false, true, false]);
  assert.ok(!read("../public/arena.js").includes("都不比上面的大"));
  // why no hand of his can win on a tile: nothing left to wait with, one tile left in the world, or only waits that are furiten
  const wait = (his, theirs, tile, extra) => why.whyDead(turns(his, theirs, extra), tile), full = { "2 1": "5p", "3 1": "5p", "2 2": "5p", "3 2": "5p", "2 3": "8p", "3 3": "8p", "2 4": "8p" };
  assert.equal(wait(["9m", "8m<5z", "2s", "9s"], full, "6p"), "yaku"); assert.equal(wait(["9m", "8m<5z", "2s", "9s"], {}, "5z"), "last"); // the fourth of the tile he has called
  assert.equal(wait(["6p", "8m<5z", "2s", "9s"], { "2 1": "9p", "3 1": "9p" }, "9p"), "furiten"); assert.equal(wait(["9m", "8m<5z", "2s", "9s"], {}, "5z", { hand: ["5z", "1s", "4s", "5s", "9s", "1p", "1p", "9p", "9p", "3s", "3s", "7s", "7s"] }), "shape"); // the last one is in the reader's own hand
});

test("the evidence: what a clue says is what lies on the table", () => {
  const six = why.facts(spot(), "6p"), four_ = why.facts(spot(), "4s"), green = why.facts(spot(), "6z");
  assert.match(six.cls.say, /^无筋的 6筒$/); assert.equal(six.fan.l, 1); assert.match(six.fan.say, /碰了役牌/); // he called his white dragon
  assert.equal(six.broke2.say, "两面听它，7筒、8筒 这一边，8筒 他前五张里打过，7筒 没打过"); assert.deepEqual(six.broke2.on, [3]); assert.equal(six.broke.say, "两面听它，4筒、5筒 这一边，他都没打过"); // 78 is broken by the 8 he threw, 45 is not
  assert.match(six.left.say, /一枚都没见到/); assert.match(six.comb.say, /7筒、8筒，还剩 2 枚、2 枚没见到/); // two sevens and an eight in the answerer's hand, one eight in the river
  assert.equal(four_.pass.l, 3); assert.match(four_.pass.say, /^他最后一次手切以后，您和您的对家打过 [1-9][万筒索]，他没和$/); assert.deepEqual(four_.pass.on, [9, 13]); // both came after his last discard from the hand
  assert.equal(green.pass.l, 3); assert.equal(green.cls.l, 16); assert.match(green.cls.say, /^役牌 发$/); assert.match(green.left.say, /还有 2 枚没见到/);
  assert.match(six.after.say, /最后一次吃碰以后马上打的在别的花色（1万）/); assert.match(six.still.say, /最后一次手切以后，他又摸切了 1 张/); assert.match(six.dora.say, /宝牌 2筒 和它同一门/);
  const reach = why.facts(spot({ sit: "riichi", ev: [...spot().ev.slice(0, 5), ["d", 2, "5z", 0], ["t", 3], ["d", 3, "2m", 0], ["t", 0, "3z"], ["d", 0, "7z", 0], ["t", 1], ["r", 1], ["d", 1, "3p", 0], ["a", 1], ["t", 2], ["d", 2, "9p", 1], ["t", 3], ["d", 3, "4z", 1], ["t", 0, "4z"]] }), "6p");
  assert.match(reach.cls.say, /^两筋的 6筒（3筒 他打过；9筒 立直以后您的对家打过）$/); assert.match(reach.decl.say, /宣言牌是手切的 3筒/); assert.match(reach.kan.say, /^嵌张听它，手里要有 5筒、7筒，还剩 4 枚、2 枚没见到，搭子能凑 8 种$/); assert.deepEqual(reach.cls.on.slice().sort((a, b) => a - b), [12, 15]);
  for (const x of [six, four_, green, reach]) for (const [name, f] of Object.entries(x)) if (f && typeof f.say === "string") assert.doesNotMatch(f.say, /undefined|NaN|null/, name);
});

test("the evidence: it comes with the answer and never before; for a passed question once the round is over; a bank without it sends none", async () => {
  const items = evidenced(Array.from({ length: 40 }, (_, n) => drawable("four", "open", n)).concat(Array.from({ length: 40 }, (_, n) => drawable("multi", "riichi", n)))), h = harness(items);
  items.forEach((x, n) => { if (n % 2) x.k.by = 2; }); h.newBank(items);
  const round = await h.post("start", setup({ mode: "mix", modes: ["four", "multi"], sits: ["riichi", "open"], rooms: ["j", "t"], size: 10 })), hidden = /"(why|steps|keys|worth|team|w|m|by)":/;
  assert.equal(round.error, undefined); assert.doesNotMatch(JSON.stringify(round), hidden);
  const first = await h.post("answer", { roundId: round.roundId, seq: 0, answer: round.question.mode === "multi" ? ["2p"] : "7s" }), item = items.find((x) => JSON.stringify({ ...x.q, id: undefined }) === JSON.stringify(round.question));
  assert.deepEqual(Object.keys(first.why.steps).sort(), first.chances.list.map((x) => x[0]).filter((code) => !(item.k.safe || []).includes(code)).sort()); assert.equal(first.team, item.k.by || 1);
  for (const list of Object.values(first.why.steps)) { assert.equal(list.length, 3); assert.equal(list[0][0], 0); for (const [i, [, n, ...by]] of list.entries()) { assert.equal(by.reduce((x, y) => x + y), n); assert.ok(!i || n < list[i - 1][1]); } }
  assert.doesNotMatch(JSON.stringify(first.question), hidden);
  const passed = await h.post("pass", { roundId: round.roundId, seq: 1 }); assert.equal(passed.why, null);
  let now = passed; for (let seq = 2; !now.over; seq += 1) now = await h.post("answer", { roundId: round.roundId, seq, answer: now.question.mode === "multi" ? ["2p", "5p", "8p"] : "2p" });
  assert.ok(now.over.closed.every((x) => x.why && Object.keys(x.why.steps).length), "the passed one too");
  const several = now.over.closed.find((x) => x.question.mode === "multi"); assert.equal(several.why.worth.each.length, 3); assert.ok(several.why.worth.each.every(([, x]) => x >= 0) && several.why.worth.next[1] >= 0);
  const old = harness(many(40)), plain = await old.post("start", setup()); assert.equal((await old.post("answer", { roundId: plain.roundId, seq: 0, answer: "2m" })).why, null);
});

test("the evidence on the page: every option can be looked at, the tiles a clue speaks of light up, an earlier team is named, the end of the round says which clues it was lost on", async () => {
  const items = evidenced(Array.from({ length: 60 }, (_, n) => drawable("four", "open", n))), { page, press, find, settle } = await playing(items, "四选一"), { $, $$ } = page;
  assert.equal($$("#ask .grounds").length, 0);
  await press($$("#ask .opt")[2]); await press(find(/开牌/));
  const box = $("#ask .grounds"), chips = () => $$("#ask .grounds .look"); assert.ok(box); assert.equal(chips().length, 4); assert.equal(chips()[0].classList.contains("is-on"), true); assert.match(chips()[0].textContent, /机器队/);
  assert.equal($$("#ask .clue").length, 3); assert.match($$("#ask .clue")[0].textContent, /真实对局里，对着听牌的副露家，这一类牌（无筋的[一二三四]、[六七八九]）一共 [\d.]+ (万)?次，打出去会铳的 [\d.]+ (万)?次/); assert.match($$("#ask .clue")[1].textContent, /加上这一条，同一档的有 \d+ 次，打出去会铳的 \d+ 次/); assert.match($("#ask .team-says").textContent, /照“只有这张是铳牌、另外三张都不是”来比，\S+占 \d+%。机器队（旧版）把整条牌河连起来看\d+%/);
  await press(chips()[1]); assert.equal(chips()[1].classList.contains("is-on"), true); assert.equal($$("#ask .look.is-on").length, 1);
  await press($$("#ask .keys li")[0]); assert.equal($$(".scene .is-key").length, 1); assert.equal($$("#ask .keys li").length, 1); assert.match($("#ask .keys").textContent, /影响最大的一张.*现在是 \d+%.*第 1 张，手切。换成一张没用的字牌，大约 \d+%（[高低] \d+ 个百分点）；牌不换，只当它是摸切，大约 \d+%（[高低] \d+ 个百分点）。/); // both ways of changing one tile stand on one line, or they would seem to contradict each other
  assert.doesNotMatch($("#ask").textContent, /undefined|NaN/); assert.match($("#ask .verdict").textContent, /机器队（旧版）/);
  while (!find(/看结果/)) { await press(find(/下一题/)); await press($$("#ask .opt")[2]); await press(find(/开牌/)); }
  await press(find(/看结果/)); await settle(); const lost = $("#result .lessons"); assert.ok(lost); assert.match(lost.textContent, /差在哪几类线索.*第 \d+ 题/); { const said = Number(/偏向另一个的，(\d+) 题/.exec(lost.textContent)[1]), listed = $$("#result .lessons .to-item").length; assert.ok(/题数最多的 5 类/.test(lost.textContent) ? listed < said : listed === said, lost.textContent); } // as many as it says, or it says that only the largest kinds are listed await press(lost.querySelector(".to-item")); assert.ok($("#ask .grounds"));
});

test("no looking things up: with a round open there is no table of clues and no evidence under earlier questions, on no account of the same person; the table is no file of the site", async () => {
  const items = evidenced(Array.from({ length: 120 }, (_, n) => drawable("four", "open", n))), h = harness(items), whole = JSON.parse(read("../src/arena-clues.json")), begin = () => h.post("start", setup({ rooms: ["j", "t"], passes: false }));
  for (const file of fs.readdirSync(new URL("../public/", import.meta.url))) if (/\.(js|html|css|json)$/.test(file)) assert.ok(!read(`../public/${file}`).includes('"clues":['), file);
  assert.deepEqual((await h.get("clues")).table, whole); // nobody is playing
  const round = await begin(), first = await h.post("answer", { roundId: round.roundId, seq: 0, answer: "7s" }); assert.ok(first.why.steps); // it comes with the answer itself
  const shut = async () => { const x = await h.get("clues"); assert.equal(x.table, undefined); return x.locked; }, bare = (list) => { assert.ok(list.length); for (const x of list) assert.deepEqual([x.why, x.later, Boolean(x.truth), Boolean(x.chances)], [null, true, true, true]); };
  assert.equal(await shut(), "you"); bare((await h.get("status")).unfinished.closed); bare((await begin()).closed); // reloaded, or started again: the answers are there, what they rest on is not
  let now = first; for (let seq = 1; !now.over; seq += 1) now = await h.post("answer", { roundId: round.roundId, seq, answer: "7s" });
  assert.ok(now.over.closed.every((x) => x.why && !x.later)); assert.deepEqual((await h.get("clues")).table, whole);
  const old = async () => (await h.get(`round?id=${round.roundId}`)).over.closed; assert.ok((await old()).every((x) => x.why && !x.later));
  const second = await begin(); bare(await old()); assert.equal(await shut(), "you"); // an earlier round says nothing either while this one is open
  // the same phone at the same address under another name; then somebody else there
  h.db.prepare("INSERT INTO identity_cluster_members VALUES ('u1', 'c', 1), ('u1-again', 'c', 1)").run();
  h.who = "u1-again"; assert.equal(await shut(), "other"); h.who = "stranger"; assert.deepEqual((await h.get("clues")).table, whole);
  h.who = "private-window"; h.born = new Date(h.clock).toISOString(); assert.equal(await shut(), "new"); h.at = "elsewhere"; assert.deepEqual((await h.get("clues")).table, whole); h.at = "10.0.0.1"; h.clock += 61000; assert.deepEqual((await h.get("clues")).table, whole); h.born = undefined; // came in just now while somebody at this address plays: a minute, until the site knows whether it is he
  h.who = "u1-again"; h.clock += 61 * 60000; assert.deepEqual((await h.get("clues")).table, whole); // a round somebody walked away from shuts nobody else out
  h.who = "u1"; assert.equal(await shut(), "you"); // but himself, for as long as it is open
  await h.post("resign", { roundId: second.roundId }); assert.deepEqual((await h.get("clues")).table, whole); assert.ok((await old()).every((x) => x.why && !x.later));
});

test("no looking things up, on the page: the table opens only between rounds and shows every number then; the evidence of earlier questions folds up while one waits for its answer, in every window", async () => {
  const items = evidenced(Array.from({ length: 60 }, (_, n) => drawable("four", "open", n))), { page, press, find, settle } = await playing(items, "四选一"), { $, $$ } = page, K = JSON.parse(read("../src/arena-clues.json")), tab = () => press($$("#tabs button").find((x) => x.textContent === "线索表")), cells = () => $$("#duel .cell");
  const grounds = () => $("#ask .grounds")?.textContent || "", reply = async () => { await press($$("#ask .opt")[2]); await press(find(/开牌/)); };
  await reply(); assert.match(grounds(), /真实对局里，对着听牌的副露家，这一类牌（.+?）一共/); await press(find(/下一题/)); assert.equal(grounds(), "");
  await press(cells()[0]); assert.match(grounds(), /^依据桌上还有一题没答，依据先收起来/); assert.equal($$("#ask .clue").length, 0); assert.ok($("#ask .verdict")); // the answer stays
  await press(find(/下一题/)); await reply(); await press(cells()[0]); assert.match(grounds(), /真实对局里，对着听牌的副露家，这一类牌（.+?）一共/); // nothing on the table
  await tab(); assert.match($("#clues").textContent, /^打完这一轮再看线索表.*回去接着打/); assert.doesNotMatch($("#clues").textContent, /\d%/); await press($("#clues button")); assert.equal($("#clues").textContent, ""); assert.equal($("#unfinished").hidden, false);
  await press($$("#unfinished button")[0]); await press(cells()[0]); assert.match(grounds(), /^依据桌上还有一题没答/); await press(find(/下一题/)); await press(find(/下一题/)); await reply(); await press(cells()[0]); assert.match(grounds(), /^依据打完这一轮再看依据/); // came back: the server keeps them
  await press(cells()[2]); while (!find(/看结果/)) { await press(find(/下一题/)); await reply(); }
  await press(find(/看结果/)); await press($$("#result .to-item")[0]); assert.match(grounds(), /真实对局里，对着听牌的副露家，这一类牌（.+?）一共/);
  const said = (on) => { for (const run of page.loud.storage) run({ key: "arena-busy", newValue: JSON.stringify({ id: "another", on }) }); }; // the same browser, another window
  said(true); await settle(); assert.match(grounds(), /^依据您有一轮正在打/); said(false); await settle(); assert.match(grounds(), /真实对局里，对着听牌的副露家，这一类牌（.+?）一共/);
  await tab(); const text = $("#clues").textContent; assert.doesNotMatch(text, /undefined|NaN|null/);
  for (const side of ["riichi", "open"]) { for (const x of K[side].base) assert.ok(text.includes(`${x.rate.toFixed(1)}%`), x.name); for (const x of K[side].live) assert.ok(text.includes(x.name + x.rates.map((n) => `${n.toFixed(1)}%`).join("")), x.name); for (const x of K[side].clues) { assert.ok(text.includes(x.name), x.name); assert.ok(x.on >= 0 && x.off > 0 && x.err < 0.6 && x.n > 1000, x.name); } }
  assert.equal($$("#clues .clue-list li").length, K.riichi.clues.length + K.open.clues.length); assert.equal($$("#clues .clue-table").length, 5); assert.ok(text.includes(`最近一张就是手切的 ${Math.round(K.tenpai.both[0][3][0])}% 听牌，又摸切 5 张以上的 ${Math.round(K.tenpai.both[0][3][5])}%`)); // kinds of tile side by side, for a riichi and for an open hand
  await press($$("#tabs button").find((x) => x.textContent === "规则")); assert.equal($("#clues").textContent, ""); // gone from the page as soon as he looks elsewhere
});

test("while he is answering the page keeps the machine team's score to itself: no tally, no marks, no lead, no account; all of it once the round is over", async () => {
  for (const [form, mode, words] of [["四选一", "four", /^对了\d+题$/], ["一点读", "multi", /^得了\d+分$/]]) {
    const { page, press, find, settle } = await playing(Array.from({ length: 60 }, (_, n) => drawable(mode, "open", n)), form), { $, $$ } = page;
    const reply = async () => { await press(mode === "four" ? $$("#ask .opt")[2] : $$("#ask .pk")[10]); await press(find(/开牌/)); }, ladderText = () => $$("#ask .ladder").concat($$("#ask .score-of")).map((x) => x.textContent).join(" ");
    const quiet = () => {
      assert.match($("#duel .tally").textContent, words); assert.equal($("#duel .machine").textContent, "机器队打完再比"); assert.equal($$("#duel .machine .pip").length, 0);
      assert.ok($$("#duel .cell").every((x) => x.kids.length <= 1)); assert.doesNotMatch($("#duel").textContent + ladderText(), /总账|落后|领先|离榜首|您比它|它得分/);
    };
    quiet(); await reply(); quiet();
    const machine = $$("#ask .verdict div").find((x) => x.textContent.startsWith("机器队")); assert.match(machine.textContent, /对了|错了|全中了|中了一部分|没中/); assert.doesNotMatch(machine.textContent, /\d 分/);
    await press(find(/下一题/)); quiet();
    await press($("#duel .leave")); await settle(); assert.match($("#unfinished").textContent, /答了 1 \/ \d+ 题。退出/); assert.doesNotMatch($("#unfinished").textContent, /\d+ 比 \d+/); await press($$("#unfinished button")[0]);
    await reply(); while (!find(/看结果/)) { quiet(); await press(find(/下一题/)); await reply(); }
    assert.match($("#duel .tally").textContent, /^[\d.]+比[\d.]+$/); assert.ok($$("#duel .machine .pip").length >= 10); assert.match($("#ask .score-of .notes").textContent, /总账：/); // the last answer ends the round
    await press(find(/看结果/)); assert.match($("#result .final .big").textContent, /^[\d.]+比[\d.]+$/);
  }
});

test("whatever compares two chances goes by the figures on the page: a tie is a tie, equal figures are never called higher, and the same two figures are always put the same way", async () => {
  const seen = async (p, right = "6z") => { // he picks the first option, the machine team the second
    const items = evidenced(Array.from({ length: 40 }, (_, n) => { const x = drawable("four", "open", n); x.a.machine = "7s"; x.a.right = right; x.a.ron = { 3: [right] }; x.k.p = p; x.k.high = Math.max(...p); return x; })), b = await playing(items, "四选一");
    await b.press(b.$$("#ask .opt")[0]); await b.press(b.find(/开牌/)); return { gap: b.$("#ask .gap-of p").textContent, judge: b.$("#ask .judge").textContent, brief: b.$("#ask .ladder").textContent, why: b.$("#ask .why").textContent };
  };
  const tie = await seen([0.4, 0.4, 0.1, 0.1]); assert.match(tie.gap, /；机器队觉得一样大，选哪一个都是最好的。/); assert.match(tie.judge, /^照机器队估的，您选的 [1-9][万筒索] 和它选的机会一样大。您和机器队都没中。$/); assert.match(tie.brief, /选了机会最大的，没中/); assert.match(tie.why, /选了机会最大的，“选得好不好”这一份拿满/); assert.doesNotMatch(tie.gap, /看才分出来|机器队[^。]*高/);
  const equal = await seen([0.399, 0.401, 0.1, 0.1]); assert.match(equal.gap, /机器队也?觉得差不多，7索 只高不到 1 个百分点。/); assert.match(equal.judge, /^照机器队估的，您选的 \S+ 和机会最大的差不多，只低不到 1 个百分点。您和机器队都没中。$/); assert.match(equal.why, /最大的和您选的都写着 40%，差不到 1 个百分点。/); assert.doesNotMatch(equal.gap + equal.judge + equal.brief, /一样大|机器队也?偏向/);
  const near = await seen([0.38, 0.41, 0.11, 0.1]); assert.match(near.gap, /机器队也?觉得差不多，7索 只高 3 个百分点。/); assert.match(near.judge, /^照机器队估的，您选的 \S+ 和机会最大的差不多，只低 3 个百分点。/); assert.match(near.brief, /和机会最大的差不多，没中/);
  for (const p of [[0.374, 0.405, 0.121, 0.1], [0.366, 0.414, 0.12, 0.1]]) { const far = await seen(p); assert.match(far.gap, /机器队也?偏向 7索，高 4 个百分点/); assert.match(far.judge, /^照机器队估的，您选的 \S+ 比机会最大的低 4 个百分点。您和机器队都没中。$/); assert.match(far.brief, /您选的比机会最大的低 4 个百分点，没中/); assert.match(far.why, /机器队估的，最大的有 41%，您选的 37%，差 4 个百分点。“选得好不好”这一份看的就是差多少，差得越多越低。/); } // 37 and 41 on the page both times, 3.1 and 4.8 apart before rounding
  const won = await seen([0.02, 0.6, 0.2, 0.18], "2p"); assert.match(won.judge, /^您选的 [1-9][万筒索]，机器队只估 2%。您中了，机器队没中。$/); assert.match(won.brief, /您选的，机器队只估 2%，中了/); assert.match(won.why, /中了，就按选得最好算，两份都拿满/); // it deals in: nobody may still call it next to impossible
});

test("the evidence: whatever a sentence narrows down further than the count did, the class that was counted stands next to the count", () => {
  // adding a clue that the sentence before already implied may not make the count drop without a word: the class is wider than the sentence, and is written out
  const q = turns(["3p", "9m<5z", "8m", "2s", "8s", "3p", "4p", "6z", "7z", "1z"]), f = why.facts(q, "5p");
  assert.equal(f.cls.band, "无筋的五"); assert.equal(why.facts(q, "6p").cls.band, "半筋的四、六，不分筋是谁打过的"); assert.equal(why.facts(q, "9s").cls.band, "无筋的一、九"); assert.match(why.facts(q, "2z").cls.band, /^(役牌|客风)$/);
  assert.equal(f.broke2.band, "有一张在前五张里打过就算；另一边打没打过，不分"); assert.equal(f.broke.band, "另一边打没打过，不分"); assert.equal(why.facts(q, "4s").span.band, "没有两头都打过"); // none of the pair on that side was thrown: the sentence says all there is
  assert.equal(f.cut1.say, "不算吃碰以后马上打的，他最后一张手切是字牌（东）"); assert.equal(why.facts(q, "2z").cut2.say, "不算吃碰以后马上打的，他倒数第二张手切是字牌（中）"); // any honour counts as the same
  assert.equal(why.facts(turns(["3p", "9m<5z", "8m", "2s", "1z", "4p"]), "2z").cut1.say, "不算吃碰以后马上打的，他最后一张手切是数牌（4筒）"); assert.equal(why.facts(turns(["3p", "9m<5z", "8m", "2s", "1z", "4m"]), "5p").cut1.say, "不算吃碰以后马上打的，他最后一张手切在别的花色（4万）");
  const fresh = why.facts({ ...turns(["3p", "8m", "2s", "1z<5z"]), mode: "ready" }, ""); assert.equal(fresh.kind1.say, "他最后一张手切是 东（他的役牌）"); assert.equal(fresh.kind1.note, "那一张是吃碰以后马上打的，也算手切；平常的手切同样在这一档里。"); assert.equal(fresh.still.say, "他最近打的一张是手切"); assert.equal(fresh.still.note, fresh.kind1.note); assert.equal(fresh.since.say, "他刚吃碰过，那以后只打了 1 张");
  const price = why.facts({ ...turns(["3p", "8m", "2s", "1z<5z"]), mode: "value", tile: "2p", options: ["1000"] }, ""); assert.equal(price.base.say, "子家，照看得见的先算 1 翻"); assert.equal(price.base.note, "这一题：碰出来的役牌 1 翻，副露和打出去的这张里没有宝牌、赤牌。"); assert.match(price.base.band, /^只看翻数，不分是役牌还是宝牌来的/); /* a hand without the pon counts as one han too, and is in the same class */ assert.equal(price.yk.say, "碰出来的役牌有 1 翻");
});

test("the reasons why a tile can win for nobody name every way of waiting on it: the run, and the last copy", () => {
  // his 4p has passed, all four 2m are in sight; what is left of 1p and 1m is one copy each
  const base = turns(["4p", "9m", "8m", "2s", "8s", "3s", "6z", "7z", "1z"], { "0 1": "1p", "0 2": "2m", "2 2": "2m", "3 2": "2m", "0 3": "2m", "2 3": "1m", "3 3": "1m", "0 4": "1m", "2 4": "3z", "3 4": "3z", "0 5": "3z" }, { hand: ["1p", "1p", "4s", "5s", "9s", "7p", "7p", "9p", "9p", "3s", "3s", "7s", "7s"] });
  assert.equal(why.deadSay(base, "1m"), "2万 四枚都见到了，搭子凑不出来，单骑又只剩这 1 枚，没有第二枚能打给他"); assert.equal(why.deadSay(base, "3z"), "只剩 1 枚没见到，他拿去单骑，就没有第二枚能打给他");
});

test("what is said of one side of a two-sided wait does not leave the other side to be guessed, and what he needs to win is told apart from what he may not win on", async () => {
  const quiet = why.facts(turns(["9m", "1z<5z", "8m", "2s", "8s", "9s", "7m", "6z"]), "5p"); assert.equal(quiet.broke2.say, "两面听它，两边要的 3筒、4筒、6筒、7筒，他都没打过"); assert.equal(quiet.broke2.band, ""); assert.equal(quiet.broke.band, "另一边打没打过，不分"); // neither side touched: all four are named
  const both = why.facts(turns(["3p", "9m<5z", "8m", "7p", "2s", "8s", "9s", "7m", "6z", "1z"]), "5p"); assert.match(both.broke.band, /另一边也打过$/); assert.match(both.broke2.band, /另一边打没打过，不分$/);
  // with a pon of a yaku tile he wins on anything; with melds from 2 to 8 only, a 1 or a 9 needs something else
  assert.equal(why.standing(spot()), 1); const pon = (tile) => spot({ ev: spot().ev.map((e) => (e[2] === "5z" ? (e[0] === "p" ? ["p", 1, tile, [tile, tile], 2] : [e[0], e[1], tile, e[3]]) : e)) }); assert.equal(why.standing(pon("5s")), 2); assert.equal(why.standing(pon("9s")), 3);
  // a tile he can wait on only without a yaku, or in furiten
  const q = pon("9s"); assert.equal(why.whyDead(q, "3s"), "yaku"); assert.equal(why.deadSay(q, "3s"), "配得出来的听法，不是振听就是没有役");
});

test("on the last tile of the wall the page says why a hand without a yaku may win", async () => {
  const last = (n) => { const x = drawable("four", "open", n), draws = x.q.ev.filter((e) => e[0] === "t").length; x.q.ev = [...x.q.ev.slice(0, -1), ...Array.from({ length: 70 - draws }, () => ["t", 2]), x.q.ev.at(-1)]; return x; };
  for (const [make, said] of [[last, true], [(n) => drawable("four", "open", n), false]]) { const { page, press, find } = await playing(Array.from({ length: 40 }, (_, n) => make(n)), "四选一"); await press(page.$$("#ask .opt")[0]); await press(find(/开牌/)); assert.equal(/牌山摸完了，您打的是最后一张：河底也算役，他别的役都没有也和得了。/.test(page.$("#ask").textContent), said); }
});

test("the evidence on a riichi stops at the tile he declared with: what he draws and throws afterwards is neither spoken of nor lit", () => {
  const q = turns(["3p", "9m", "8m", "2s", "2z", "8p", "1z", "9s", "7m", "6z!", "8p*", "3p*"]), eight = thrown(q, 1, "8p", 6), three = thrown(q, 1, "3p", 1);
  const f = why.facts(q, "6p"); assert.equal(f.broke.say, "两面听它，手里要有 7筒、8筒，8筒 他第五张以后、宣言牌以前打过，7筒 宣言牌以前没打过"); assert.deepEqual(f.broke.on, [eight]);
  const held = (tile) => why.facts({ ...q, mode: "held" }, tile); assert.equal(held("8p").same.say, "他第五张以后、宣言牌以前打过 8筒"); assert.deepEqual(held("8p").same.on, [eight]); assert.equal(held("3p").same.say, "他前五张里打过 3筒"); assert.deepEqual(held("3p").same.on, [three]); assert.deepEqual(held("9p").beside.on, [eight]);
  const span = why.facts(q, "4p").span; assert.equal(span.say, "3筒、8筒 宣言牌以前他都打过，中间正好夹着 4-7筒"); assert.deepEqual(span.on, [three, eight]);
  assert.equal(f.cls.say, "半筋的 6筒（3筒 他打过）"); assert.deepEqual(f.cls.on, [three, thrown(q, 1, "3p", 12)]); // his own tile is safe whenever he threw it: here the later one counts as well
  const open = why.facts(turns(["3p", "9m<5z", "8m", "2s", "2z", "8p", "1z", "9s", "7m", "6z"]), "6p").broke; assert.equal(open.say, "两面听它，手里要有 7筒、8筒，8筒 他第五张以后打过，7筒 没打过"); // an open hand: up to now, nothing to add
});

/* a page with evidence on it, one answer given, and a clue that lights tiles. On a phone the table and the clue are never on the screen together: view says which of the two is */
async function reading(phone) {
  const items = evidenced(Array.from({ length: 40 }, (_, n) => drawable("four", "open", n))), told = await playing(items, "四选一", { innerHeight: 810 }), { page, press, find } = told, { $, $$ } = page, scene = $(".scene"), went = [], lit = () => $$(".scene .is-key").length, view = { at: "clue" };
  const rows = () => $$("#ask .clue").concat($$("#ask .keys li")), bar = () => $("#seekText").textContent, seek = async (n) => { $("#seek").value = n; $("#seek").fire("input"); };
  scene.getBoundingClientRect = () => (phone && view.at === "clue" ? { top: -1700, bottom: -1200 } : { top: 100, bottom: 600 }); scene.scrollIntoView = () => { went.push("table"); view.at = "table"; };
  const answer = async () => { await press($$("#ask .opt")[0]); await press(find(/开牌/)); if ($("#more").hidden) await press($("#moreBtn")); };
  /* the first clue that lights something, with the table at the last step */
  const speaking = async () => { for (let n = 0; n < $$("#ask .look").length; n += 1) { await press($$("#ask .look")[n]); for (const row of rows()) { row.getBoundingClientRect = () => (view.at === "clue" ? { top: 300, bottom: 360 } : { top: 2300, bottom: 2360 }); row.scrollIntoView = () => { went.push("clue"); view.at = "clue"; }; await press(row); if (lit()) return row; } } throw new Error("no clue lights anything"); };
  await answer(); return { ...told, $, $$, went, lit, rows, bar, seek, answer, speaking, view };
}

test("a clue lights tiles that can be seen: with the table far above on a phone, or stopped at an earlier step, it offers the way there and back", async () => {
  const { $, $$, press, find, went, lit, bar, seek, speaking, view } = await reading(true), row = await speaking(), words = () => $$("#ask .to-table").map((x) => x.textContent);
  assert.deepEqual(words(), ["去上面的牌桌看 ↑"]); await press($("#ask .to-table")); assert.deepEqual(went, ["table"]); assert.ok(lit() > 0); await press($("#wayBack")); assert.deepEqual(went, ["table", "clue"]); assert.equal($("#wayBack"), null); assert.deepEqual(words(), ["去上面的牌桌看 ↑"]); // and he may go again
  await seek(1); assert.equal(lit(), 0); assert.deepEqual(words(), ["牌桌停在第 1 步，后面的还没打出来。回到最后一步看"]); await press($("#ask .to-table")); assert.equal(view.at, "table"); assert.ok(lit() > 0); assert.equal(bar(), "回到第 1 步"); assert.ok($("#wayBack"));
  await press($("#seekText button")); assert.equal(Number($("#seek").value), 1); assert.match(bar(), /^第 1 \/ \d+ 步$/); assert.equal(lit(), 0); assert.deepEqual(words(), []); await press($("#wayBack")); assert.equal(view.at, "clue"); // back at the step, and from there back at the clue
  await press(row); await press($("#ask .to-table")); assert.ok($("#wayBack")); await press($("#moreBtn")); assert.equal($("#wayBack"), null); assert.equal(lit(), 0); await press($("#moreBtn")); assert.deepEqual(words(), []); // nothing to go back to once the evidence is folded away
  view.at = "clue"; await press(await speaking()); await press($("#ask .to-table")); assert.ok($("#wayBack")); await press(find(/下一题/)); assert.equal($("#wayBack"), null); assert.equal(bar(), "现在"); assert.equal(lit(), 0); // gone with the question
});

test("the way back to the step he had stopped at follows the table: it never names a step he has left, and it stays until he goes back, moves the table or turns the page", async () => {
  const { $, $$, press, find, lit, rows, bar, seek, answer, speaking } = await reading(false), row = await speaking(), words = () => $$("#ask .to-table").map((x) => x.textContent), all = lit(), last = Number($("#seek").max);
  assert.deepEqual(words(), []); // the table is in sight and the tiles are on it: nothing to add
  await seek(1); assert.match(words()[0], /^牌桌停在第 1 步/); await seek(2); assert.match(words()[0], /^牌桌停在第 2 步/); await press($("#ask .to-table")); // moved between the offer and taking it up: the step he left is 2
  assert.equal(bar(), "回到第 2 步"); assert.deepEqual(words(), ["看完了，牌桌回到第 2 步"]); assert.equal(lit(), all);
  await press($$("#ask .look")[1]); assert.equal(bar(), "回到第 2 步"); assert.deepEqual(words(), []); await press($("#showCalled")); $("#showCalled").checked = true; $("#showCalled").fire("change"); assert.equal(bar(), "回到第 2 步"); // another option, another way of showing the table
  await press(rows()[0]); assert.deepEqual(words(), ["看完了，牌桌回到第 2 步"]); await press($("#ask .to-table")); assert.equal(Number($("#seek").value), 2); assert.match(bar(), /^第 2 \/ /); assert.deepEqual(words(), []);
  await seek(last); const again = await speaking(); await seek(1); await press(again); await press($("#ask .to-table")); await press($("#back")); assert.match(bar(), new RegExp(`^第 ${last - 1} / ${last} 步$`)); assert.ok(!words().some((x) => /回到第/.test(x))); // moved by hand: that is where he is now
  await seek(1); await press(again); assert.match(words()[0], /^牌桌停在第 1 步/); await seek(last); assert.deepEqual(words(), []); assert.ok(lit() > 0); // the tiles have come: nothing to jump to, and they are lit
  await seek(1); await press($("#ask .to-table")); assert.equal(bar(), "回到第 1 步"); await press(find(/下一题/)); assert.equal(bar(), "现在"); await answer(); await press($$("#duel .cell")[0]); assert.equal(bar(), "现在"); // another question, and the first one again
});

test("a thousand steps at random over the replay and the evidence: what the buttons say is where the table is, and what is lit is what was asked for", async () => {
  for (const phone of [false, true]) {
    const { $, $$, press, find, lit, rows, bar, seek, answer, view } = await reading(phone), last = () => Number($("#seek").max), now = () => Number($("#seek").value); let state = 7919, paused = null, asked = null; const dice = (n) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % n; }, seen = {};
    const place = () => { for (const row of rows()) { row.getBoundingClientRect = () => (view.at === "clue" ? { top: 300, bottom: 360 } : { top: 2300, bottom: 2360 }); row.scrollIntoView = () => { view.at = "clue"; }; } };
    const ACTS = {
      clue: async () => { place(); const list = rows(); if (!list.length) return; view.at = "clue"; asked = list[dice(list.length)]; await press(asked); },
      jump: async () => { const go = $$("#ask .to-table").find((x) => /最后一步看|去上面/.test(x.textContent)); if (!go) return; if (/最后一步/.test(go.textContent)) paused = now(); await press(go); },
      back: async () => { const go = dice(2) ? $("#seekText button") : $("#ask .to-table.back"); if (!go) return; const want = paused; await press(go); assert.equal(now(), want); paused = null; asked = null; },
      way: async () => { const go = $("#wayBack"); if (!go) return; assert.ok(asked || paused === null); await press(go); assert.equal(view.at, "clue"); assert.equal($("#wayBack"), null); },
      seek: async () => { await seek(dice(last() + 1)); paused = null; }, step: async () => { await press($(dice(2) ? "#back" : "#forth")); paused = null; },
      look: async () => { const list = $$("#ask .look"); if (!list.length) return; await press(list[dice(list.length)]); asked = null; }, called: async () => { $("#showCalled").checked = !$("#showCalled").checked; $("#showCalled").fire("change"); },
      fold: async () => { await press($("#moreBtn")); await press($("#moreBtn")); asked = null; }, next: async () => { if (dice(12) || !find(/下一题/)) return; await press(find(/下一题/)); await answer(); paused = null; asked = null; view.at = "clue"; },
    }, names = Object.keys(ACTS);
    for (let n = 0; n < 500; n += 1) {
      const act = names[dice(names.length)], before = `${phone ? "phone" : "desk"} ${n} ${act}`; await ACTS[act](); seen[act] = (seen[act] || 0) + 1;
      const words = $$("#ask .to-table").map((x) => x.textContent), way = $("#wayBack");
      assert.equal(bar(), paused !== null ? `回到第 ${paused} 步` : now() === last() ? "现在" : `第 ${now()} / ${last()} 步`, before); if (paused !== null) assert.equal(now(), last(), before); // while there is a step to go back to, the table stands at the last one
      for (const x of words) { const stop = /^牌桌停在第 (\d+) 步/.exec(x), home = /^看完了，牌桌回到第 (\d+) 步$/.exec(x); assert.ok(stop ? Number(stop[1]) === now() && now() < last() : home ? Number(home[1]) === paused : phone && x === "去上面的牌桌看 ↑", `${before} ${x}`); }
      assert.ok(words.length < 3 && (asked || !words.length) && $$("#ask .to-table").every((x) => x.closest("li") === asked), before); assert.ok(!way || phone, before);
      if (!asked) assert.equal(lit(), 0, before); else if (now() === last()) { const count = lit(); glowCheck(asked, count, before); }
    }
    assert.ok(names.every((x) => seen[x] > 20), JSON.stringify(seen));
    /* what a clue lights at the last step is the same every time it is asked */
    function glowCheck(row, count, before) { row.count ??= count; assert.equal(count, row.count, before); }
  }
});

test("what is fixed to the screen stays on it: no screen of the arena keeps a transform once it has come up", () => {
  const css = read("../public/arena.css"), own = /@media \(prefers-reduced-motion: no-preference\) \{\s*@keyframes arena-in \{ from \{ opacity: 0; \} \}\s*\.arena-app \.screen\.is-active:not\(#testView\) \{ animation: arena-in [\d.]+s ease; \}\s*\}/; // the one of the site moves the screen and keeps hold of it: whatever is fixed inside would be fixed to the page instead, off the screen of a phone
  assert.match(css, own); assert.match(read("../public/styles.css"), /\.screen\.is-active:not\(#testView\) \{ animation: /); // the same selector and one class more: this is the one that counts
  for (const [, who, what] of css.matchAll(/(?:^|\n)\s*([^{}@\n]*(?:\.screen|\.shell|\.arena-shell|#play|#lobby|body|main)[^{}\n]*?) \{([^}]*)\}/g)) if (/(?:\.screen(?:\.is-active)?|-shell|#play|#lobby(?:\.is-active)?|body|main)$/.test(who.split(",").at(-1).trim())) assert.doesNotMatch(what, /transform|filter|perspective|will-change|contain/, who);
});

test("the start bar sits on the bottom of a phone screen for as long as there is a round to start, and the foot of the page is kept clear of it", async () => {
  const { page, press, settle } = await playing(Array.from({ length: 40 }, (_, n) => drawable("four", "open", n)), "四选一"), { $, $$ } = page, bar = () => $("body").classList.contains("start-bar");
  assert.equal(bar(), false); await press($("#duel .leave")); await settle(); assert.ok($("#lobby").classList.contains("is-active")); assert.equal($("#setupPanel").hidden, true); assert.equal(bar(), false); // a round is waiting: nothing to start
  const word = (text) => $$("#unfinished button").find((x) => x.textContent === text); await press(word("认输…")); await press(word("认输")); await settle(); assert.equal(bar(), false); await press($$("#result button").find((x) => /回大厅看排名/.test(x.textContent))); await settle(); assert.equal($("#setupPanel").hidden, false); assert.equal(bar(), true);
  await press($$("#tabs button").find((x) => x.textContent === "规则")); await settle(); assert.equal(bar(), false); // only the lobby has it
  const css = read("../public/arena.css"), narrow = css.slice(css.indexOf("@media (max-width: 900px) {")); assert.match(narrow, /\.go-row \{ position: fixed;[^}]*bottom: 0;/); assert.match(narrow, /\.start-bar \.site-foot \{ margin-bottom: calc\(1[34]\dpx \+ env\(safe-area-inset-bottom\)\); \}/);
});

test("what the table rules out is ruled out: the least he can pay counts a double wind twice, a meld kills a yaku, and the page says why instead of calling it bad luck", async () => {
  const west = (extra) => spot({ mode: "valuefill", options: undefined, tile: "2p", wind: 2, ...extra, ev: spot().ev.map((e) => (e[0] === "p" ? ["p", 1, "3z", ["3z", "3z"], 2] : e[2] === "5z" ? [e[0], e[1], "3z", e[3]] : e)) }); // west is his seat and the round: two han, and the tile asked about is the dora
  assert.deepEqual(why.least(west()), { points: 3900, han: 3, fu: 30, dealer: false }); assert.match(why.cannot(west(), "2000"), /至少 3 翻 30 符，子家最少付 3900 点/); assert.equal(why.cannot(west(), "3900"), "");
  assert.deepEqual(why.least(west({ wind: 0 })), { points: 2000, han: 2, fu: 30, dealer: false }); assert.equal(why.least(west({ oya: 1, wind: 0 })).points, 2000 * 1.5 - 100); // his own wind once; as the dealer, east is not west
  assert.deepEqual([why.legal(west(), "1500"), why.legal(west(), "1000"), why.legal(west({ oya: 1 }), "1500")], [false, true, true]);
  const { q } = drawable("yaku", "open", 1); assert.match(why.cannot(q, "toitoi"), /吃过牌，对对和做不成了/); assert.ok(why.cannot(q, "honroutou")); assert.deepEqual(["tanyao", "sanshoku", "none"].map((x) => why.cannot(q, x)), ["", "", ""]);
  const items = evidenced(Array.from({ length: 40 }, (_, n) => { const x = drawable("valuefill", "open", n); x.q.dora = "1p"; x.q.tile = "2p"; return x; })), { page, press, find } = await playing(items, "单项填空", {}, "读打点"), { $ } = page; // one han from the dora, one he needs to win at all
  await enter(page, press, "1000"); await press($("#ask .go")); assert.match($("#ask .ladder").textContent, /照牌理就不可能$/); assert.match($("#ask .score-of").textContent, /至少 2 翻 30 符，子家最少付 2000 点/); await press(find(/下一题/)); await enter(page, press, "1500"); await press($("#ask .go")); assert.match($("#ask .grounds").textContent, /那是亲家的点数，他是子家/);
});

test("the comparison takes nobody's side: both counts and both opinions, how each count came about, and what the counts hold against the machine team is not laid to the player", async () => {
  const items = evidenced(Array.from({ length: 40 }, (_, n) => { const x = drawable("four", "open", n); x.a.machine = "7s"; x.a.right = "2p"; x.a.ron = { 3: ["2p"] }; x.k.p = [0.2, 0.6, 0.1, 0.1]; x.k.high = 0.6; return x; })), { page, press, find } = await playing(items, "四选一"), { $, $$ } = page, box = () => $("#ask .gap-of").textContent; // counting favours the first option, the machine team the second
  const pick = async (n) => { await press($$("#ask .opt")[n]); await press(find(/开牌/)); };
  await pick(0); assert.match(box(), /^您选的 2筒，机器队选的 7索2筒7索数出来的（四个合起来 100%）\d+%\d+%机器队估的20%60%只比这两个，数出来的偏向您选的 2筒，高 \d+ 个百分点；机器队偏向 7索，高 40 个百分点，和数出来的相反。/); assert.match(box(), /2筒 是怎么数出来的起步 \d+%：.*7索 是怎么数出来的起步 \d+%：.*两个选项各挑各的线索来数，用到的不一定是同几条，一条接一条加/); assert.doesNotMatch(box(), /有利/); assert.match(box(), /全部加完，2筒 \d+%，7索 \d+%；再照“只有这张是铳牌、另外三张都不是”来比，就是上面的数。$/); assert.doesNotMatch(box(), /差不多/);
  await press(find(/下一题/)); await pick(2); assert.match(box(), /只比这两个，数出来的偏向 7索，高 \d+ 个百分点；机器队也偏向 7索，高 50 个百分点。数出来最大的是另外的 2筒，\d+%。.*7索 是怎么数出来的/); // that one is his to learn
  for (let n = 0; !find(/看结果/); n += 1) { await press(find(/下一题/)); await pick(n % 2 ? 2 : 3); }
  await press(find(/看结果/)); const text = $("#result .lessons").textContent; assert.match(text, /没中，数出来的和机器队又都偏向另一个的，\d+ 题/); assert.doesNotMatch(text, /第 1 题/); // he was right there
  const b = await playing(evidenced(Array.from({ length: 40 }, (_, n) => { const x = drawable("four", "open", n); x.a.machine = "7s"; x.a.right = "6z"; x.a.ron = { 3: ["6z"] }; x.k.p = [0.2, 0.6, 0.1, 0.1]; x.k.high = 0.6; return x; })), "四选一");
  for (let n = 0; ; n += 1) { await b.press(b.$$("#ask .opt")[n % 2 ? 2 : 0]); await b.press(b.find(/开牌/)); if (b.find(/看结果/)) break; await b.press(b.find(/下一题/)); }
  await b.press(b.find(/看结果/)); assert.match(b.$("#result .lessons").textContent, /第 1、3、5、.* 题，数出来的偏向您选的，和机器队相反，没有算进来/);
});

test("each option is counted along its own clues, so the page tells how each count came about and never says that a clue favours one of them", async () => {
  const nodes = [], add = (up, v, c) => { nodes.push([nodes.length + 1, up, v, c]); return nodes.length; }, at = (pool, name) => why.ORDER[pool].indexOf(name);
  const items = Array.from({ length: 40 }, (_, n) => { const x = drawable("four", "open", n); x.a.machine = "7s"; return x; });
  for (const { q, k } of items) { assert.equal(why.facts(q, "2p").still.l, why.facts(q, "7s").still.l); k.w = core.openOf(q).map((_, i) => (i ? add(0, 0, [1000, 800, 200]) : add(add(0, 0, [1000, 800, 200]), at("ron_open", "still"), [500, 300, 200]))); } // how many he has drawn and thrown since says as much about the one tile as about the other
  const { $, $$, press, find } = await playing(Object.assign(items, { why: nodes.slice() }), "四选一"); await press($$("#ask .opt")[0]); await press(find(/开牌/));
  assert.equal($$("#ask .pull").length, 2); assert.match($("#ask .gap-of").textContent, /2筒 是怎么数出来的起步 20%：[^→]+20% → 40%：[^→]+7索 是怎么数出来的起步 20%：[^→]+两个选项各挑各的线索来数，用到的不一定是同几条，一条接一条加。全部加完，2筒 40%，7索 20%；再照“只有这张是铳牌、另外三张都不是”来比，就是上面的数。$/);
  nodes.length = 0; const steps = Array.from({ length: 40 }, (_, n) => { const x = drawable("ready", "open", n); x.a.machine = "3"; x.a.right = "2"; x.k.w = [add(add(0, 0, [1000, 450, 300, 190, 60]), at("ready", "fan"), [500, 160, 150, 145, 45])]; return x; });
  const b = await playing(Object.assign(steps, { why: nodes }), "四选一", {}, "读听牌"); await b.press(b.$$("#ask .opt")[2]); await b.press(b.find(/开牌/)); const box = b.$("#ask .gap-of").textContent; // 6 to 9 and 19 to 29: both by half as much again
  assert.match(box, /两向听 是怎么数出来的起步 19%：[^→]+19% → 29%：[^→]+三向听以上 是怎么数出来的起步 6%：[^→]+6% → 9%：[^→]+两边数的是同几条线索，各看各的结果，一条接一条加。全部加完，两向听 29%，三向听以上 9%；再照这种题调一调，就是上面的数。$/); assert.doesNotMatch(box, /有利|占便宜/);
});

test("going back is one step up and never straight to the front page of the site: the page's own button and the back key of the browser alike", async () => {
  // a browser history of one tab: the page before this one, then this page
  let at = 1, popped = () => {}; const entries = [{ page: "front" }, { state: null }], history = { get state() { return entries[at].state; }, scrollRestoration: "auto", pushState: (state) => { entries.splice(at + 1); entries.push({ state }); at += 1; }, back: () => { setImmediate(() => { at -= 1; if (at > 0) popped(); }); } };
  const page = await playing(Array.from({ length: 80 }, (_, n) => drawable("four", "open", n)), "四选一", { history }), { $, $$, press, find, settle } = page; popped = () => page.page.loud.popstate.forEach((run) => run({}));
  const on = () => ["lobby", "rules", "record", "clues", "play", "result"].find((id) => $(`#${id}`).classList.contains("is-active")), link = () => $("#homeLink").textContent, key = async () => { history.back(); await settle(); await settle(); }, tab = (words) => press($$("#tabs button").find((x) => x.textContent === words)), reply = async () => { await press($$("#ask .opt")[2]); await press(find(/开牌/)); };
  let kept = 0; const click = async () => { const event = { preventDefault: () => { kept += 1; } }; for (const run of $("#homeLink").on.click) run(event); await settle(); };
  assert.equal(on(), "play"); assert.equal(at, 2); await reply(); await press(find(/下一题/)); await press($$("#duel .cell")[0]); assert.equal($("#duel .leave").textContent, "← 回到第 2 题"); // looking back at an earlier question: first to the one on the table
  await press($("#duel .leave")); assert.equal(on(), "play"); assert.equal($("#ask .verdict"), null); assert.equal($("#duel .leave").textContent, "← 回大厅"); await press($$("#duel .cell")[0]); await key(); assert.equal(on(), "play"); assert.equal($("#ask .verdict"), null);
  await key(); assert.equal(on(), "lobby"); assert.equal(at, 1); assert.equal(link(), "← 返回总览"); await click(); assert.equal(kept, 0); // from the lobby the link leads to the front page, as it says
  for (const words of ["规则", "线索表", "我的战绩"]) { await tab(words); await settle(); assert.notEqual(on(), "lobby"); assert.equal(at, 2); assert.equal(link(), "← 回大厅"); await click(); assert.equal(on(), "lobby"); await settle(); assert.equal(at, 1); await tab(words); await settle(); await key(); assert.equal(on(), "lobby"); assert.equal(at, 1); }
  await press($$("#unfinished button")[0]); await reply(); while (!find(/看结果/)) { await press(find(/下一题/)); await reply(); } await press(find(/看结果/)); assert.equal(on(), "result"); assert.equal(link(), "← 回大厅");
  await press($$(".review button")[0]); assert.equal($("#duel .leave").textContent, "← 回到结果"); await key(); assert.equal(on(), "result"); await key(); assert.equal(on(), "lobby"); assert.equal(at, 1);
  await tab("我的战绩"); await press($$(".rounds button")[0]); await settle(); assert.equal(on(), "result"); assert.equal(link(), "← 回到战绩"); await press($$(".review button")[1]); await key(); await key(); assert.equal(on(), "record"); await key(); assert.equal(on(), "lobby"); assert.equal(at, 1);
  await press($("#startBtn")); assert.equal($("#ready").hidden, false); await key(); assert.equal($("#ready").hidden, true); assert.equal(on(), "lobby"); assert.equal(at, 1); // the question before a round is a step of its own
  await key(); assert.equal(at, 0); // and only from the lobby does the back key leave
});

test("every visit starts with everything ticked: what somebody took out counts for this visit only, how many questions and whether to pass are remembered", async () => {
  const items = allKinds(), h = harness(items), store = new Map(), localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => { store.set(key, String(value)); } };
  h.db.exec("INSERT INTO identities (id, nickname, excluded_from_board) VALUES ('u1', NULL, 0)");
  store.set("arena-setup-4", JSON.stringify({ theme: "value", size: 20, passes: true, off: { value: { forms: ["four"] }, wall: { sits: ["riichi"] } }, shut: ["t"] })); // what an earlier version kept for good
  const visit = async () => { let pending = 0; const page = openPage(read("../public/arena.html"), { localStorage, fetch: async (url, options) => { pending += 1; try { const res = await h.call(options.method, url.slice("/api/arena/".length), options.body ? JSON.parse(options.body) : undefined); return { ok: res.status === 200, status: res.status, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } } }), settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setImmediate(r)); calm = pending ? 0 : calm + 1; } }; vm.createContext(page.window); for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(read(`../public/${file}`), page.window, { filename: file }); await settle(); return { ...page, press: async (el) => { assert.ok(el, "nothing to click"); el.click(); await settle(); } }; };
  const out = (p) => ["#formRow", "#sitRow", "#roomRow"].map((row) => p.$$(`${row} .tick`).filter((x) => !x.classList.contains("is-on")).length), card = (p, words) => p.$$(".play-card").find((x) => x.querySelector("b").textContent === words), chosen = (p) => p.$$(".play-card").filter((x) => x.classList.contains("is-on")).map((x) => x.querySelector("b").textContent);
  const a = await visit(); assert.deepEqual(chosen(a), ["综合"]); assert.deepEqual(out(a), [0, 0, 0]);
  for (const words of ["读铳牌", "读听牌", "读手役", "读手牌", "读山存量", "读打点"]) { await a.press(card(a, words)); assert.deepEqual(out(a), [0, 0, 0], words); }
  await a.press(a.$$("#formRow .tick")[0]); await a.press(a.$$("#roomRow .tick")[1]); await a.press(a.$$("#sizeRow button")[0]); assert.deepEqual(out(a), [1, 0, 1]); await a.press(card(a, "读手役")); assert.deepEqual(out(a), [0, 0, 1]); await a.press(card(a, "读打点")); assert.deepEqual(out(a), [1, 0, 1]); // for as long as the page is open
  const b = await visit(); assert.deepEqual(chosen(b), ["综合"]); assert.deepEqual(out(b), [0, 0, 0]); await b.press(card(b, "读打点")); assert.deepEqual(out(b), [0, 0, 0]); assert.ok(b.$$("#sizeRow button")[0].classList.contains("is-on")); // the next visit: everything again, ten questions as before
});

// ----- what the tiles settle is settled -----------------------------------------------------------
const settledBy = () => import(new URL("../../tools/able.mjs", import.meta.url));
// He has called four times: pon of the south wind (the round, not his seat), of 6s and of 2s, chi of 789s. One tile is left in his hand.
const four4 = (extra) => ({ ...spot(), wind: 1, oya: 3, dora: "9p", hand: ["1m", "1m", "4m", "5m", "9m", "2p", "3p", "7p", "8p", "1s", "3s", "9s", "7z"], options: undefined, mode: "valuefill", tile: "1z",
  ev: [["t", 0, "2z"], ["d", 0, "2z", 1], ["p", 1, "2z", ["2z", "2z"], 0], ["d", 1, "1m", 0], ["t", 2], ["d", 2, "6s", 0], ["p", 1, "6s", ["6s", "6s"], 2], ["d", 1, "9p", 0], ["t", 2], ["d", 2, "2s", 1], ["p", 1, "2s", ["2s", "2s"], 2], ["d", 1, "3m", 0], ["t", 2], ["d", 2, "5p", 1], ["t", 3], ["d", 3, "9m", 1], ["t", 0, "7s"], ["d", 0, "7s", 1], ["c", 1, "7s", ["8s", "9s"], 0], ["d", 1, "4p", 0], ["t", 2], ["d", 2, "3m", 1], ["t", 3], ["d", 3, "2p", 1], ["t", 0, "6p"]], ...extra });
// Four sets of simples and nothing else: only a simple gives him a yaku. The two he threw and the ones thrown since are out as well.
const plain = (extra) => four4({ mode: "single", tile: undefined, ev: [["t", 0, "8p"], ["d", 0, "8p", 1], ["p", 1, "8p", ["8p", "8p"], 0], ["d", 1, "6m", 0], ["t", 2], ["d", 2, "6s", 0], ["p", 1, "6s", ["6s", "6s"], 2], ["d", 1, "9p", 0], ["t", 2], ["d", 2, "2s", 1], ["t", 3], ["d", 3, "9m", 1], ["t", 0, "4s"], ["d", 0, "4s", 1], ["c", 1, "4s", ["3s", "0s"], 0], ["d", 1, "7m", 0], ["t", 2], ["d", 2, "2m", 0], ["t", 3], ["d", 3, "3m", 1], ["c", 0, "3m", ["4m", "5m"], 3], ["d", 0, "9s", 0], ["t", 1], ["d", 1, "8m", 1], ["t", 2], ["d", 2, "5p", 1], ["t", 3], ["d", 3, "4p", 1], ["t", 0, "7s"], ["d", 0, "7s", 1], ["c", 1, "7s", ["6s", "8s"], 0], ["d", 1, "1p", 0], ["t", 2], ["d", 2, "3z", 1], ["t", 3], ["d", 3, "3p", 1], ["t", 0, "6p"]], ...extra });

test("what the tiles settle is settled: his hand is laid out one by one, and what no hand gives is impossible", async () => {
  const able = await settledBy();
  assert.deepEqual(able.pays(four4()), [3900]); // the round wind and a half flush, thirty fu: the last tile can only be the other east
  assert.deepEqual(able.pays(four4({ tile: "7p" })), [1000]); // off the suit only the wind is left
  assert.deepEqual(able.pays(four4({ tile: "7z" })), [5200]); // a pair of dragons is two more fu, and that makes forty
  const can = able.rons(plain()); assert.ok(can.length > 5); assert.ok(can.every((t) => t[1] !== "z" && !["1", "9"].includes(t[0]))); for (const t of ["6m", "7m", "8m", "3p"]) assert.ok(!can.includes(t), t); // his own, and the one thrown after his last discard
  assert.deepEqual(able.groupsOf(plain({ mode: "multi" })).sort(), can.slice().sort()); // one tile in the hand waits for one tile
  // the last discard of a hand wins without any yaku
  const late = plain(); late.ev = Array.from({ length: 70 - late.ev.filter((e) => e[0] === "t").length }, () => ["t", 2]).concat(late.ev); assert.ok(able.rons(late).includes("1s") && able.rons(late).includes("7z"));
  // riichi: three of the four 1m are on the table and the last is the one that would be thrown, both 2m-3m sets are gone
  const reach = { ...spot({ sit: "riichi" }), hand: ["2m", "2m", "4m", "5m", "9m", "2p", "3p", "7p", "8p", "7z", "7z", "9s", "7z"], ev: [["t", 0, "7p"], ["d", 0, "9s", 0], ["t", 1], ["d", 1, "8p", 0], ["t", 2], ["d", 2, "2m", 0], ["t", 3], ["d", 3, "2m", 0], ["t", 0, "1m"], ["d", 0, "1m", 1], ["t", 1], ["d", 1, "9p", 0], ["t", 2], ["d", 2, "1m", 0], ["t", 3], ["d", 3, "1m", 0], ["t", 0, "2z"], ["d", 0, "4s", 0], ["t", 1], ["r", 1], ["d", 1, "9m", 0], ["a", 1], ["t", 2], ["d", 2, "6z", 1], ["t", 3], ["d", 3, "6z", 0], ["t", 0, "1z"]] };
  assert.ok(able.rons(reach).includes("1m")); reach.hand[4] = "7z"; /* thirteen orphans could still wait for it, until the last dragon is in the answerer's hand too */ const at = able.rons(reach); assert.ok(!at.includes("1m")); assert.ok(at.includes("3m") && at.includes("5p")); assert.notEqual(why.whyDead(reach, "1m"), "yaku"); assert.equal(why.whyDead(reach, "3m"), "yaku"); assert.equal(why.whyDead(plain(), "9m"), "yaku"); // the shape is there, the yaku is not
  // three calls, four tiles in his hand
  const third = (extra) => { const q = plain(extra), at = q.ev.findIndex((e) => e[0] === "t" && e[2] === "7s"); return { ...q, ev: [...q.ev.slice(0, at), ["t", 0, "6p"]] }; }, may = able.rons(third()), sets = able.groupsOf(third({ mode: "multi" }));
  assert.ok(may.includes("7p") && may.includes("1z") && !may.includes("8p") && !may.includes("5p")); // an east can go with a hidden dragon triplet; 8p would complete 7p-9p without a yaku
  assert.ok(sets.includes("7p") && sets.some((x) => x.includes(",")) && sets.every((x) => x.split(",").length < 4)); // four tiles cannot wait for more than three
});

test("an impossible option is told as such: ruled out before anything is read, counted out of the counts, and never put down to luck", async () => {
  // melds: 789m chi and pon of the red dragon. Everything under 1000 or over 8000 is made impossible by the bank here
  const item = () => { const x = drawable("valuefill", "open", 1), gone = ["1000", "12000", "16000", "24000", "3200"]; x.k.by = 2; x.k.p = AMOUNTS.map((v) => ({ 1300: 0.1, 1600: 0.05, 2000: 0.4, 2600: 0.1, 3900: 0.2, 5200: 0.05, 6400: 0.02, 7700: 0.03, 8000: 0.05 })[v] || 0); x.k.high = 0.4; x.a.machine = "2000"; x.a.right = "3900"; x.a.win = [["2p", ["断幺"], 3, 30, 3900]]; x.q.tile = "2p"; return { x, gone }; };
  const items = evidenced(Array.from({ length: 80 }, (_, n) => { const { x } = item(); x.q.id += `-${n}`; x.q.honba = n; return x; }));
  const page = await playing(items, "单项填空", {}, "读打点"), { $, press, find } = page, dial = async (value) => { for (const [k, unit] of [10000, 1000, 100].entries()) await press(page.$$("#ask .dk").find((x) => x.getAttribute("data-key") === String(k) + String(Math.floor(value / unit) % 10))); await press(find(/开牌/)); };
  await dial(12000); const say = $("#ask").textContent; assert.match(say, /照牌理就不可能，机会是 0/); assert.doesNotMatch(say, /手气/); assert.match(say, /最多也只到 8000 点/);
  assert.match(say, /先照牌理排除把他可能拿着的手牌全部列出来，这张打给他，最少 1300 点，最多 8000 点；常见的点数里，中间凑不出 3200 点。役满的不出题，没有算。/);
  await press(page.$$("#ask .look").find((x) => /12000/.test(x.textContent))); assert.match($("#ask .team-says").textContent, /照牌理就不可能：.*最多也只到 8000 点。上面数到的，是同一档的别的手牌，他这一手配不出来。/);
  await press(page.$$("#ask .look").find((x) => /3900/.test(x.textContent))); assert.match($("#ask .team-says").textContent, /去掉照牌理不可能的点数，剩下的折成 100%，3900 点占 \d+%/);
  // the shares themselves
  const q = items[0].q, row = [0, 1400, ...Array(14).fill(100)], all = why.shares(q, core.PRICES, () => row, 2), left = why.shares(q, core.PRICES, () => row, 2, (v) => Number(v) > 8000); const total = (list) => list.reduce((x, y) => x + y, 0); assert.ok(Math.abs(total(all) - 1) < 1e-9 && Math.abs(total(left) - 1) < 1e-9); assert.equal(left[core.PRICES.indexOf("12000")], 0); assert.ok(left[core.PRICES.indexOf("2000")] > all[core.PRICES.indexOf("2000")]);
  // only the second team's questions carry the list: what was told before stays as it was
  const k = items[0].k; assert.ok(core.chancesOf(q, k, []).none.includes("12000")); assert.equal("none" in core.chancesOf(q, { ...k, by: undefined }, []), false);
  // three calls leave four tiles: three steps away is impossible
  const three = { ...drawable("ready", "open", 0).q }; three.ev = [...three.ev.slice(0, 8), ["t", 0, "2z"], ["d", 0, "5p", 0], ["p", 3, "5p", ["5p", "5p"], 0], ["d", 3, "1z", 0], ["t", 0, "3z"], ["d", 0, "3z", 1], ["p", 3, "3z", ["3z", "3z"], 0], ["d", 3, "8s", 0], ["t", 0, "9p"]]; assert.match(why.cannot(three, "3"), /手里只剩四张，最多差两步/); assert.equal(why.cannot(three, "2"), ""); assert.equal(why.cannot(drawable("ready", "open", 0).q, "3"), "");
});
// pon of the red dragon, chi of 678p and of 34 and the red five of souzu. Four tiles are left in his hand
const calls = [["t", 0, "7z"], ["d", 0, "7z", 1], ["p", 1, "7z", ["7z", "7z"], 0], ["d", 1, "9m", 0], ["t", 2], ["d", 2, "2z", 1], ["t", 3], ["d", 3, "9s", 1], ["t", 0, "7p"], ["d", 0, "7p", 1], ["c", 1, "7p", ["6p", "8p"], 0], ["d", 1, "9p", 0], ["t", 2], ["d", 2, "3z", 1], ["t", 3], ["d", 3, "4z", 1], ["t", 0, "3s"], ["d", 0, "3s", 1], ["c", 1, "3s", ["4s", "0s"], 0], ["d", 1, "1s", 0], ["t", 2]];
const mine = { ...spot(), dora: "1z", options: undefined, mode: "valuefill", tile: "4p", hand: ["4p", "4p", "4p", "5m", "9m", "2p", "3p", "9p", "9s", "1s", "3s", "9s", "6z"], ev: [...calls, ["d", 2, "2m", 1], ["t", 3], ["d", 3, "3p", 1], ["t", 0, "6m"]] };
const drawn = { ...mine, hand: ["5m", "9m", "2p", "3p", "9p", "9s", "1s", "3s", "9s", "6z", "6z", "2s", "2s"], ev: [...calls, ["d", 2, "4p", 1], ["t", 3], ["d", 3, "4p", 1], ["t", 0, "4p"], ["d", 0, "4p", 1], ["t", 1], ["d", 1, "8m", 1], ["t", 2], ["d", 2, "2m", 1], ["t", 3], ["d", 3, "3p", 1], ["t", 0, "6m"]] };

test("the tile he is paid for comes from where the question says: out of the answerer's own hand, or drawn", async () => {
  const able = await settledBy();
  assert.ok(able.pays(mine).includes(2600)); // 111m and the last 4p: a dragon and a red five, forty fu. The three 4p the answerer holds do not stop him
  assert.ok(!able.pays(drawn).includes(2600)); // with the other three on the table the last one is the one that is drawn: he cannot have it as well
});

test("what he holds has nothing to do with what he threw: the reason is that all four can be seen, and where", async () => {
  const items = evidenced(Array.from({ length: 60 }, (_, n) => { const x = drawable("heldfill", "open", n); x.q.hand = ["1m", "2m", "3m", "4m", "0m", "6m", "7p", "8p", "9p", "4z", "4z", "4z", "6z"]; x.k.by = 2; x.k.p = core.TILES.map((t) => (t === "4z" ? 0 : 0.2)); return x; })); // the fourth north is his own discard
  const page = await playing(items, "单项填空", {}, "读手牌"), { $, press, find } = page;
  await press(page.$$("#ask .pk").find((el) => el.getAttribute("data-tile") === "4z" || /北/.test(el.getAttribute("aria-label") || el.textContent))); await press(find(/开牌/));
  const say = $("#ask").textContent; assert.match(say, /四枚都看得见了：牌河里 1 枚、您手里 3 枚，他手里不可能有，照牌理就不可能，机会是 0/); assert.doesNotMatch(say, /现物/);
});

test("the clue table keeps what is worth knowing apart from what is not, and the two readings still being planned hold their places without a question", async () => {
  const page = await playing(evidenced(allKinds()), "四选一"), { $, $$, press } = page; await press($("#duel .leave"));
  const K = JSON.parse(read("../src/arena-clues.json")); await press($("#tabs [data-to=clues]")); await page.settle(); // locked while a round is open
  assert.equal($$("#clues .tiers").length, 0); await press($("#tabs [data-to=lobby]")); for (let i = 0; i < 2; i += 1) await press($$("#unfinished button")[1]); // given up: asked twice
  await press($("#tabs [data-to=lobby]")); await press($("#tabs [data-to=clues]")); await page.settle();
  const sides = $$("#clues .tiers"); assert.equal(sides.length, 2);
  for (const [n, key] of ["riichi", "open"].entries()) {
    const boxes = sides[n].querySelectorAll(".tier"), texts = boxes.map((x) => x.textContent), size = (x) => Math.abs(Math.log((x.on + 0.1) / (100.1 - x.on)) - Math.log((x.off + 0.1) / (100.1 - x.off))); assert.equal(boxes.length, 3);
    assert.match(texts[0], /^差别大，先记这几条\d+ 条/); assert.match(texts[1], /^差别小一些，有空再记\d+ 条/); assert.match(texts[2], /^影响较小，先看别的线索\d+ 条/); assert.equal(boxes[2].tagName.toLowerCase(), "details"); assert.equal(boxes[2].getAttribute("open"), null); // what need not be learnt is folded away at the end
    for (const x of K[key].clues) assert.deepEqual(texts.map((t) => t.includes({ "无筋": "无筋的牌" }[x.where] || x.where) && t.includes(`${{ "无筋": "无筋的牌" }[x.where] || x.where}${x.name}`)), [size(x) >= 0.4, size(x) >= 0.12 && size(x) < 0.4, size(x) < 0.12], x.name);
    assert.equal(boxes.reduce((sum, x) => sum + x.querySelectorAll("li").length, 0), K[key].clues.length);
  }
  await press($("#tabs [data-to=lobby]")); const card = (name) => $$(".play-card").find((x) => x.querySelector("b").textContent === name);
  assert.equal($("#soon").hidden, true); await press(card("读鸣牌")); assert.equal($("#soon").hidden, false); assert.match($("#soon").textContent, /^读鸣牌筹划中读什么.*用在哪.*打算怎么问/); assert.equal($("#startBtn").disabled, true); assert.match($("#startBtn").textContent, /筹划中，还没有题/); assert.ok(card("读鸣牌").classList.contains("is-on") && !card("综合").classList.contains("is-on"));
  await press(card("读攻防")); assert.match($("#soon").textContent, /照样往前打，兜着打，还是已经弃和.*打算怎么问.*哪一家听着牌/); await press(card("综合")); assert.equal($("#soon").hidden, true); assert.equal($("#startBtn").disabled, false); assert.equal($("#startBtn").textContent, "开擂");
  assert.ok(!core.ALL.some((mode) => ["calls", "stance"].includes(mode))); assert.doesNotMatch(read("../public/arena.js"), /＋/); // nothing that reads like a sum
});

test("two boards, two numbers: an answer moves the overall points and those of its own kind, each worked out apart; the page names both", async () => {
  const items = [...Array.from({ length: 60 }, (_, n) => drawable("four", "open", n)), ...Array.from({ length: 60 }, (_, n) => drawable("single", "open", n))], h = harness(items), play = async (mode, pick) => h.play(await h.post("start", setup({ mode, rooms: ["j", "t"], passes: false })), pick);
  await play("single", () => "1p"); const round = await h.post("start", setup({ rooms: ["j", "t"], passes: false })), told = []; let now = round;
  for (let seq = 0; !now.over; seq += 1) { now = await h.post("answer", { roundId: round.roundId, seq, answer: seq % 3 ? "7s" : "2p" }); told.push(now.ladder); }
  const state = JSON.parse(h.db.prepare("SELECT state FROM arena_players WHERE identity_id = 'u1'").get().state), last = told.at(-1), board = await h.get("modes?mode=four"), all = await h.get("board");
  assert.equal(last.own.mode, "four"); assert.equal(last.own.points, core.pointsOf(ladder.alone(state, "four"))); assert.equal(last.own.points, board.own.points); assert.equal(last.points, core.pointsOf(ladder.overall(state))); assert.equal(last.points, all.player.points); assert.notEqual(last.own.points, last.points);
  let sum = 1500; for (const x of told) { sum += x.own.gain; assert.equal(x.own.points, sum); } assert.deepEqual(last.own.need, JSON.parse(JSON.stringify(ladder.needs(state, "four")))); // from 1500, by what each answer moved
  const { $, $$, press, find } = await playing(Array.from({ length: 80 }, (_, n) => drawable("four", "open", n)), "四选一"); await press($$("#ask .opt")[2]); await press(find(/开牌/)); assert.match($("#ask .notes").textContent, /^单项榜 · 读铳牌 · 四选一：再答.+上榜总榜 \d+ 分/);
});

test("the evidence: an amount that was never counted gets no numbers; where nothing like it was ever seen the page does not call that close; the shares of the steps are those of the questions dealt", async () => {
  const items = evidenced(Array.from({ length: 60 }, (_, n) => drawable("valuefill", "open", n))), { page, press, find } = await playing(items, "单项填空", {}, "读打点"), { $, $$ } = page;
  await enter(page, press, "99900"); await press($("#ask .go")); // the table of points has no such amount
  assert.match($("#ask .grounds").textContent, /您填的 99900 点，点数表里没有，所以没有它的依据/); assert.ok($$("#ask .grounds .look").every((x) => !/99900/.test(x.textContent))); assert.doesNotMatch($("#ask .grounds").textContent, /正好 99900 点/);
  await press(find(/下一题/)); await enter(page, press, "2300"); await press($("#ask .go")); assert.match($("#ask .grounds").textContent, /您填的 2300 点，太少见，不在里面/); // legal, but rarer than the fourteen that are counted
  const never = evidenced(Array.from({ length: 60 }, (_, n) => drawable("four", "open", n))); for (const node of never.why) if (node[2] !== 0) node[3] = [node[3][0], node[3][0], 0]; // the last look-alikes never ended that way
  const b = await playing(never, "四选一"); await b.press(b.$$("#ask .opt")[2]); await b.press(b.find(/开牌/)); assert.match(b.$("#ask .team-says").textContent, /一次都没有，机器队却说有 \d+%：它可能看出了别的，也可能看走了眼/); assert.doesNotMatch(b.$("#ask .team-says").textContent, /差不多/);
  assert.deepEqual([1, 2].map((team) => Math.round(100 * why.mixOf(team).reduce((x, y) => x + y))), [100, 100]); const even = why.shares({ mode: "ready" }, ["0", "1", "2", "3"], () => [0, 1000, 459, 409, 118, 14], 2); assert.deepEqual(even.map((x) => Math.round(100 * x)), [28, 37, 27, 8]); // hands like all others are spread like the questions
});

test("the evidence: one more tile that would do a hair better is said so, and judging never pays more than the full mark", async () => {
  const item = { low: 0.1, high: 0.2 }, mark = (value, result = 0) => core.markOf("multi|open", item, value, result); assert.equal(mark(0.25).judged, mark(0.2).full); assert.equal(mark(0.2).judged, mark(0.2).full); assert.ok(mark(0.15).judged < mark(0.2).full); assert.equal(mark(0.05, 1).judged, mark(0.2).full);
  const items = evidenced(Array.from({ length: 40 }, (_, n) => drawable("multi", "open", n))); for (const { a, k } of items) { a.machine = ["2p", "5p"]; k.high = core.chanceOf({ mode: "multi" }, k, a.machine); } // three tiles win half of the time, and two of them are picked
  const { page, press } = await playing(items, "一点读"), { $, $$ } = page; await press($$("#ask .pk")[0]); await press($("#ask .go")); assert.match($("#ask .grounds").textContent, /再加一张，最好的是 ，平均差不多一样，还能多不到 0\.1 分。|再加一张，最好的是 ，平均也要少 [\d.]+ 分，所以停在这里。/); assert.doesNotMatch($("#ask .grounds").textContent, /少得 -|undefined|NaN/);
});

test("the lobby: a choice with fewer questions than a round cannot be started and says why", async () => {
  const few = Array.from({ length: 60 }, (_, n) => drawable("four", "open", n)); few.forEach((x, n) => { if (n > 4) x.q.room = "t"; else x.q.room = "j"; });
  const { page, press, find, settle } = await playing(few, "四选一"), { $, $$ } = page; await press($$("#ask .opt")[0]); await press(find(/开牌/));
  while (!find(/看结果/)) { await press(find(/下一题/)); await press($$("#ask .opt")[0]); await press(find(/开牌/)); }
  await press(find(/看结果/)); await press($$(".final .cta-row button").find((x) => x.textContent.includes("大厅"))); await settle();
  await press($$("#roomRow .tick").find((x) => x.textContent.includes("T 桌"))); assert.match($("#outlook").textContent, /这样选一共只有 5 道题，不够一轮/); assert.equal($("#startBtn").getAttribute("disabled") !== null || $("#startBtn").disabled === true, true); assert.equal($("#startBtn").textContent, "题不够一轮");
});
