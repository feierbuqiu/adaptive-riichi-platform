// Plays the arena over plain HTTP the way a browser does, against a server nobody else is using: every
// round leaves a player on the board and uses questions up. Meant for a new version that runs beside the
// present one on a copy of the database, before it takes over.
//
// It plays more than a dozen rounds in a row, every kind of question among them, so it needs a bank with
// at least fifty questions of every kind. The 24 sample questions are not enough.
//
//   node scripts/arena-walk.mjs http://127.0.0.1:3000
//
// Exits with 1 at the first thing that is not as it should be.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import { createRequire } from "node:module";

const core = createRequire(import.meta.url)("../public/arena-core.js");
const base = new URL(process.argv[2] || "http://127.0.0.1:3000");
if (!["127.0.0.1", "localhost"].includes(base.hostname)) throw new Error("only against a server on this machine");
const PRIVATE = /"(right|hands|waits|ron|far|machine|sure|low|high|simple|guess|table|k|a|p|chance|kept|safe|id)":/;
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
let cookie = "", csrf = "";

async function call(method, path, body) {
  // A full walk requests over 300 actions after splitting answers and deals.
  // Stay within the same minute budget as players, even on a fast machine.
  const res = await request(method, path, body);
  if (res.status !== 429 || !res.wait || res.wait > 60) return res;
  await pause((res.wait + 1) * 1000);
  return request(method, path, body);
}
function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ hostname: base.hostname, port: base.port, path, method, headers: { Host: base.host, ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data), "X-CSRF-Token": csrf } : {}) } }, (res) => {
      const chunks = [];
      res.on("data", (x) => chunks.push(x));
      res.on("end", () => {
        for (const line of res.headers["set-cookie"] || []) cookie = [...cookie.split("; ").filter((x) => x && !x.startsWith(`${line.split("=")[0]}=`)), line.split(";")[0]].join("; ");
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch { /* a page */ }
        if (json && json.csrf) csrf = json.csrf;
        resolve({ status: res.statusCode, text, json, wait: Number(res.headers["retry-after"]) });
      });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
const get = async (path) => { const res = await call("GET", `/api/arena/${path}`); assert.equal(res.status, 200, `${path}: ${res.status} ${res.text.slice(0, 200)}`); return res.json; };
const post = async (path, body) => { const res = await call("POST", `/api/arena/${path}`, body); assert.equal(res.status, 200, `${path}: ${res.status} ${res.text.slice(0, 200)}`); return res.json; };

const page = await call("GET", "/arena");
assert.equal(page.status, 200, "the page");
for (const file of [...page.text.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css)[^"]*)"/g)].map((x) => x[1])) assert.equal((await call("GET", file)).status, 200, file);
for (const tile of ["1man", "1sou", "tan", "back", "back2"]) assert.equal((await call("GET", `/practice-tiles/${tile}.svg`)).status, 200, `tile ${tile}`);
const lobby = await get("status?hold=1");
assert.equal(lobby.player.points, 1500);
const total = (list) => Object.values(list).reduce((x, y) => x + y, 0);
console.log(`lobby: ${lobby.player.name}, ${total(lobby.count)} questions, ${total(lobby.unused)} of them new`);
let settled = 0; // questions that counted for points
// everything mixed, every kind of question by itself, and two readings with all their ways of answering
const ROUNDS = ["mix", ...core.ALL, core.modesIn("waits", core.FORMS), core.modesIn("hands", core.FORMS)], fought = {};

