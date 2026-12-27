// 牌理上到底有没有可能。只看题面上看得见的，把他的暗手一副一副配出来：配得出来的才叫可能，怎么配都配不出来的，机会就是 0。
// 配手牌的规矩：
//   一、只用没露面的牌（四枚减去场上看得见的、减去答题的人手里的），赤五也照没露面的算
//   二、张数对得上：副露几组，暗手就是十三减去三倍；加上荣和的那张，正好凑成四组面子一对雀头（立直的手另外算国士）
//   三、他真能荣和：听的牌里没有他自己打过的，也没有他最后一次打牌以后别家打过的（立直的，立直以后打过的都算）
//   四、荣和的那张真的还有，从哪儿来照题面说的算：您手里有的，就是打手里的那一张，没露面的可以全在他手里；您手里没有的，是别处来的，没露面的里面得留得出一张。四枚都用尽的牌，谁也和不出来
//   五、没有立直的手要有役。铳牌：牌山摸完了，您打的是最后一张，河底也是役，听牌就能和。打点、手役：役满和最后一张都不出题，配出来是役满的不算
// 同一副牌有几种拆法的，照收得最多的那种算
// 命令行：node able.mjs <题面，一行一个 JSON> <写到哪>，每行回一个结果
import fs from "node:fs";
import { pathToFileURL } from "node:url";

export const TILES = [..."mps"].flatMap((s) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => n + s)).concat([1, 2, 3, 4, 5, 6, 7].map((n) => n + "z"));
export const YAKU = ["tanyao", "honitsu", "chinitsu", "toitoi", "sanshoku", "ittsu", "chanta", "junchan", "sanankou", "doukou", "honroutou", "shousangen", "haku", "hatsu", "chun", "round", "seat"];
const at = (code) => "mpsz".indexOf(code[1]) * 9 + (code[0] === "0" ? 5 : Number(code[0])) - 1, yao = (i) => i > 26 || i % 9 === 0 || i % 9 === 8;
// 五十五种面子：0 到 33 是刻子，后面二十一种是顺子
const SETS = []; for (let i = 0; i < 34; i += 1) SETS.push([i, i, i]); for (let i = 0; i < 27; i += 1) if (i % 9 < 7) SETS.push([i, i + 1, i + 2]);
const RUN = new Map(SETS.map((s, g) => [s[0], g]).slice(34)), WITH = Array.from({ length: 34 }, (_, i) => SETS.map((s, g) => (s.includes(i) ? g : -1)).filter((g) => g >= 0));
const next = (i) => (i < 27 ? i - (i % 9) + ((i + 1) % 9) : i < 31 ? 27 + ((i - 26) % 4) : 31 + ((i - 30) % 3));

/* 题面 → 没露面的、答题的人手里的、他的副露、他不能荣和的牌 */
export function view(q, seat = q.target[0]) {
  const un = new Int8Array(34).fill(4), own = new Int8Array(34), red = [1, 1, 1], melds = [], mine = new Set(); let since = new Set(), reach = false, lit = 0;
  const see = (code) => { un[at(code)] -= 1; if (code[0] === "0") red["mps".indexOf(code[1])] = 0; };
  see(q.dora); q.hand.forEach((c) => { see(c); own[at(c)] += 1; });
  for (const [what, who, tile, used] of q.ev) {
    if (what === "t" && tile) { see(tile); own[at(tile)] += 1; }
    if (what === "r" && who === seat) reach = true;
    if (what === "d") { if (who === q.me) own[at(tile)] -= 1; else see(tile); if (who === seat) { mine.add(at(tile)); if (!reach) since = new Set(); else if (reach === true) { reach = 2; since = new Set(); } } else since.add(at(tile)); }
    if (what === "c" || what === "p") {
      used.forEach((c) => { if (who === q.me) own[at(c)] -= 1; else see(c); });
      if (who === seat) { const all = used.concat(tile), low = Math.min(...all.map(at)); melds.push(what === "p" ? low : RUN.get(low)); lit += all.filter((c) => c[0] === "0").length; since = new Set(); }
    }
  }
  const wind = 27 + ((seat - q.oya + 4) % 4), dora = next(at(q.dora));
  return { un, own, red, melds, reach: Boolean(reach), out: new Set([...mine, ...since]), winds: [27 + q.wind, wind], dealer: wind === 27, dora, last: q.ev.filter((e) => e[0] === "t").length > 69, lit: lit + melds.reduce((n, g) => n + SETS[g].filter((i) => i === dora).length, 0), need: 4 - melds.length };
}

