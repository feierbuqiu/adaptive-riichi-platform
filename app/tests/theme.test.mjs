// Light and dark: the page follows the system unless the visitor has chosen, the choice is kept,
// and no browser is left to darken the tiles by itself. Also: the call marks stay off the tile faces.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { openPage } from "./tiny-dom.mjs";

const read = (name) => fs.readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8"), PAGES = ["arena", "portal", "practice", "user", "admin"];

// The arena page with theme.js running in it. `system`: is the phone or computer set to dark?
function open({ system = false, saved, broken = false, media = true } = {}) {
  const watch = [], query = { matches: system, addEventListener: (_, run) => watch.push(run) }, store = new Map(saved === undefined ? [] : [["site-theme", saved]]);
  const localStorage = { getItem: (key) => { if (broken) throw new Error("no storage"); return store.get(key) ?? null; }, setItem: (key, value) => { if (broken) throw new Error("no storage"); store.set(key, String(value)); } };
  const page = openPage(read("arena.html"), { localStorage, ...(media ? { matchMedia: () => query } : {}) }), root = page.window.document, bar = root.createElement("meta");
  bar.setAttribute("name", "theme-color"); root.append(bar);
  vm.createContext(page.window); vm.runInContext(read("theme.js"), page.window);
  const early = root.getAttribute("data-theme"); // before anything of the page has been drawn
  root.fire("DOMContentLoaded");
  const pick = (box) => page.$$(".theme-pick")[box].querySelectorAll("button");
  return { ...page, early, store, bar, pick, one: page.$(".theme-one"), look: () => root.getAttribute("data-theme"), turn: (dark) => { query.matches = dark; watch.forEach((run) => run()); }, chosen: () => page.$$(".theme-pick").map((box) => box.querySelectorAll("button").filter((x) => x.getAttribute("aria-checked") === "true").map((x) => x.textContent).join()) };
}

test("follows the system until the visitor chooses, and then keeps the choice", () => {
  for (const system of [false, true]) {
    const page = open({ system }), own = system ? "dark" : "light", other = system ? "light" : "dark";
    assert.deepEqual([page.early, page.look(), page.chosen()], [own, own, ["跟随系统", "跟随系统"]]); // set before the first paint; both pickers say so
    page.turn(!system); assert.equal(page.look(), other); // the system changes while the page is open
    page.turn(system);
    page.pick(1)[system ? 1 : 2].click();
    assert.deepEqual([page.look(), page.chosen()], [other, system ? ["浅色", "浅色"] : ["深色", "深色"]]);
    page.turn(!system); page.turn(system); assert.equal(page.look(), other); // no longer the system's business
    assert.equal(open({ system, saved: page.store.get("site-theme") }).early, other); // the next page, too
    page.pick(0)[0].click(); assert.deepEqual([page.look(), page.chosen()], [own, ["跟随系统", "跟随系统"]]);
  }
});

test("the one button on phones: the first tap always changes what is seen, the third is back at the system", () => {
  for (const system of [false, true]) {
    const page = open({ system }), own = system ? "dark" : "light", other = system ? "light" : "dark", seen = [];
    for (let i = 0; i < 3; i += 1) { page.one.click(); seen.push([page.look(), page.one.textContent]); }
    const name = { light: "浅色", dark: "深色" };
    assert.deepEqual(seen, [[other, name[other]], [own, name[own]], [own, "跟随系统"]]);
  }
});