for (const what of ROUNDS) {
  const mode = Array.isArray(what) ? what.join("+") : what;
  let now = await post("start", { modes: core.listOf(what), sits: core.kindsOf(what, ["riichi", "open"]).map((x) => x.split("|")[1]).filter((x, i, list) => list.indexOf(x) === i), rooms: Object.keys(lobby.rooms), size: 10, passes: true, all: true, knows: core.KNOWS });
  const { roundId, seal } = now, shown = [];
  let seq = 0, passes = 0, blind = 0;
  for (;;) {
    const q = now.question;
    assert.ok(!PRIVATE.test(JSON.stringify(q)), `${mode}: something private travels with the question`);
    shown.push(q);
    if (seq === 1) { now = await post("pass", { roundId, seq }); assert.equal(now.truth, null); assert.ok(now.question); settled += now.counted && core.scored(q.mode); passes += 1; seq += 1; continue; }
    const open = core.openOf(q), fill = core.FILL.includes(q.mode), cut = q.ev.filter((e) => e[0] === "d" && e[1] === q.target[0]).map((e) => (e[2][0] === "0" ? `5${e[2][1]}` : e[2])), pick = q.options ? open[seq % open.length] : seq % 3 || !fill ? open[(seq * 5) % 34] : cut[0]; // now and then a tile he has discarded himself
    now = await post("answer", { roundId, seq, hold: true, answer: q.mode === "multi" ? [pick] : pick });
    if (now.over) break;
    assert.equal(now.waiting, true);
    assert.equal(now.question, null, "the next question is not handed out with the explanation");
    settled += now.counted && core.scored(q.mode);
    if (!core.scored(q.mode)) assert.deepEqual([now.gain, now.odds, now.chances], [0, null, null]);
    if (fill && !(seq % 3)) { assert.deepEqual([now.dead, now.points], [[pick], 0]); blind += 1; }
    seq += 1;
    if (seq === 1) {
      const { unfinished } = await get("status?hold=1");
      assert.equal(unfinished.roundId, roundId);
      assert.equal(unfinished.question, null, "returning to the lobby must not deal another question");
      assert.equal(unfinished.waiting, true);
    }
    now = await post("next", { roundId, seq });
    assert.equal(now.seq, seq);
    assert.ok(now.question);
    if (seq === 1) assert.deepEqual((await post("next", { roundId, seq })).question, now.question, "retries return the same question");
  }
  const { over } = now, used = over.opened.filter(Array.isArray);
  settled += over.closed.at(-1).counted && core.scored(over.closed.at(-1).question.mode);
  assert.equal(over.standing.answered, 10);
  assert.equal(over.closed.length, shown.length);
  assert.equal(core.sealOf(core.sha256, over.opened.map((x) => (Array.isArray(x) ? core.leaf(core.sha256, ...x) : x))), seal, "the seal");
  used.forEach((x, i) => assert.equal(x[0], sha(JSON.stringify(shown[i]))));
  const kinds = core.listOf(what), theme = core.themeOf(kinds);
  if (kinds.some(core.scored)) assert.ok(!over.closed.some((x) => core.scored(x.question.mode)) || over.fair.mine <= over.fair.best);
  else { assert.equal(over.fair, null); fought[theme] = (fought[theme] || 0) + 1; const { all, own } = await get(`modes?mode=${theme}`); assert.ok(own.rounds === fought[theme] && all.rounds >= own.rounds && own.n >= 10 * own.rounds, `${theme}: ${JSON.stringify(own)}`); }
  assert.deepEqual([over.mode, over.modes], [kinds.length === 1 ? kinds[0] : "mix", kinds.length > 1 && kinds.length < core.ALL.length ? kinds : null]);
  assert.equal(now.machine.points, now.ladder.machinePoints);
  assert.deepEqual([now.player.rank === null, now.player.more, now.ladder.rank], [now.player.answered < core.FEW, Math.max(0, core.FEW - now.player.answered), now.player.rank], "a place takes twenty answers");
  // the best answer there is: right, it never costs more than a rounding; wrong, it can cost a little, to people and to the machine team alike
  over.closed.forEach((x, i) => { if (!x.passed && x.counted && core.scored(x.question.mode) && JSON.stringify(x.answer) === JSON.stringify(x.truth.machine)) assert.ok(x.gain >= (core.earnsPass(x.question.mode, x.points) ? -2 : -40), `${mode} ${i}: the machine team's own answer cost ${x.gain}`); });
  console.log(`${mode}: ${over.standing.mine} to ${over.standing.machine}, ${now.player.points} points against ${now.machine.points}, ${passes} passed, ${blind} safe tiles picked`);
}
// one champion for everybody: another visitor sees the number these rounds have moved
const mine = await get("status"), own = cookie;
assert.ok(mine.machine.answered >= lobby.machine.answered + settled && settled >= 0);
cookie = "";
await call("GET", "/arena");
const other = await get("status");
assert.equal(other.player.answered, 0); // two visitors can be assigned the same four-digit name
assert.equal(other.player.rank, null);
assert.deepEqual([other.machine.points, other.machine.answered], [mine.machine.points, mine.machine.answered]);
console.log(`champion: ${lobby.machine.points} before, ${mine.machine.points} after, the same for both visitors`);
cookie = own;
const record = await get("record");
assert.equal(record.rounds.length, ROUNDS.length);
const list = await get("board"), listed = list.top.filter((x) => x.you), placed = list.top.filter((x) => x.rank !== null);
assert.ok(listed.length === 1 || (listed.length === 0 && list.player.rank >= 10), "the player's own place"); // the list shows ten places
// a place takes FEW answers: whoever has them is numbered from 1 on, the others are listed between them without a number
assert.ok(list.player.rank >= 1 && placed[0].rank === 1 && placed.length === Math.min(10, list.placed) && placed.every((x, i) => x.answered >= core.FEW && (!i || x.rank >= placed[i - 1].rank)), "the places are for whoever has answered enough, from the first one on");
assert.ok(list.top.every((x, i) => !x.machine && (x.rank !== null || x.answered < core.FEW) && (!i || list.top[i - 1].points >= x.points)), "the others are listed where their points put them, without a place; the machine team is not among them");
assert.ok(list.placed <= list.players && list.player.rank <= list.placed, "how many are ranked");
assert.ok(list.champion.machine === (list.beaten === 0), "the machine team is the champion unless the account names somebody better");
assert.equal((await call("GET", "/api/admin/arena/summary")).status === 200, false, "the owner's page must not be open");
console.log("ARENA_WALK_OK");
