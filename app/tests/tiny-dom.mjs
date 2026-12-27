// Just enough of a browser to run the arena page in a test: elements, simple selectors, events.
// Errors inside a click come straight back to the test.
const VOID = new Set(["input", "br", "img", "meta", "link"]);

class El {
  constructor(tag) { this.tag = tag.toLowerCase(); this.attrs = new Map(); this.kids = []; this.parent = null; this.on = {}; this.text = null; }
  get tagName() { return this.tag.toUpperCase(); }
  setAttribute(key, value) { this.attrs.set(key, String(value)); if (key === "value") this.value = String(value); }
  getAttribute(key) { return this.attrs.has(key) ? this.attrs.get(key) : null; }
  removeAttribute(key) { this.attrs.delete(key); }
  flag(key, on) { if (on) this.attrs.set(key, ""); else this.attrs.delete(key); }
  get hidden() { return this.attrs.has("hidden"); } set hidden(on) { this.flag("hidden", on); }
  get disabled() { return this.attrs.has("disabled"); } set disabled(on) { this.flag("disabled", on); }
  get checked() { return this.attrs.has("checked"); } set checked(on) { this.flag("checked", on); }
  get className() { return this.getAttribute("class") || ""; } set className(value) { this.attrs.set("class", value); }
  get classList() {
    const has = () => new Set(this.className.split(/\s+/).filter(Boolean)), put = (set) => { this.className = [...set].join(" "); };
    return { contains: (x) => has().has(x), toggle: (x, on = !has().has(x)) => { const set = has(); if (on) set.add(x); else set.delete(x); put(set); return on; }, add: (x) => put(has().add(x)) };
  }
  append(...list) { for (const x of list) { if (x instanceof El) { x.remove(); x.parent = this; } this.kids.push(x instanceof El ? x : String(x)); } }
  replaceChildren(...list) { for (const x of this.kids) if (x instanceof El) x.parent = null; this.kids = []; this.append(...list); }
  remove() { if (this.parent) { this.parent.kids = this.parent.kids.filter((x) => x !== this); this.parent = null; } }
  get textContent() { return this.kids.map((x) => (x instanceof El ? x.textContent : x)).join(""); }
  set textContent(value) { this.replaceChildren(value); }
  addEventListener(type, run) { (this.on[type] ||= []).push(run); }
  fire(type, more = {}) { const event = { type, target: this, preventDefault() {}, ...more }; for (let el = this; el; el = el.parent) for (const run of el.on[type] || []) run(event); }
  click() { if (!this.disabled) this.fire("click"); }
  select() {}
  is(part) {
    const [, tag, rest] = /^([a-z0-9]*)(.*)$/i.exec(part);
    return (!tag || tag === this.tag) && (rest.match(/#[\w-]+|\.[\w-]+|\[[^\]]+\]/g) || []).every((x) => {
      if (x[0] === "#") return this.getAttribute("id") === x.slice(1);
      if (x[0] === ".") return this.classList.contains(x.slice(1));
      const [key, value] = x.slice(1, -1).split("=");
      return this.attrs.has(key) && (value === undefined || this.getAttribute(key) === value.replace(/"/g, ""));
    });
  }
  matches(selector) { const parts = selector.trim().split(/\s+/); if (!this.is(parts.pop())) return false; for (let el = this.parent; parts.length; el = el.parent) { if (!el) return false; if (el.is(parts.at(-1))) parts.pop(); } return true; }
  closest(selector) { for (let el = this; el; el = el.parent) if (el.matches(selector)) return el; return null; }
  querySelectorAll(selector) { const out = []; const walk = (el) => el.kids.forEach((x) => { if (x instanceof El) { if (x.matches(selector)) out.push(x); walk(x); } }); walk(this); return out; }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

export function openPage(html, extra = {}) {
  const root = new El("html"), stack = [root], body = html.slice(html.indexOf("<body"), html.indexOf("</body>") + 7);
  for (const [, close, tag, attrs = "", text] of body.matchAll(/<!--[\s\S]*?-->|<(\/?)([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi)) {
    if (text !== undefined) stack.at(-1).append(text);
    else if (tag && close) stack.pop();
    else if (tag) { const el = new El(tag); for (const [, key, value = ""] of attrs.matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) el.setAttribute(key, value); stack.at(-1).append(el); if (!VOID.has(el.tag)) stack.push(el); }
  }
  const store = new Map(), clip = [], ticks = [], loud = {};
  const window = {
    document: Object.assign(root, { body: root.querySelector("body"), documentElement: root, createElement: (tag) => new El(tag), createElementNS: (_, tag) => new El(tag), getElementById: (id) => root.querySelector(`#${id}`), execCommand: () => false }),
    localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => { store.set(key, String(value)); } },
    navigator: { clipboard: { writeText: async (text) => { clip.push(text); } } }, isSecureContext: true, scrollTo() {}, addEventListener: (type, run) => { (loud[type] ||= []).push(run); },
    Image: class { decode() { return Promise.resolve(); } }, TextEncoder, TextDecoder, Uint8Array, Uint32Array, crypto: globalThis.crypto, atob, btoa, setTimeout: (run) => setImmediate(run), clearTimeout, setInterval: (run) => { ticks.push(run); }, console, ...extra,
  };
  window.window = window; window.self = window;
  return { window, clip, ticks, loud, $: (selector) => root.querySelector(selector), $$: (selector) => root.querySelectorAll(selector) };
}