test("another tab, a page from the history, a strange value, no storage, an old browser", () => {
  const page = open(); page.store.set("site-theme", "dark");
  for (const run of page.loud.storage) run({ key: "something-else" }); assert.equal(page.look(), "light");
  for (const run of page.loud.storage) run({ key: "site-theme" }); assert.deepEqual([page.look(), page.chosen()[0]], ["dark", "深色"]);
  page.store.set("site-theme", "light"); for (const run of page.loud.pageshow) run({ persisted: true }); assert.equal(page.look(), "light");
  assert.equal(open({ system: true, saved: "purple" }).look(), "dark");
  const closed = open({ system: true, broken: true }); assert.equal(closed.look(), "dark"); closed.pick(0)[1].click(); assert.equal(closed.look(), "light");
  assert.equal(open({ media: false }).look(), "light");
  const dark = open({ system: true }).bar.getAttribute("content"); assert.notEqual(dark, open().bar.getAttribute("content")); // the strip above the page on phones goes along
});

test("every page settles light or dark before its styles, and tells the browser to leave the colours alone", () => {
  const stamps = new Set();
  for (const name of PAGES) {
    const html = read(`${name}.html`), script = html.indexOf('<script src="/theme.js'), style = html.indexOf('<link rel="stylesheet"');
    assert.ok(script > 0 && script < style && style < html.indexOf("</head>"), name);
    assert.match(html, /<meta name="color-scheme" content="light dark" \/>/, name); // a browser that darkens pages by itself turns the black strokes of the tiles white
    stamps.add(/styles\.css\?v=[^"]*/.exec(html)[0] + /theme\.js\?v=[^"]*/.exec(html)[0]);
  }
  assert.equal(stamps.size, 1); // css and js are cached for a year: one page with an old stamp would get old styles
  const shared = read("styles.css");
  assert.match(shared, /:root\[data-theme="light"\] \{ color-scheme: only light; \}/); assert.match(shared, /:root\[data-theme="dark"\] \{ color-scheme: dark; \}/);
  for (const name of ["styles.css", "practice.css", "arena.css"]) assert.doesNotMatch(read(name), /prefers-color-scheme/, name); // the choice would not reach such a rule
});

test("one colour for each seat: the line in the river, the line under the meld and the key are the very same", () => {
  const css = read("arena.css"), colours = /--k0: (#\w{6}); --k1: (#\w{6}); --k2: (#\w{6}); --k3: (#\w{6});/.exec(css).slice(1);
  assert.equal(new Set(colours).size, 4); assert.equal(css.match(/--k[0-3]: /g).length, 4); // set once: light and dark do not differ either
  for (let i = 0; i < 4; i += 1) { assert.ok(css.includes(`.c${i} { --who: var(--k${i}); }`)); assert.ok(css.includes(`.seat-keys .k${i} { background: var(--k${i}); }`)); }
  assert.deepEqual(css.match(/[^\n]*\.core \{[^}]*stroke: [^}]*/g).map((x) => /stroke: ([^;]+)/.exec(x)[1]), ["var(--who)"]); // every line is drawn with it
});

test("the call marks in the rivers are thin and stay on the blank margin of the tiles", () => {
  const css = read("arena.css"), rule = /\.seam \{ --ln: clamp\(([\d.]+)px, ([\d.]+)cqw, ([\d.]+)px\); --rim: ([\d.]+)px; \}/.exec(css), plain = /max-resolution: 1\.2dppx\) \{ \.seam \{ --ln: ([\d.]+)px; \} \}/.exec(css);
  assert.ok(rule && plain); const [a, b, c, rim] = rule.slice(1).map(Number), clamp = (low, x, high) => Math.min(high, Math.max(low, x));
  // The nine of pin is printed closest to the edge: 5.6% of the tile's width. A tile is 5cqw wide; the table is 344 wide on a phone of 360.
  for (let table = 344; table <= 760; table += 4) { const cqw = table / 100, half = clamp(a, b * cqw, c) / 2 + rim; assert.ok(half / (5 * cqw) <= 0.056, `${table} ${half}`); }
  // On a plain computer screen the line is two pixels, so that one of them is wholly in the seat's colour.
  assert.equal(Number(plain[1]), 2); for (let table = 480; table <= 760; table += 4) assert.ok((1 + rim) / (table / 20) <= 0.056, String(table));
});