/* 一种拆法：groups 是暗的几组（第 place 组是荣和凑成的，-1 是单骑），pair 是雀头。回 [役的位, 几翻（不算宝牌），几符]；役满回 null */
function weigh(v, groups, pair, place, won) {
  const all = groups.concat(v.melds); let mask = 0, han = 0, trips = 0, shut = 0, runs = 0, kos = 0, yaoAll = yao(pair), yaoAny = yao(pair), edge = yao(pair), honor = pair > 26, suits = pair < 27 ? 1 << Math.floor(pair / 9) : 0, fu = 20, dragons = 0, winds = 0;
  for (let j = 0; j < all.length; j += 1) {
    const g = all[j], ko = g < 34, i = SETS[g][0];
    if (i > 26) honor = true; else suits |= 1 << Math.floor(i / 9);
    if (ko) { trips += 1; if (i < 27) kos |= 1 << i; const closed = j < groups.length && j !== place; if (closed) shut += 1; fu += (yao(i) ? 2 : 1) * (closed ? 4 : 2); if (yao(i)) yaoAny = true; else { yaoAll = false; edge = false; } if (i > 30) dragons += 1; else if (i > 26) winds += 1; for (let k = 12; k < 17; k += 1) if (i === (k < 15 ? 19 + k : v.winds[k - 15])) { mask |= 1 << k; han += 1; } }
    else { runs |= 1 << i; yaoAll = false; if (i % 9 === 0 || i % 9 === 6) yaoAny = true; else edge = false; }
  }
  if (dragons === 3 || winds === 4 || (winds === 3 && pair > 26 && pair < 31) || !suits || (yaoAll && !honor)) return null; // 役满
  if (![...all.flatMap((g) => SETS[g]), pair].some((i) => ![19, 20, 21, 23, 25, 32].includes(i))) return null; // 绿一色
  const add = (k, n) => { mask |= 1 << k; han += n; };
  if (!yaoAny) add(0, 1);
  if ((suits & (suits - 1)) === 0) { if (honor) add(1, 2); else add(2, 5); }
  if (trips === 4) add(3, 2);
  if (runs & (runs >> 9) & (runs >> 18)) add(4, 1);
  if ([0, 9, 18].some((b) => ((runs >> b) & 73) === 73)) add(5, 1);
  if (yaoAll) add(10, 2); else if (edge) { if (honor) add(6, 1); else add(7, 2); }
  if (shut > 2) add(8, 2);
  if (kos & (kos >> 9) & (kos >> 18)) add(9, 2);
  if (dragons === 2 && pair > 30) add(11, 2);
  if (pair > 30) fu += 2; v.winds.forEach((w) => { if (w === pair) fu += 2; });
  if (place < 0) fu += 2; else if (groups[place] > 33) { const i = SETS[groups[place]][0]; if (won === i + 1 || (won === i + 2 && i % 9 === 0) || (won === i && i % 9 === 6)) fu += 2; }
  return [mask, han, fu === 20 ? 30 : Math.ceil(fu / 10) * 10];
}
const pay = (han, fu, dealer) => { const raw = fu * 2 ** (2 + han), unit = han > 10 ? 6000 : han > 7 ? 4000 : han > 5 ? 3000 : han > 4 || raw > 2000 ? 2000 : raw; return Math.ceil((unit * (dealer ? 6 : 4)) / 100) * 100; };

