// A whole site on this machine for tests that need the real server: a practice bank with one question,
// a small arena bank, a few tiles, a fresh database and an administrator.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const MODES = ["four|riichi", "four|open", "single|riichi", "single|open", "multi|riichi", "multi|open", "who|open", "ready|open"];
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port > 10080 ? port : freePort())); /* fetch refuses some of the lower ones */ }); });

function fill(practice, bank, tiles) {
  for (const dir of [practice, bank, tiles]) fs.mkdirSync(dir, { recursive: true });
  for (const name of ["1man", "1sou", "tan", "back", "back2"]) fs.copyFileSync(new URL(`../../assets/mahjong-tiles/tiles/${name}.svg`, import.meta.url), path.join(tiles, `${name}.svg`));
  fs.writeFileSync(path.join(practice, "bank.config.json"), JSON.stringify({ id: "test-bank", displayName: "Test Bank", sourceFile: "questions.jsonl", expectedUsableQuestions: 1, cohortPool: [1] }));
  fs.writeFileSync(path.join(practice, "questions.jsonl"), `${JSON.stringify({ id: 1, annotation: { scene: {}, dora_indicators: "1m", hand: "123456789m123p1z", draw: "1z", melds: [] }, answer: { answer_action: "discard", answer_tile: "1z", public_practice_eligible: true, is_disputed: false } })}\n`);
  const store = new DatabaseSync(path.join(bank, "arena-bank.sqlite"));
  store.exec("CREATE TABLE meta (name TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE items (id TEXT PRIMARY KEY, cell TEXT NOT NULL, q TEXT NOT NULL, a TEXT NOT NULL, k TEXT NOT NULL, kept INTEGER NOT NULL) WITHOUT ROWID; BEGIN");
  for (const [name, value] of Object.entries({ rooms: { j: "J 桌" }, mean: { "four|open|j": { strong: 0.5, guess: 0.25 } }, count: {}, worth: Object.fromEntries(MODES.map((x) => [x, 0.4])) })) store.prepare("INSERT INTO meta VALUES (?, ?)").run(name, JSON.stringify(value));
  for (let n = 0; n < 80; n += 1) store.prepare("INSERT INTO items VALUES (?, 'four|open|j', ?, ?, ?, 1)").run(`F${n}`, JSON.stringify({ id: `F${n}`, mode: "four", sit: "open", room: "j", target: [3], me: 0, hand: [`${n}`], options: ["1m", "2m", "3m", "4m"], ev: [] }), JSON.stringify({ right: "2m", hands: { 3: [] }, waits: { 3: ["2m"] }, ron: { 3: ["2m"] }, far: { 3: 0 }, machine: "3m" }), JSON.stringify({ sure: 0.4, p: [0.1, 0.5, 0.3, 0.1], low: 0.28, high: 0.5, guess: 0.25, table: "4m" }));
  store.exec("COMMIT"); store.close();
}

// Everything a test may need: `browser` is anybody, `player` somebody with an account, `owner` an administrator
// who has logged in; `file` is the database. `root` starts the same site again after `stop`.
export async function site(t, extra = {}, root = fs.mkdtempSync(path.join(os.tmpdir(), "local-site-"))) {
  const practice = path.join(root, "practice"), bank = path.join(root, "bank"), file = path.join(root, "app.sqlite");
  if (!fs.existsSync(bank)) fill(practice, bank, path.join(root, "assets", "mahjong-tiles", "tiles"));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, NODE_ENV: "", PORT: String(port), HOST: "127.0.0.1", SOURCE_ROOT: root, PRACTICE_BANK_ROOT: practice, ARENA_BANK_ROOT: bank, DB_PATH: file, ADMIN_PASSWORD_LOGIN: "true", ADMIN_USERNAME: "owner", ADMIN_PASSWORD: "a-test-password", ...extra };
  const child = spawn(process.execPath, [path.resolve("src/server.js")], { env, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => child.kill());
  for (let i = 0; i < 300; i += 1) { try { await fetch(`${base}/arena`); break; } catch { await new Promise((r) => setTimeout(r, 60)); } }
  // A browser: keeps its cookie and the CSRF token of whoever it is.
  const browser = (known = "") => {
    let cookie = known, csrf = "";
    const call = async (method, route, body, headers = {}) => {
      const res = await fetch(base + route, { method, headers: { cookie, ...(body ? { "Content-Type": "application/json", "X-CSRF-Token": csrf } : {}), ...headers }, body: body && JSON.stringify(body) });
      const set = res.headers.getSetCookie().map((x) => x.split(";")[0]);
      if (set.length) cookie = set.join("; ");
      const text = await res.text();
      let data = text; try { data = JSON.parse(text); } catch { /* a page */ }
      if (data.csrf) csrf = data.csrf;
      return { status: res.status, data, text, headers: res.headers };
    };
    return { get: (route) => call("GET", route), post: (route, body, headers) => call("POST", route, body, headers), forget: () => { cookie = ""; }, cookie: () => cookie };
  };
  const player = async () => { const b = browser(); await b.get("/arena"); await b.get("/api/arena/status"); return b; };
  const answer = async (b, tile = "2m") => { const begun = (await b.post("/api/arena/start", { mode: "four", sits: ["open"], rooms: ["j"], size: 10, passes: false })).data; return (await b.post("/api/arena/answer", { roundId: begun.roundId, seq: begun.closed.length, answer: tile })).data; };
  const owner = async () => { const b = browser(); const res = await b.post("/api/admin/login", { username: "owner", password: "a-test-password", totp: "" }); assert.equal(res.status, 200, res.text); return b; };
  return { browser, player, answer, owner, file, root, base, stop: () => new Promise((done) => { child.once("exit", done); child.kill(); }) };
}
