// Checks arena questions against the rules of the game: node tools/check.mjs examples/arena-sample/questions.jsonl
//
// 1. An option with a chance is possible: some concealed hand really gives it. An option no hand gives has none (able.mjs).
// 2. The chances of one question hold together: a mixture of possible hands gives exactly these numbers (worlds.mjs, hull.mjs).
// 3. The yaku shown after the answer are those a second, independent program finds (yaku.mjs).
//
// Winning tiles, yaku and payments get all of it; for the other kinds it only looks whether a tile can still be there.
// Every fault is printed with its question, and one fault is enough to fail.
import fs from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { TILES, YAKU, pays, rons, view, yakus } from "./able.mjs";
import { nearest } from "./hull.mjs";
import { listOf, ronWorlds, yakuWorlds } from "./worlds.mjs";
import { openYaku } from "./yaku.mjs";

const core = createRequire(import.meta.url)("../app/public/arena-core.js"), at = (tile) => "mpsz".indexOf(tile[1]) * 9 + (tile[0] === "0" ? 5 : Number(tile[0])) - 1;
const ROOM = 0.002; // the chances are written with rounding: this much in total is no fault
const GROUP = { 断幺: "断幺", 混一色: "混一色、清一色", 清一色: "混一色、清一色", 对对和: "对对和", 三色同顺: "三色同顺", 三色同刻: "三色同刻", 一气通贯: "一气通贯", 混全带幺九: "全带", 纯全带幺九: "全带", 混老头: "全带", 三暗刻: "三暗刻", 小三元: "小三元" }; // yaku.mjs tells them apart less finely
const percent = (x) => `${(100 * x).toFixed(2)}%`;

export function check({ q, a, k }) {
  const out = [], say = (words) => out.push(words), v = q.mode === "wall" ? null : view(q);
  // `sets`: for every possible hand, which options it makes right
  const together = (sets) => { const { off } = nearest(sets, k.p); if (off > ROOM) say(`no mixture of possible hands gives these chances: ${percent(off)} off in total`); };

  if (["four", "single", "multi"].includes(q.mode)) {
    const can = new Set(rons(q)), worlds = [...ronWorlds(q).keys()].map((key) => listOf(key).map((i) => TILES[i]));
    for (const tile of [a.right].flat()) if (!can.has(tile)) say(`${tile} is given as a winning tile, but no hand can win on it`);
    if (q.mode === "single") {
      TILES.forEach((tile, i) => { if (k.p[i] > 0 !== can.has(tile)) say(can.has(tile) ? `${tile} can win, but has no chance` : `${tile} cannot win, but has a chance`); });
      together(worlds.map((x) => x.map(at)));
    }
    if (q.mode === "four") q.options.forEach((tile, i) => { if (k.p[i] > 0 && !worlds.some((x) => x.includes(tile) && q.options.every((y) => y === tile || !x.includes(y)))) say(`${tile} has a chance, but no hand waits for it and for none of the other three`); });
    if (q.mode === "multi") {
      const real = new Set(worlds.map((x) => x.join())), told = new Set(k.p.map(([x]) => x.join()));
      for (const x of told) if (!real.has(x)) say(`no hand waits for exactly ${x}`);
      for (const x of real) if (!told.has(x)) say(`a hand waiting for ${x} is possible, but not listed`);
    }
  }
  if (q.mode === "yaku") {
    const can = yakus(q);
    q.options.forEach((name, i) => { const real = name === "none" ? can.none : can.yaku.includes(name); if (k.p[i] > 0 !== real) say(real ? `${name} is possible, but has no chance` : `${name} is impossible, but has a chance`); });
    together([...yakuWorlds(q).keys()].map((key) => q.options.map((name, i) => ((key >> (name === "none" ? 17 : YAKU.indexOf(name))) & 1 ? i : -1)).filter((i) => i >= 0)));
  }
  if (q.mode.startsWith("value")) {
    const can = new Set(pays(q).map(String));
    if (!can.has(a.right)) say(`${a.right} is given as the payment, but no hand pays it`);
    core.openOf(q).forEach((amount, i) => {
      if (k.p[i] > 0 && !can.has(amount)) say(`no hand pays ${amount}, but it has a chance`);
      if (q.mode === "valuefill" && can.has(amount) && !(k.p[i] > 0)) say(`a hand can pay ${amount}, but it has no chance`);
    });
  }
  if (["held", "heldfill"].includes(q.mode)) core.openOf(q).forEach((tile, i) => { if (k.p[i] > 0 !== v.un[at(tile)] > 0) say(v.un[at(tile)] ? `${tile} is not used up, but has no chance` : `all four ${tile} can be seen, but it has a chance`); });

  for (const [tile, names] of a.win || []) {
    const seat = q.target[0], count = Array(34).fill(0), melds = [], own = 27 + ((seat - q.oya + 4) % 4);
    [...a.hands[seat], tile].forEach((x) => { count[at(x)] += 1; });
    for (const [what, who, called, used] of q.ev) if ((what === "c" || what === "p") && who === seat) melds.push([what === "c" ? "s" : "k", Math.min(...used.concat(called).map(at))]);
    const told = new Set(names.filter((x) => !/^(宝牌|赤牌)/.test(x)).map((x) => GROUP[x] || "役牌")), real = new Set(openYaku(count, melds, [27 + q.wind, own], false, at(tile)));
    for (const x of new Set([...told, ...real])) if (told.has(x) !== real.has(x)) say(`the yaku of a win on ${tile} are wrong: ${x} is ${told.has(x) ? "given, but not there" : "missing"}`);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) { console.error("Usage: node tools/check.mjs <questions.jsonl>"); process.exit(2); }
  const rows = fs.readFileSync(file, "utf8").split("\n").filter((x) => x.trim()).map((x) => JSON.parse(x));
  let faults = 0;
  for (const row of rows) for (const words of check(row)) { faults += 1; console.log(`${row.id} (${row.q.mode}): ${words}`); }
  console.log(faults ? `${faults} faults` : `${rows.length} questions, all of them possible`);
  if (faults) process.exitCode = 1;
}
