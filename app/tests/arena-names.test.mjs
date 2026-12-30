// Names in the arena, and what the site owner can do about them: the real
// server, a small bank, two players and an administrator.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { site } from "./local-site.mjs";

test("page probes create no identity rows; returning browser keeps the same identity across pages", { timeout: 30000 }, async (t) => {
  const s = await site(t), visitor = s.browser();
  const db = new DatabaseSync(s.file, { readOnly: true });
  try {
    const count = () => db.prepare("SELECT COUNT(*) n FROM identities").get().n;
    for (const path of ["/", "/practice", "/arena"]) assert.equal((await s.browser().get(path)).status, 200);
    assert.ok((await visitor.get("/arena")).headers.get("set-cookie"));
    assert.equal((await visitor.get("/")).headers.get("set-cookie"), null);
    assert.equal(count(), 0);
    const name = (await visitor.get("/api/arena/status?hold=1")).data.player.name;
    assert.equal(count(), 1);
    assert.equal((await visitor.get("/api/user/me")).data.displayNickname, name);
    assert.equal((await visitor.post("/api/user/nickname", {nickname:"春日茶"})).data.ok, true);
    await visitor.get("/practice");
    assert.equal((await visitor.get("/api/user/me")).data.displayNickname, "春日茶");
    assert.equal(count(), 1);
  } finally { db.close(); }
});

test("the arena uses the name of the front page: the default one first, then the nickname picked there, once", { timeout: 30000 }, async (t) => {
  const s = await site(t), one = await s.player(), two = await s.player();
  const home = async (b) => (await b.get("/api/user/me")).data, here = async (b) => (await b.get("/api/arena/status")).data;
  assert.match((await home(one)).displayNickname, /^逍遥雀士\d{4}$/);
  assert.deepEqual([(await here(one)).player.name, (await here(one)).naming], [(await home(one)).displayNickname, { open: true, canSet: true }]);
  const bad = async (nickname, words) => { const { data } = await one.post("/api/user/nickname", { nickname }); assert.notEqual(data.ok, true, nickname); assert.match(data.error || data.message, words, nickname); };
  await bad("\u200b\u3164\u202e", /显示不出来/); // nothing to see
  const preview = (await one.post("/api/user/nickname", { nickname: "  阿\u202e明\u0301\u0301\u0301\u0301<b>\n 同学 " })).data;
  assert.equal(preview.proposed, "阿明\u0301\u0301b 同学");
  assert.equal((await home(one)).nickname, null);
  assert.equal((await here(one)).naming.canSet, true);
  assert.equal((await one.post("/api/user/nickname", { nickname: preview.proposed })).data.saved, true);
  assert.equal((await here(one)).player.name, "阿明\u0301\u0301b 同学"); // no controls, no tags, no tower of accents
  assert.deepEqual((await here(one)).naming, { open: true, canSet: false });
  await s.answer(one); await s.answer(two, "1m");
  assert.match((await one.post("/api/user/nickname", { nickname: "又想改" })).data.message, /只能设一次/);
  const { top, machine } = (await two.get("/api/arena/board")).data;
  assert.deepEqual(top.map((x) => [x.name, x.you]), [["阿明\u0301\u0301b 同学", false], [(await home(two)).displayNickname, true]]);
  assert.equal(machine.name, "机器队"); // it is not on the list
  assert.equal((await one.post("/api/arena/name", { nickname: "旧路" })).status, 404); // no second place to pick a name
  one.forget(); await one.get("/arena");
  assert.match((await here(one)).player.name, /^逍遥雀士\d{4}$/); // without the cookie it is somebody new
});

test("the owner sees every name and can change it, clear it or allow another one", { timeout: 30000 }, async (t) => {
  const s = await site(t), one = await s.player(), admin = await s.owner();
  await one.post("/api/user/nickname", { nickname: "听牌小能手" });
  await s.answer(one);
  const plain = async () => (await one.get("/api/user/me")).data.defaultNickname;
  const list = async (query = "") => (await admin.get(`/api/admin/arena/players?${query}`)).data, mine = async () => (await one.get("/api/arena/status")).data;
  const [row] = (await list("show=named")).players;
  assert.deepEqual([row.number, row.nickname, row.nicknameLocked, row.rank, row.why, row.answered], [1, "听牌小能手", true, null, "few", 1]);
  assert.equal((await list("q=小能手")).total, 1);
  assert.equal((await list("q=0001")).total, 1);
  assert.equal((await list("q=nobody")).total, 0);
  assert.equal((await list(`q=${encodeURIComponent(await plain())}`)).total, 1); // the default name finds the player too
  const names = `/api/admin/identities/${row.identityId}/nickname`;
  await admin.post(names, { nickname: "海底捞月" });
  assert.deepEqual([(await mine()).player.name, (await mine()).naming.canSet], ["海底捞月", false]);
  await admin.post(names, { nickname: "" }); // cleared: he may pick another one
  assert.deepEqual([(await mine()).player.name, (await mine()).naming.canSet], [await plain(), true]);
  assert.equal((await one.post("/api/user/nickname", { nickname: "一发自摸" })).data.ok, true);
  assert.match((await one.post("/api/user/nickname", { nickname: "三向听" })).data.message, /只能设一次/);
  await admin.post(`${names}/unlock`, {}); // allowed another one
  assert.equal((await one.post("/api/user/nickname", { nickname: "岭上开花" })).data.ok, true);
  assert.equal((await one.get("/api/arena/board")).data.top.find((x) => x.you).name, "岭上开花");
  const db = new DatabaseSync(s.file, { readOnly: true });
  assert.deepEqual(db.prepare("SELECT details_json AS d FROM audit_logs WHERE action = 'admin_set_nickname' ORDER BY created_at, rowid").all().map((x) => JSON.parse(x.d)), [{ nickname: "海底捞月", before: "听牌小能手" }, { nickname: null, before: "海底捞月" }]);
  db.close();
});