/* c（暗手加上荣和的那张，need 组面子一对雀头）的每一种拆法 */
function splits(c, need, visit) {
  const go = (i, left, groups, pair) => {
    while (i < 34 && !c[i]) i += 1;
    if (i === 34) { if (!left && pair >= 0) visit(groups, pair); return; }
    if (left && c[i] > 2) { c[i] -= 3; go(i, left - 1, groups.concat(i), pair); c[i] += 3; }
    if (left && i < 27 && i % 9 < 7 && c[i + 1] && c[i + 2]) { c[i] -= 1; c[i + 1] -= 1; c[i + 2] -= 1; go(i, left - 1, groups.concat(RUN.get(i)), pair); c[i] += 1; c[i + 1] += 1; c[i + 2] += 1; }
    if (pair < 0 && c[i] > 1) { c[i] -= 2; go(i, left, groups, i); c[i] += 2; }
  };
  go(0, need, [], -1);
}
/* c 荣和 won，收得最多的那种拆法：[役的位, 几翻, 几符, 几点]；bonus 是宝牌、赤牌一共几翻。没有役回 null，役满回 0 */
export function best(v, c, won, bonus) {
  let top = null, full = false;
  splits(c, v.need, (groups, pair) => {
    const places = pair === won ? [-1] : []; groups.forEach((g, j) => { if (SETS[g].includes(won) && groups.indexOf(g) === j) places.push(j); });
    for (const place of places) { const x = weigh(v, groups, pair, place, won); if (!x) { full = true; continue; } if (!x[1]) continue; const han = x[1] + bonus, paid = pay(han, x[2], v.dealer); if (!top || paid > top[3] || (paid === top[3] && han > top[1])) top = [x[0], han, x[2], paid]; }
  });
  return full || (top && top[1] > 12) ? 0 : top;
}
function complete(c, need) { for (let p = 0; p < 34; p += 1) if (c[p] > 1) { c[p] -= 2; const ok = whole(c, need, 0); c[p] += 2; if (ok) return true; } return false; }
function whole(c, need, i) {
  while (i < 34 && !c[i]) i += 1;
  if (i === 34) return true;
  if (c[i] > 2) { c[i] -= 3; const ok = whole(c, need, i); c[i] += 3; if (ok) return true; }
  if (i < 27 && i % 9 < 7 && c[i + 1] && c[i + 2]) { c[i] -= 1; c[i + 1] -= 1; c[i + 2] -= 1; const ok = whole(c, need, i); c[i] += 1; c[i + 1] += 1; c[i + 2] += 1; if (ok) return true; }
  return false;
}
const near = (h, t) => h[t] || (t < 27 && ((t % 9 > 0 && h[t - 1]) || (t % 9 < 8 && h[t + 1])));
/* 暗手 h 听哪些牌（自己已经有四枚的不算） */
export function waits(h, need) { const list = []; for (let t = 0; t < 34; t += 1) if (h[t] < 4 && near(h, t)) { h[t] += 1; if (complete(h, need)) list.push(t); h[t] -= 1; } if (need === 4 && !list.length) { let pairs = 0, one = -1, odd = 0; for (let i = 0; i < 34; i += 1) if (h[i] === 2) pairs += 1; else if (h[i] === 1) { odd += 1; one = i; } if (pairs === 6 && odd === 1) list.push(one); } return list; }
/* 听的牌里有没有他不能和的：有就是振听，这一刻谁打什么他都荣和不了 */
function barred(v, h) { for (const t of v.out) if (h[t] < 4 && near(h, t)) { h[t] += 1; const hit = complete(h, v.need); h[t] -= 1; if (hit) return true; } return false; }

/* 把“荣和 won”的手一副一副配出来：先定荣和的那张在哪一组，再配别的几组和雀头。cap 是每种牌最多能用几张。visit 回 true 就停。
   order：别的几组照什么先后试；pairs：雀头照什么先后试 */
