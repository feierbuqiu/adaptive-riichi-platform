// The practice module can be closed and opened again while the site is running.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { request } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import { site } from "./local-site.mjs";
import { openPage } from "./tiny-dom.mjs";

const PAGES = ["/practice", "/practice/", "/practice.html"], SHARED = ["/practice-tiles/1man.svg", "/practice-tiles.js", "/practice.css"];

test("the practice module, open unless an administrator closes it: page and API go together, nothing else does, and nothing is lost", { timeout: 60000 }, async (t) => {
  const s = await site(t), one = await s.player(), admin = await s.owner(), status = async (paths, who = one) => Promise.all(paths.map(async (path) => (await who.get(path)).status)), toggle = (open, who = admin) => who.post("/api/admin/practice/open", { open });
  const smoke = () => { const run = spawnSync(process.execPath, ["scripts/smoke-test.mjs"], { env: { ...process.env, SMOKE_BASE_URL: s.base, SMOKE_ARENA: "1" }, encoding: "utf8" }), { results } = JSON.parse(run.stdout); return results.filter((x) => !x.ok).map((x) => x.check).filter((x) => x !== "admin path on user host 404"); }; // outside production both share one host
  assert.equal((await admin.get("/api/admin/practice/open")).data.open, true); assert.equal((await one.get("/api/user/me")).data.practiceEnabled, true);
  const visitor = s.browser();
  assert.deepEqual((await visitor.get("/api/site/availability")).data, { practiceEnabled: true, arenaEnabled: true });
  assert.equal(visitor.cookie(), "");
  assert.deepEqual(await status(PAGES), [200, 200, 200]); assert.deepEqual(await status(SHARED), [200, 200, 200]); assert.deepEqual(smoke(), []);
  // somebody is in the middle of a round
  const begun = (await one.post("/api/practice/start", {})).data, { assignmentId } = begun.question; assert.ok(assignmentId);
  assert.deepEqual([(await toggle(false)).data.open, (await admin.get("/api/admin/practice/open")).data.open], [false, false]);
  assert.deepEqual(await status(PAGES), [403, 403, 403]); assert.match((await one.get("/practice")).text, /^牌效率练习暂未开放。$/);
  for (const [method, path] of [["get", "status"], ["get", "current"], ["get", "leaderboard"], ["post", "start"], ["post", "session"], ["post", `assignments/${assignmentId}/answer`], ["post", `assignments/${assignmentId}/next`]]) { const res = await one[method](`/api/practice/${path}`, method === "post" ? { response: { action: "discard", tile: "1z", riichi: false } } : undefined); assert.deepEqual([res.status, res.data.code], [403, "PRACTICE_DISABLED"], path); }
  assert.equal((await one.get("/api/user/me")).data.practiceEnabled, false);
  assert.deepEqual((await visitor.get("/api/site/availability")).data, { practiceEnabled: false, arenaEnabled: true });
  assert.equal(visitor.cookie(), "");
  const license = await visitor.get("/tile-license.txt");
  assert.equal(license.status, 200);
  assert.equal(license.text.replaceAll("\r", ""), readFileSync(new URL("../../assets/mahjong-tiles/LICENSE", import.meta.url), "utf8").replaceAll("\r", ""));
  assert.equal(visitor.cookie(), "");
  // the arena needs the tiles, the script that names them and the style sheet, and goes on as before
  assert.deepEqual(await status(SHARED), [200, 200, 200]); assert.deepEqual(await status(["/", "/arena", "/practice.js"]), [200, 200, 200]); assert.equal((await s.answer(one)).points, 1);
  assert.deepEqual(smoke(), []); assert.deepEqual([(await admin.get("/api/admin/practice/summary")).status, (await admin.get("/admin")).status], [200, 200]); // a new version can still be released, and the owner still sees the records
  // it stays closed over a restart, and opened again everybody goes on where he was
  await s.stop(); const again = await site(t, {}, s.root), back = await again.owner(), later = again.browser(one.cookie());
  assert.equal((await later.get("/practice")).status, 403); assert.equal((await toggle(true, back)).data.open, true); assert.deepEqual(await status(PAGES, later), [200, 200, 200]);
  await later.get("/api/user/me"); assert.equal((await later.get("/api/practice/status")).data.question.assignmentId, assignmentId); assert.equal((await later.post(`/api/practice/assignments/${assignmentId}/answer`, { response: { action: "discard", tile: "1z", riichi: false } })).data.correct, true);
  // written down once for every change, with who made it; saying the same thing twice is no change
  await toggle(true, back); const db = new DatabaseSync(again.file, { readOnly: true });
  assert.deepEqual(db.prepare("SELECT action, target_id AS what, details_json AS x, actor_id IS NOT NULL AS who FROM audit_logs WHERE action = 'admin_toggle_practice' ORDER BY created_at").all().map((x) => ({ ...x })), [false, true].map((value) => ({ action: "admin_toggle_practice", what: "practice_open", x: JSON.stringify({ value }), who: 1 }))); db.close();
});