test("the owner takes players off the board and puts them back, and sees what is left of the questions", { timeout: 30000 }, async (t) => {
  const s = await site(t), one = await s.player(), admin = await s.owner();
  await s.answer(one);
  const why = async () => (await one.get("/api/arena/board")).data, decide = (action, number = 1) => admin.post(`/api/admin/arena/players/${number}`, { action });
  for (const [action, expected, top] of [["hide", "review", 0], ["auto", "few", 1], ["hide", "review", 0], ["clear", "few", 1], ["split", "few", 1]]) /* one answer: on the board, without a place */ { assert.equal((await decide(action)).status, 200); const now = await why(); assert.deepEqual([now.player.why, now.top.length], [expected, top], action); }
  assert.equal((await decide("explode")).status, 400);
  assert.equal((await decide("hide", 99)).status, 404);
  assert.equal((await decide("hide", 0)).status, 404); // not the machine team
  const { players, answersToday, live, stock, nicknames } = (await admin.get("/api/admin/arena/summary")).data;
  assert.deepEqual([players, answersToday, live, nicknames], [1, 1, 1, true]);
  assert.deepEqual(stock, [{ mode: "four", sit: "open", rooms: { j: { questions: 80, unused: 70 } } }]);
  const { questions } = (await admin.get("/api/admin/arena/beaten.json")).data;
  assert.deepEqual(questions.map((x) => [x.player, x.answer, x.truth.right, x.truth.machine]), [[1, "2m", "2m", "3m"]]);
  assert.equal(questions[0].k, undefined);
});

test("a round opened on the arena's own table: the same page, fetching from the admin side, and closed to everybody else", { timeout: 30000 }, async (t) => {
  const s = await site(t), one = await s.player(), admin = await s.owner();
  await s.answer(one);
  const { rounds } = (await admin.get("/api/admin/arena/live")).data, page = await admin.get("/admin/round?id=" + rounds[0].id), { line, over } = (await admin.get(`/api/admin/arena/rounds/${rounds[0].id}`)).data;
  assert.equal(page.status, 200); assert.match(page.text, /<title>翻开看一轮<\/title>/); assert.match(page.text, /admin\/look\.js\?v=[^"]+"><\/script>\s*<script src="\/arena\.js/); assert.match(page.text, /href="\/admin#arena"/); assert.doesNotMatch(page.text, /fp\.js|undefined/);
  assert.deepEqual([line.id, over.closed.length, over.closed[0].answer], [rounds[0].id, 1, "2m"]);
  for (const route of ["live", "trend", "kinds", "rounds", `rounds/${line.id}`, "players/1/profile", "players/1/rounds"]) { assert.equal((await one.get(`/api/admin/arena/${route}`)).status, 401, route); assert.equal((await admin.get(`/api/admin/arena/${route}`)).status, 200, route); }
});

test("none of this is open to players, and nothing changes without the admin's own token", { timeout: 30000 }, async (t) => {
  const s = await site(t), one = await s.player(), admin = await s.owner(), nobody = s.browser();
  await s.answer(one);
  for (const b of [one, nobody]) {
    for (const route of ["summary", "players", "beaten.json"]) assert.equal((await b.get(`/api/admin/arena/${route}`)).status, 401, route);
    assert.equal((await b.post("/api/admin/arena/players/1", { action: "hide" })).status, 401);
  }
  assert.equal((await admin.post("/api/admin/arena/players/1", { action: "hide" }, { "X-CSRF-Token": "forged" })).status, 403);
  assert.equal((await one.get("/api/arena/board")).data.top.length, 1);
  assert.equal((await s.browser().post("/api/admin/login", { username: "owner", password: "wrong", totp: "" })).status, 401);
});