function build(v, won, cap, visit, order = null, pairs = null) {
  const c = new Int8Array(34), G = order || SETS.map((_, g) => g), P = pairs || TILES.map((_, i) => i), take = (g) => { const [a, b, d] = SETS[g]; c[a] += 1; c[b] += 1; c[d] += 1; if (c[a] <= cap[a] && c[b] <= cap[b] && c[d] <= cap[d]) return true; c[a] -= 1; c[b] -= 1; c[d] -= 1; return false; }, drop = (g) => SETS[g].forEach((i) => { c[i] -= 1; });
  const rest = (from, left, groups, then) => { if (!left) return then(groups); for (let j = from; j < G.length; j += 1) if (take(G[j])) { const stop = rest(j, left - 1, groups.concat(G[j]), then); drop(G[j]); if (stop) return true; } return false; };
  c[won] += 2; if (c[won] <= cap[won] && rest(0, v.need, [], (groups) => visit(c, groups, won, -1))) return true; c[won] -= 2;
  if (v.need) for (const g of WITH[won]) if (take(g)) {
    if (g > 33) { const i = SETS[g][0], other = won === i ? i + 3 : won === i + 2 ? i - 1 : -1; if (other >= 0 && Math.floor(other / 9) === Math.floor(i / 9) && v.out.has(other)) { drop(g); continue; } } // 两面的另一头他和不了，这副搭子就是振听
    const stop = P.some((p) => { if (g < 34 && v.out.has(p)) return false; /* 双碰的另一对他和不了 */ c[p] += 2; const ok = c[p] <= cap[p] && rest(0, v.need - 1, [g], (groups) => visit(c, groups, p, 0)); c[p] -= 2; return ok; });
    drop(g); if (stop) return true;
  }
  return false;
}
/* 赤五：暗的里面五有几张，最少、最多有几张是赤的 */
function reds(v, c) { let low = 0, high = 0; for (let s = 0; s < 3; s += 1) { const i = 9 * s + 4, plain = v.un[i] - v.red[s]; if (c[i] > plain) low += 1; if (c[i] && v.red[s]) high += 1; } return [low, high]; }

/* 配手牌的时候，每种牌最多能用几张（他的暗手加上荣和的那一张）。您手里有这张，荣和的就是您手里的，比没露面的多一张；没有的，荣和的那张也得从没露面的里面出 */
export function supply(v, won) { const cap = Int8Array.from(v.un); if (v.own[won] > 0) cap[won] += 1; return cap; }
/* 打点：q.tile 打给他，他能收哪几种点数 */
export function pays(q) {
  const v = view(q), won = at(q.tile), found = new Set(), seen = new Map(), cap = supply(v, won); if (cap[won] < 1) return [];
  build(v, won, cap, (c, groups, pair, place) => {
    const x = weigh(v, groups, pair, place, won); if (!x || !x[1]) return false;
    const [low, high] = reds(v, c), lit = v.lit + c[v.dora]; let fresh = false;
    for (let r = low; r <= high; r += 1) if (!found.has(pay(x[1] + lit + r, x[2], v.dealer))) fresh = true;
    if (!fresh) return false;
    const key = c.join(""); if (seen.has(key)) return false;
    c[won] -= 1; const no = barred(v, c); c[won] += 1; seen.set(key, true); if (no) return false;
    for (let r = low; r <= high; r += 1) { const top = best(v, c, won, lit + r); if (top) found.add(top[3]); }
    return false;
  });
  return [...found].sort((a, b) => a - b);
}