test("an answer still in transit when practice closes cannot change the record", { timeout: 30000 }, async (t) => {
  const s = await site(t), one = await s.player(), admin = await s.owner();
  const { question, csrf } = (await one.post("/api/practice/start", {})).data;
  const endpoint = "/api/practice/assignments/" + question.assignmentId + "/answer";
  const body = JSON.stringify({ response: { action: "discard", tile: "1z", riichi: false } });
  const req = request(s.base + endpoint, {
    method: "POST", headers: { Cookie: one.cookie(), "X-CSRF-Token": csrf, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
  });
  const response = new Promise((resolve, reject) => {
    req.on("error", reject).on("response", (res) => {
      let data = "";
      res.setEncoding("utf8").on("data", (chunk) => { data += chunk; }).on("end", () => resolve([res.statusCode, data]));
    });
  });
  await new Promise((done) => req.write(body.slice(0, -1), done));
  assert.equal((await admin.post("/api/admin/practice/open", { open: false })).data.open, false);
  req.end(body.slice(-1));
  const [status, data] = await response;
  assert.deepEqual([status, JSON.parse(data).code], [403, "PRACTICE_DISABLED"]);
  const db = new DatabaseSync(s.file, { readOnly: true });
  assert.equal(db.prepare("SELECT count(*) AS n FROM practice_responses").get().n, 0);
  db.close();
});

test("only an administrator with his own token can close the practice module, and only with yes or no", { timeout: 30000 }, async (t) => {
  const s = await site(t), one = await s.player(), admin = await s.owner(), path = "/api/admin/practice/open";
  assert.equal((await one.get(path)).status, 401); assert.equal((await one.post(path, { open: false })).status, 401);
  assert.equal((await admin.post(path, { open: false }, { "X-CSRF-Token": "x" })).status, 403);
  for (const open of [undefined, null, 0, 1, "false", "", [], {}]) assert.equal((await admin.post(path, { open })).status, 400, JSON.stringify(open));
  assert.deepEqual([(await admin.get(path)).data.open, (await one.get("/practice")).status], [true, 200]);
});

test("a site without an arena bank: the front page and the admin pages know, and lead nobody to a page that does not exist", { timeout: 30000 }, async (t) => {
  const s = await site(t, { ARENA_BANK_ROOT: mkdtempSync(join(tmpdir(), "no-arena-")) }), visitor = s.browser(), admin = await s.owner();
  assert.equal((await visitor.get("/arena")).status, 404); assert.equal((await visitor.get("/practice")).status, 200);
  assert.deepEqual((await visitor.get("/api/site/availability")).data, { practiceEnabled: true, arenaEnabled: false }); assert.equal((await admin.get("/api/admin/me")).data.arenaEnabled, false);
  const other = await site(t); assert.deepEqual((await other.browser().get("/api/site/availability")).data, { practiceEnabled: true, arenaEnabled: true }); assert.equal((await (await other.owner()).get("/api/admin/me")).data.arenaEnabled, true);
  // the front page itself, opened for the first time: with a bank the entrance leads to the arena, without one it says so and leads nowhere
  const entrance = async (at) => {
    const guest = at.browser(), text = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8"); await guest.get("/");
    const page = openPage(text("portal.html"), { fetch: async (url) => { const res = await guest.get(url); return { ok: res.status === 200, status: res.status, json: async () => res.data }; } });
    vm.createContext(page.window); vm.runInContext(text("portal.js"), page.window, { filename: "portal.js" }); for (let i = 0; i < 100 && page.$("#practiceLink").textContent === "正在读取…"; i += 1) await new Promise((r) => setTimeout(r, 10));
    return [page.$("#arenaLink").textContent, page.$("#arenaLink").getAttribute("href")];
  };
  assert.deepEqual(await entrance(s), ["暂未开放", null]); assert.deepEqual(await entrance(other), ["上擂台", "/arena"]);
});
