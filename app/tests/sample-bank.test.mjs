// The sample questions, the program that makes a bank out of them, and the check of what the tiles allow.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { check } from "../../tools/check.mjs";
import { build, faults } from "../scripts/build-arena-bank.mjs";
import { site } from "./local-site.mjs";
import { openPage } from "./tiny-dom.mjs";

const core = createRequire(import.meta.url)("../public/arena-core.js"), sample = fileURLToPath(new URL("../../examples/arena-sample", import.meta.url));
const rooms = JSON.parse(fs.readFileSync(path.join(sample, "bank.config.json"), "utf8")).rooms, read = () => fs.readFileSync(path.join(sample, "questions.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x));
const one = (mode, change) => { const item = structuredClone(read().find((x) => x.q.mode === mode)); change(item); return item; };

test("the sample questions: enough for a mixed round with its spares, all twelve kinds among them", () => {
  const items = read(); assert.equal(items.length, 24);
  assert.deepEqual(core.ALL.filter((mode) => !items.some((x) => x.q.mode === mode)), []);
  const turns = core.turnsOf("mix", ["riichi", "open"]), lists = turns.map(({ kinds }) => items.filter((x) => kinds.includes(`${x.q.mode}|${x.q.sit}`)).map((x) => x.id));
  assert.equal(new Set(core.drawRound(lists, 10 + core.sparesFor(10), (n) => n - 1, null, turns.map((x) => x.times))).size, 20);
});

test("the tiles allow what the sample questions say; a chance for something impossible, or none for something possible, is found", () => {
  for (const item of read()) assert.deepEqual(check(item), [], item.id);
  const found = (item, words) => assert.match(check(item).join("; "), words);
  const dead = (item) => core.TILES[item.k.p.indexOf(0)], live = (item) => item.k.p.findIndex((x) => x > 0.03);
  found(one("single", (x) => { x.k.p[core.TILES.indexOf(dead(x))] = 0.05; }), /cannot win, but has a chance/);
  found(one("single", (x) => { x.k.p[live(x)] = 0; }), /can win, but has no chance/);
  found(one("single", (x) => { x.a.right = [dead(x)]; }), /no hand can win on it/);
  found(one("single", (x) => { x.k.p = x.k.p.map((p) => (p > 0 ? 0.9 : 0)); }), /no mixture of possible hands/); // nobody waits for everything
  found(one("multi", (x) => { x.k.p.pop(); }), /is possible, but not listed/);
  found(one("yaku", (x) => { x.a.win[0][1] = ["清一色"]; }), /the yaku of a win on/);
  found(one("value", (x) => { x.a.right = "100"; }), /no hand pays it/);
  found(one("valuefill", (x) => { x.k.p[core.PRICES.indexOf("96000")] = 0.01; }), /no hand pays 96000/);
});

test("a question that cannot be used is refused, with the reason; nothing is written then", () => {
  for (const item of read()) assert.deepEqual(faults(item, rooms), [], item.id);
  const wrong = (item, words) => assert.match(faults(item, rooms).join("; "), words);
  wrong(one("four", (x) => { x.q.room = "z"; }), /room z/); wrong(one("four", (x) => { x.q.mode = "five"; }), /no kind five/); wrong(one("four", (x) => { x.q.options.pop(); }), /options/);
  wrong(one("four", (x) => { x.a.right = "9z"; }), /right/); wrong(one("four", (x) => { x.k.p[0] += 0.2; }), /add up to/); wrong(one("four", (x) => { x.a.machine = x.q.options[x.k.p.indexOf(Math.min(...x.k.p))]; }), /better than picking blindly|not picked its best/);
  wrong(one("four", (x) => { x.a.hands[x.q.target[0]].pop(); }), /tiles/); wrong(one("four", (x) => { x.q.hand = Array(13).fill("1m"); }), /more than four/); wrong(one("value", (x) => { delete x.q.tile; }), /tile/); wrong(one("multi", (x) => { x.k.p = [0.5]; }), /list of/); wrong({ id: "a b" }, /letters, digits/);
  const from = fs.mkdtempSync(path.join(os.tmpdir(), "bank-from-")), to = path.join(from, "out"), items = read().slice(0, 3), write = () => fs.writeFileSync(path.join(from, "questions.jsonl"), items.map((x) => JSON.stringify(x)).join("\n"));
  fs.copyFileSync(path.join(sample, "bank.config.json"), path.join(from, "bank.config.json")); items[2].id = items[0].id; write(); assert.throws(() => build(from, to), /line 3 .*used before/); assert.equal(fs.existsSync(to), false);
  items.pop(); write(); assert.equal(build(from, to).questions, 2);
  const db = new DatabaseSync(path.join(to, "arena-bank.sqlite"), { readOnly: true }), row = db.prepare("SELECT q, a, k, kept FROM items WHERE id = ?").get(items[0].id); db.close();
  assert.equal(row.kept, 1); assert.deepEqual(JSON.parse(row.a), items[0].a); const k = JSON.parse(row.k); assert.ok(k.low > 0 && k.low < k.high && k.high < 1);
});

test("a bank made by somebody else: only what is described, seats and amounts as strings, nothing twice, every fault with its line", () => {
  const wrong = (item, words) => assert.match(faults(item, rooms).join("; "), words);
  wrong(one("who", (x) => { x.q.options = [...x.q.target]; x.a.right = Number(x.a.right); x.a.machine = Number(x.a.machine); }), /as strings|also seats/); // the page answers with strings: nobody could answer it
  wrong(one("multi", (x) => { x.a.machine = [x.a.right[0], x.a.right[0]]; }), /machine/); wrong(one("multi", (x) => { x.a.right = [x.a.right[0], x.a.right[0]]; }), /right/); // it would score more than there is
  wrong(one("four", (x) => { x.q.note = "for me only"; }), /q\.note is not a field/); wrong(one("four", (x) => { x.a.note = "for me only"; }), /a\.note is not a field/); // players would get it
  wrong(one("four", (x) => { const at = x.q.ev.findIndex((e) => e[0] === "t" && e[1] !== x.q.me); x.q.ev[at] = ["t", x.q.ev[at][1], "1m"]; }), /the tile of a draw/);
  wrong(one("four", (x) => { x.a.hands[[0, 1, 2, 3].find((seat) => seat !== x.q.me && !x.q.target.includes(seat))] = ["1m"]; }), /nobody asks about/);
  wrong(one("four", (x) => { x.q.ev.unshift(["z", 0]); }), /a step that does not exist/); wrong(one("four", (x) => { delete x.id; }), /^id:/);
  const from = fs.mkdtempSync(path.join(os.tmpdir(), "bank-lines-")), config = (extra) => fs.writeFileSync(path.join(from, "bank.config.json"), JSON.stringify({ rooms, questions: "questions.jsonl", ...extra }));
  fs.writeFileSync(path.join(from, "questions.jsonl"), `${JSON.stringify(read()[0])}\n\n{broken\n`);
  config(); assert.throws(() => build(from, path.join(from, "out")), /1 of 2 questions .*\nline 3: this is not JSON/);
  config({ questions: "../questions.jsonl" }); assert.throws(() => build(from, path.join(from, "out")), /same folder/); config({ rooms: { "a|b": "A" } }); assert.throws(() => build(from, path.join(from, "out")), /codes of rooms/);
});

test("the whole site with the sample questions: a mixed round of ten, from the lobby to the result", { timeout: 60000 }, async (t) => {
  const bank = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sample-")), "bank"); build(sample, bank);
  const s = await site(t, { ARENA_BANK_ROOT: bank }), player = await s.player();
  let now = (await player.post("/api/arena/start", { modes: core.ALL, sits: ["riichi", "open"], rooms: Object.keys(rooms), size: 10, passes: true, all: true, knows: core.KNOWS })).data; const { roundId } = now; assert.equal(now.total, 10);
  for (let seq = 0; seq < 10; seq += 1) { const { question } = now; assert.equal(question.id, undefined); now = (await player.post("/api/arena/answer", { roundId, seq, answer: question.mode === "multi" ? ["5p"] : question.mode === "valuefill" ? "1000" : core.openOf(question)[0] })).data; assert.equal(now.error, undefined); }
  assert.ok(["win", "draw", "loss"].includes(now.over.result)); assert.equal(now.over.closed.length, 10); assert.ok(now.over.closed.every((x) => x.truth && x.chances && x.why === null)); // these questions bring no evidence along
});

test("the pages say next to every question that it is a sample: on the table, above the question, in the explanation, in the result", { timeout: 60000 }, async (t) => {
  const bank = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sample-")), "bank"); build(sample, bank);
  const s = await site(t, { ARENA_BANK_ROOT: bank }), player = await s.player(), text = (name) => fs.readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8"), kept = new Map(); let pending = 0;
  const fetch = async (url, options) => { pending += 1; try { const res = options.method === "POST" ? await player.post(url, JSON.parse(options.body)) : await player.get(url); return { ok: res.status === 200, status: res.status, json: async () => res.data }; } finally { setImmediate(() => { pending -= 1; }); } };
  const page = openPage(text("arena.html"), { fetch, localStorage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); } } }), { $, $$ } = page;
  const settle = async () => { for (let calm = 0; calm < 3;) { await new Promise((r) => setTimeout(r, 5)); calm = pending ? 0 : calm + 1; } }, press = async (el) => { assert.ok(el); el.click(); await settle(); }, find = (words) => $$("#ask button").find((x) => words.test(x.textContent));
  vm.createContext(page.window); for (const file of ["practice-tiles.js", "arena-core.js", "arena-why.js", "arena.js"]) vm.runInContext(text(file), page.window, { filename: file });
  await settle(); assert.match($("#outlook").textContent, /综合 · 示例题/);
  await press($$("#sizeRow button")[0]); await press($("#startBtn")); await press($("#readyYes"));
  for (let seq = 0; seq < 10; seq += 1) {
    assert.match($("#felt").textContent, /[JTP] 桌 · 示例题/); assert.equal($$("#ask .marks .sample").map((x) => x.textContent).join(), "示例题");
    const digit = $$("#ask .dk").find((x) => x.getAttribute("data-key") === "11"); await press(digit || $("#ask .opt") || $("#ask .pk")); await press(find(/开牌/));
    if (!$("#ask .score-of")) await press(find(/看解释/)); assert.match($("#ask .score-of").textContent, /^这一题的分示例题/);
    await press(find(/下一题|看结果/));
  }
  assert.match($("#result").textContent, /综合 · 示例题/);
});

test("a bank that says nothing about its questions: nothing is written next to them", { timeout: 30000 }, async (t) => {
  const s = await site(t), player = await s.player(); assert.equal((await player.get("/api/arena/status")).data.label, "");
});