/* 手役：哪些役荣和得出来（没有的不列）；none：有没有可能一个役都没有 */
export function yakus(q) {
  const v = view(q), found = new Set(), cap = Int8Array.from(v.un, (n, i) => n + (v.own[i] > 0 ? 1 : 0)), alive = (i, c) => c[i] <= v.un[i];
  // 除了荣和的那张，别的都不能超过没露面的
  const fits = (c, won) => { for (let i = 0; i < 34; i += 1) if (i !== won && !alive(i, c)) return false; return true; };
  const only = (ok) => SETS.map((_, g) => g).filter((g) => SETS[g].every(ok)), pairsOf = (ok) => TILES.map((_, i) => i).filter(ok), tries = [];
  const suit = (s) => (i) => Math.floor(i / 9) === s, end = (g) => (g < 34 ? yao(g) : SETS[g][0] % 9 === 0 || SETS[g][0] % 9 === 6);
  tries.push([0, only((i) => !yao(i)), pairsOf((i) => !yao(i)), []]);
  for (let s = 0; s < 3; s += 1) { tries.push([1, only((i) => suit(s)(i) || i > 26), pairsOf((i) => suit(s)(i) || i > 26), []]); tries.push([2, only(suit(s)), pairsOf(suit(s)), []]); }
  tries.push([3, only(() => true).filter((g) => g < 34), null, []], [8, null, null, []], [6, only(() => true).filter(end), pairsOf(yao), []], [7, only((i) => i < 27).filter(end), pairsOf((i) => i < 27 && yao(i)), []], [10, only(yao).filter((g) => g < 34), pairsOf(yao), []]);
  for (let i = 0; i < 7; i += 1) tries.push([4, null, null, [i, i + 9, i + 18].map((x) => RUN.get(x))]);
  for (const b of [0, 9, 18]) tries.push([5, null, null, [b, b + 3, b + 6].map((x) => RUN.get(x))]);
  for (let i = 0; i < 9; i += 1) tries.push([9, null, null, [i, i + 9, i + 18]]);
  for (let i = 31; i < 34; i += 1) tries.push([11, null, [i], [31, 32, 33].filter((x) => x !== i)]);
  for (let k = 12; k < 17; k += 1) tries.push([k, null, null, [k < 15 ? 19 + k : v.winds[k - 15]]]);
  for (const [k, groups, pairs, must] of tries) {
    if (found.has(k)) continue;
    const left = must.filter((g) => !v.melds.includes(g)); if (left.length > v.need) continue;
    any(v, cap, left, groups, pairs, (c, list, pair) => {
      for (let won = 0; won < 34; won += 1) {
        if (!c[won] || !fits(c, won)) continue;
        const places = pair === won ? [-1] : []; list.forEach((g, j) => { if (SETS[g].includes(won) && list.indexOf(g) === j) places.push(j); });
        if (!places.some((p) => { const x = weigh(v, list, pair, p, won); return x && (x[0] >> k) & 1; })) continue;
        const top = best(v, c, won, v.lit + c[v.dora]); if (!top || !((top[0] >> k) & 1)) continue;
        c[won] -= 1; const no = barred(v, c); c[won] += 1; if (no) continue;
        found.add(k); return true;
      }
      return false;
    });
  }
  // 一个役都没有：听牌，听的哪张和出来都没有役
  const none = any(v, cap, [], null, null, (c, list, pair) => {
    for (let won = 0; won < 34; won += 1) {
      if (!c[won] || !fits(c, won)) continue;
      const first = best(v, c, won, 0); if (first !== null) continue;
      c[won] -= 1; const all = waits(c, v.need), bare = all.every((t) => { c[t] += 1; const x = best(v, c, t, 0); c[t] -= 1; return x === null; }); c[won] += 1; if (bare) return true;
    }
    return false;
  });
  return { yaku: [...found].sort((a, b) => a - b).map((k) => YAKU[k]), none };
}
/* 配 need 组面子加一对雀头，must 里的几组一定要有。visit 回 true 就停 */
function any(v, cap, must, groups, pairs, visit) {
  const c = new Int8Array(34), G = groups || SETS.map((_, g) => g), P = pairs || TILES.map((_, i) => i), take = (g) => { const [a, b, d] = SETS[g]; c[a] += 1; c[b] += 1; c[d] += 1; if (c[a] <= cap[a] && c[b] <= cap[b] && c[d] <= cap[d]) return true; c[a] -= 1; c[b] -= 1; c[d] -= 1; return false; }, drop = (g) => SETS[g].forEach((i) => { c[i] -= 1; });
  const rest = (from, left, list) => { if (!left) return P.some((p) => { c[p] += 2; const ok = c[p] <= cap[p] && visit(c, list, p); c[p] -= 2; return ok; }); for (let j = from; j < G.length; j += 1) if (take(G[j])) { const stop = rest(j, left - 1, list.concat(G[j])); drop(G[j]); if (stop) return true; } return false; };
  const lay = (j, list) => { if (j === must.length) return rest(0, v.need - must.length, list); if (!take(must[j])) return false; const stop = lay(j + 1, list.concat(must[j])); drop(must[j]); return stop; };
  return lay(0, []);
}

/* 铳牌：哪些牌他有可能荣和。回能和的那几种（一种都没有露完、也不是现物的里面） */
export function rons(q) {
  const v = view(q), list = [];
  for (let won = 0; won < 34; won += 1) if (!v.out.has(won) && v.un[won] + v.own[won] > 0 && canRon(v, won)) list.push(TILES[won]);
  return list;
}
export function canRon(v, won) {
  const cap = supply(v, won);
  // 先试离得远的几组，容易配出不振听的手
  const far = SETS.map((_, g) => g).sort((a, b) => apart(b, won) - apart(a, won)), pairs = TILES.map((_, i) => i).sort((a, b) => (Math.floor(b / 9) !== Math.floor(won / 9)) - (Math.floor(a / 9) !== Math.floor(won / 9)));
  const good = (c) => { c[won] -= 1; const no = barred(v, c); c[won] += 1; return !no; };
  if (v.reach) return build(v, won, cap, good, far, pairs) || orphans(v, won);
  // 有役的才算。役牌最好配，先试
  for (const i of [31, 32, 33, ...v.winds]) if (v.need && cap[i] > 2 && i !== won && !v.melds.includes(i) && !v.out.has(i)) { const c2 = Int8Array.from(cap); c2[i] -= 3; const w = { ...v, need: v.need - 1, melds: v.melds.concat(i) }; if (build(w, won, c2, (c) => { c[i] += 3; c[won] -= 1; const no = barred(v, c); c[won] += 1; c[i] -= 3; return !no; }, far, pairs)) return true; }
  return build(v, won, cap, (c, groups, pair, place) => { const x = v.last ? null : weigh(v, groups, pair, place, won); return Boolean(x === null || x[1]) && good(c); }, far, pairs);
}
const apart = (g, won) => (won > 26 || SETS[g][0] > 26 || Math.floor(SETS[g][0] / 9) !== Math.floor(won / 9) ? 9 : Math.abs(SETS[g][1] - won) > 4 ? 5 : 0);
/* 国士：别的十二种幺九都还拿得到，其中一种拿得到两枚；要不就是十三面 */
function orphans(v, won) { if (!yao(won)) return false; const ends = TILES.map((_, i) => i).filter(yao), others = ends.filter((i) => i !== won); return others.every((i) => v.un[i] > 0) && (others.some((i) => v.un[i] > 1) || (v.un[won] > (v.own[won] ? 0 : 1) && ends.every((i) => !v.out.has(i)))); }

/* 一点读：副露三组、四组的，暗手只剩四张、一张，能同时听的牌有限。把每一副配出来，回能荣和的那几组（写成 "3m,6m"，照牌的先后） */
export function groupsOf(q) {
  const v = view(q); if (v.need > 1) return null;
  const all = new Set(), h = new Int8Array(34), size = 3 * v.need + 1;
  const go = (from, left) => {
    if (!left) { const list = waits(h, v.need); if (!list.length || list.some((t) => v.out.has(t))) return; const can = list.filter((t) => { if (v.un[t] + v.own[t] - h[t] < 1) return false; h[t] += 1; const x = v.last ? 0 : best(v, h, t, 0); h[t] -= 1; return x !== null; }); if (can.length) all.add(can.map((t) => TILES[t]).join()); return; }
    for (let i = from; i < 34; i += 1) if (h[i] < v.un[i]) { h[i] += 1; go(i, left - 1); h[i] -= 1; }
  };
  go(0, size); return [...all];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , from, to] = process.argv, rows = fs.readFileSync(from, "utf8").split("\n").filter(Boolean).map((x) => JSON.parse(x)), part = Number(process.env.PART || 0), of = Number(process.env.OF || 1);
  fs.writeFileSync(to, rows.map((q, i) => (i % of !== part ? "" : JSON.stringify(q.mode === "yaku" ? yakus(q) : q.mode.startsWith("value") ? { pays: pays(q) } : { rons: rons(q), ...(q.mode === "multi" ? { groups: groupsOf(q) } : {}) }))).join("\n") + "\n");
}
