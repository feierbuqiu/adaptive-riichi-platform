// 他手里可能是哪些牌：照题面看得见的，把他听着牌的暗手全部摆出来，一副不漏，再归成几种结果。
//   铳牌：每一副能荣和哪几张，就是一种结果，比如 "3m,6m"。手役：每一副荣和时有哪些役，就是一种结果
// 为什么要这个：每个选项单独看都有可能，几个机会放在一起，却不一定能同时成立。比如他能荣和一索的时候一定也能荣和四索，那一索的机会就不能比四索还高；
// 清一色和混一色不会一起有，两个机会加起来就不能超过 100%。要让一整组数站得住，只有一个办法：几种结果各占几成，每个选项的机会都从这一份里加出来（hull.mjs）
// 摆牌的规矩和 able.mjs 一样，写法是另一套：
//   副露一组到三组的，暗手十张、七张、四张：几组面子加一对雀头的全部配法先列成一张大表，一道题筛一遍
//   没有副露的（立直），十三张：一门花色一门花色地摆。听的牌只会在一门里（这门余一张），或者在两门里（两门各余两张，一门出雀头），另外算七对子、国士
// 每种结果带着 n：没露面的牌里随便抽，抽成这种结果的手有多少种抽法，算远近的时候拿它当底子
import { view, TILES, YAKU } from "./able.mjs";

const yao = (i) => i > 26 || i % 9 === 0 || i % 9 === 8, CHOOSE = [[1, 0, 0, 0, 0], [1, 1, 0, 0, 0], [1, 2, 1, 0, 0], [1, 3, 3, 1, 0], [1, 4, 6, 4, 1]];
const GROUP = []; for (let i = 0; i < 34; i += 1) GROUP.push([i, i, i]); for (let i = 0; i < 27; i += 1) if (i % 9 < 7) GROUP.push([i, i + 1, i + 2]);
const HIGH = 2 ** 27, join = (lo, hi) => lo + hi * HIGH; // 一组牌写成一个数：低 27 位是数牌，高 7 位是字牌
export const listOf = (key) => { const lo = key % HIGH, hi = Math.floor(key / HIGH), out = []; for (let i = 0; i < 27; i += 1) if ((lo >> i) & 1) out.push(i); for (let i = 0; i < 7; i += 1) if ((hi >> i) & 1) out.push(27 + i); return out; };
export const keyOf = (list) => list.reduce((sum, i) => sum + 2 ** i, 0);

/* ---- 副露的：大表 ---- */
let seed = 987654321; const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return seed ^ (seed >>> 13); }, R1 = Int32Array.from({ length: 34 }, () => rand() | 1), R2 = Int32Array.from({ length: 34 }, () => rand() | 1), grids = {};
// 一行是一种拆法：need 组面子（从小到大）加一对雀头。同一副暗手只编一个号；每种拆法去掉一张，就是一副听着这张的暗手
function grid(need) {
  if (grids[need]) return grids[need];
  const G = [], P = [], c = new Int8Array(34);
  const lay = (from, left, now) => { if (!left) { for (let p = 0; p < 34; p += 1) if (c[p] < 3) { for (const g of now) G.push(g); P.push(p); } return; } for (let g = from; g < 55; g += 1) { const [x, y, z] = GROUP[g]; c[x] += 1; c[y] += 1; c[z] += 1; if (c[x] < 5 && c[y] < 5 && c[z] < 5) lay(g, left - 1, now.concat(g)); c[x] -= 1; c[y] -= 1; c[z] -= 1; } };
  lay(0, need, []);
  // 同一副完成的手，几种拆法排在一起：先给每一行算出两个指纹（每种牌的张数乘一个随机数，加起来），照指纹排
  const n = P.length, countOf = (r) => { c.fill(0); for (let j = 0; j < need; j += 1) for (const i of GROUP[G[r * need + j]]) c[i] += 1; c[P[r]] += 2; return c; }, a1 = new Int32Array(n), a2 = new Int32Array(n);
  for (let r = 0; r < n; r += 1) { countOf(r); for (let i = 0; i < 34; i += 1) if (c[i]) { a1[r] = (a1[r] + Math.imul(c[i], R1[i])) | 0; a2[r] = (a2[r] + Math.imul(c[i], R2[i])) | 0; } }
  const order = Array.from({ length: n }, (_, r) => r).sort((x, y) => a1[x] - a1[y] || a2[x] - a2[y] || x - y), T = { need, n, G: new Int8Array(n * need), P: new Int8Array(n) }, first = [], won = [], hand = [], start = [], bits = 2 ** (need > 2 ? 24 : 20), slot = new Int32Array(bits).fill(-1), k1 = [], k2 = [], from = [], by = [], lo = [], hi = [], words = Array.from({ length: 5 }, () => []);
  order.forEach((was, r) => {
    for (let j = 0; j < need; j += 1) T.G[r * need + j] = G[was * need + j]; T.P[r] = P[was];
    if (r && a1[was] === a1[order[r - 1]] && a2[was] === a2[order[r - 1]]) return;
    countOf(was); first.push(r); start.push(won.length); const w = [0, 0, 0, 0, 0];
    for (let i = 0; i < 34; i += 1) if (c[i]) {
      w[i >> 3] |= ((1 << c[i]) - 1) << (4 * (i & 7));
      const x = (a1[was] - R1[i]) | 0, y = (a2[was] - R2[i]) | 0; let s = (x ^ (x >>> 15)) & (bits - 1); while (slot[s] >= 0 && (k1[slot[s]] !== x || k2[slot[s]] !== y)) s = (s + 1) & (bits - 1);
      if (slot[s] < 0) { slot[s] = k1.length; k1.push(x); k2.push(y); from.push(r); by.push(i); lo.push(0); hi.push(0); }
      const id = slot[s]; if (i < 27) lo[id] |= 1 << i; else hi[id] |= 1 << (i - 27); won.push(i); hand.push(id);
    }
    w.forEach((x, j) => words[j].push(x));
  });
  first.push(n); start.push(won.length);
  Object.assign(T, { whole: first.length - 1, first: Int32Array.from(first), start: Int32Array.from(start), B: words.map((x) => Int32Array.from(x)), won: Int8Array.from(won), hand: Int32Array.from(hand), hands: k1.length, from: Int32Array.from(from), by: Int8Array.from(by), lo: Int32Array.from(lo), hi: Int8Array.from(hi) });
  // 每种拆法自己的几样事，和题面没有关系的先算好
  const F = { trips: new Int8Array(n), runs: new Int32Array(n), kos: new Int32Array(n), winds: new Int8Array(n), edge: new Int8Array(n), old: new Int8Array(n), simple: new Int8Array(n), suits: new Int8Array(n) };
  for (let r = 0; r < n; r += 1) {
    const p = T.P[r]; let edge = yao(p), old = yao(p), simple = !yao(p), suits = p < 27 ? 1 << Math.floor(p / 9) : 8;
    for (let j = 0; j < need; j += 1) { const g = T.G[r * need + j], i = GROUP[g][0]; suits |= i < 27 ? 1 << Math.floor(i / 9) : 8; if (g < 34) { F.trips[r] += 1; if (i < 27) F.kos[r] |= 1 << i; else F.winds[r] |= 1 << (i - 27); if (yao(i)) simple = false; else { edge = false; old = false; } } else { F.runs[r] |= 1 << i; old = false; if (i % 9 === 0 || i % 9 === 6) simple = false; else edge = false; } }
    F.edge[r] = edge; F.old[r] = old; F.simple[r] = simple; F.suits[r] = suits;
  }
  T.F = F; const size = T.hands; T.got = new Int32Array(size); T.top = new Int8Array(size); T.lab = new Int32Array(size); T.mark = new Int32Array(size).fill(-1); T.tick = 0;
  return (grids[need] = T);
}
export function handAt(T, id) { const c = new Int8Array(34), r = T.from[id]; for (let j = 0; j < T.need; j += 1) for (const i of GROUP[T.G[r * T.need + j]]) c[i] += 1; c[T.P[r]] += 2; c[T.by[id]] -= 1; return c; }
const many = (B, w, t) => 32 - Math.clz32((B[t >> 3][w] >>> (4 * (t & 7))) & 15), three = (m) => (m & (m >> 9) & (m >> 18)) !== 0, line = (m) => (m & 73) === 73 || ((m >> 9) & 73) === 73 || ((m >> 18) & 73) === 73, count = (x) => { let n = 0; for (; x; x &= x - 1) n += 1; return n; };

/* 题面 → 副露家每一副听着牌的暗手，each(大表, 第几副, 是不是振听, 抽法有多少种)。
   不带 labels：T.got、T.top 是能荣和的几张。带 labels：T.lab 是荣和时有哪些役（役满是 -1）；听的牌里有四枚都看得见的，和它才有的役不算，也不能算“一个役都没有”，记在第 18 位 */
function sweep(v, labels, each) {
  const T = grid(v.need), { need, B, G, P, F, first, start, won, hand, got, top, lab, mark } = T, { un, own } = v, W = new Int32Array(5), tick = (T.tick += 1), touched = [], nums = [];
  for (let i = 0; i < 34; i += 1) W[i >> 3] |= ((1 << Math.min(4, un[i] + (labels || own[i] > 0 ? 1 : 0))) - 1) << (4 * (i & 7));
  let outLo = 0, outHi = 0; for (const t of v.out) if (t < 27) outLo |= 1 << t; else outHi |= 1 << (t - 27);
  // 副露那几组自己的几样事
  let suits = 0, trips = 0, runs = 0, kos = 0, winds = 0, edge = true, old = true, simple = true, fu0 = 20; for (const g of v.melds) { const i = GROUP[g][0]; suits |= i < 27 ? 1 << Math.floor(i / 9) : 8; if (g < 34) { trips += 1; fu0 += yao(i) ? 4 : 2; if (i < 27) kos |= 1 << i; else winds |= 1 << (i - 27); if (yao(i)) simple = false; else { edge = false; old = false; } } else { runs |= 1 << i; old = false; if (i % 9 === 0 || i % 9 === 6) simple = false; else edge = false; } }
  const worthOf = (i) => (i > 30 ? 1 : 0) + (v.winds[0] === i ? 1 : 0) + (v.winds[1] === i ? 1 : 0), [windA, windB] = v.winds.map((w) => 1 << (w - 27)), greenOpen = v.melds.every((g) => GROUP[g].every((i) => GREEN.has(i)));
  let mask = 0, han = 0, big = false; // 一种拆法里，和荣和的是哪张没有关系的役
  const judge = (r, w) => {
    const S = suits | F.suits[r], one = S & 7, flush = one !== 0 && (one & (one - 1)) === 0, wd = winds | F.winds[r], ru = runs | F.runs[r], p = P[r], all = old && F.old[r] === 1; mask = 0; han = 0;
    big = (wd >> 4) === 7 || count(wd & 15) === 4 || (count(wd & 15) === 3 && p > 26 && p < 31) || !one || (all && !(S & 8)); if (big) return;
    if (flush && one === 4 && greenOpen) { big = true; for (let s = start[w]; s < start[w + 1] && big; s += 1) big = GREEN.has(won[s]); if (big) return; }
    if (simple && F.simple[r]) { mask |= 1; han += 1; }
    if (flush) { if (S & 8) { mask |= 2; han += 2; } else { mask |= 4; han += 5; } }
    if (trips + F.trips[r] === 4) { mask |= 8; han += 2; }
    if (three(ru)) { mask |= 16; han += 1; }
    if (line(ru)) { mask |= 32; han += 1; }
    if (all) { mask |= 1024; han += 2; } else if (edge && F.edge[r]) { if (S & 8) { mask |= 64; han += 1; } else { mask |= 128; han += 2; } }
    if (three(kos | F.kos[r])) { mask |= 512; han += 2; }
    if (p > 30 && count(wd >> 4) === 2) { mask |= 2048; han += 2; }
    if (wd >> 4) for (let k = 0; k < 3; k += 1) if ((wd >> (4 + k)) & 1) { mask |= 1 << (12 + k); han += 1; }
    if (wd & windA) { mask |= 1 << 15; han += 1; }
    if (wd & windB) { mask |= 1 << 16; han += 1; }
  };
  for (let w = 0; w < T.whole; w += 1) {
    if ((B[0][w] & ~W[0]) | (B[1][w] & ~W[1]) | (B[2][w] & ~W[2]) | (B[3][w] & ~W[3]) | (B[4][w] & ~W[4])) continue;
    // 比没露面的多用了一张的，只能是荣和的那一张。n：抽法，先不算这一张
    let over = -1, twice = false, n = 1; for (let s = start[w]; s < start[w + 1]; s += 1) { const i = won[s], c = many(B, w, i); if (c > un[i]) { if (over >= 0) { twice = true; break; } over = i; } else n *= CHOOSE[un[i]][c]; }
    if (twice) continue;
    let always = v.last, single = -1; // 哪张和出来都有役；只有单骑这张才有役（三暗刻）
    if (!labels && !always) { for (let r = first[w]; r < first[w + 1]; r += 1) { judge(r, w); if (big || mask) { always = true; break; } if (F.trips[r] > 2) single = P[r]; } if (!always && single < 0) continue; }
    for (let s = start[w]; s < start[w + 1]; s += 1) {
      const t = won[s], id = hand[s]; if (over >= 0 && over !== t) continue;
      const c = many(B, w, t), alive = c <= un[t] + (own[t] > 0 ? 1 : 0);
      if (!labels) { if (!alive || (!always && t !== single)) continue; if (mark[id] !== tick) { mark[id] = tick; got[id] = 0; top[id] = 0; touched.push(id); nums.push(over === t ? n * CHOOSE[un[t]][c - 1] : (n / CHOOSE[un[t]][c]) * CHOOSE[un[t]][c - 1]); } if (t < 27) got[id] |= 1 << t; else top[id] |= 1 << (t - 27); continue; }
      if (mark[id] !== tick) { mark[id] = tick; lab[id] = 0; touched.push(id); nums.push(over === t ? n * CHOOSE[un[t]][c - 1] : (n / CHOOSE[un[t]][c]) * CHOOSE[un[t]][c - 1]); }
      if (lab[id] < 0) continue;
      let best = -1, is = 0; const lit = v.lit + many(B, w, v.dora);
      for (let r = first[w]; r < first[w + 1] && is >= 0; r += 1) {
        judge(r, w); if (big) { is = -1; break; }
        let fu = fu0 + 2 * worthOf(P[r]); for (let j = 0; j < need; j += 1) { const g = G[r * need + j]; if (g < 34) fu += yao(g) ? 8 : 4; }
        for (let j = P[r] === t ? -1 : 0; j < need; j += 1) {
          let closed = F.trips[r], f = fu + 2; // j 是 -1：单骑
          if (j >= 0) { const g = G[r * need + j], i = GROUP[g][0]; if (j && G[r * need + j - 1] === g) continue; if (g < 34) { if (i !== t) continue; closed -= 1; f = fu - (yao(i) ? 4 : 2); } else { if (t < i || t > i + 2) continue; f = fu + (t === i + 1 || (t === i + 2 && i % 9 === 0) || (t === i && i % 9 === 6) ? 2 : 0); } }
          const m = closed > 2 ? mask | 256 : mask, h = closed > 2 ? han + 2 : han; if (!h) continue;
          const y = h + lit, paid = payFor(y, f === 20 ? 30 : Math.ceil(f / 10) * 10, v.dealer) * 100 + y; if (paid > best) { best = paid; is = m; }
        }
      }
      lab[id] = is < 0 ? -1 : lab[id] | (alive ? is : is ? 1 << 18 : 0);
    }
  }
  touched.forEach((id, i) => each(T, id, Boolean((T.lo[id] & outLo) | (T.hi[id] & outHi)), nums[i]));
}
const GREEN = new Set([19, 20, 21, 23, 25, 32]);
const payFor = (han, fu, dealer) => { const raw = fu * 2 ** (2 + han), unit = han > 12 ? 8000 : han > 10 ? 6000 : han > 7 ? 4000 : han > 5 ? 3000 : han > 4 || raw > 2000 ? 2000 : raw; return Math.ceil((unit * (dealer ? 6 : 4)) / 100) * 100; };

/* 随便一副听着牌的暗手（副露家的），不管有没有役、振不振听；摆不出来回 null */
export function anyTenpai(v) { const T = grid(v.need), c = new Int8Array(34); for (let k = 0, id = (v.un.reduce((s, n, i) => s * 5 + n + i, 7) >>> 0) % T.hands; k < T.hands; k += 1, id = (id + 104729) % T.hands) { c.set(handAt(T, id)); if (c.every((n, i) => n <= v.un[i])) return c; } return null; }

/* ---- 立直的：一门一门摆 ---- */
let SUIT = null;
// 一门九种牌，凑得成几组面子（zero）、几组面子加一对雀头（pair）的全部样子；去掉一张，就是余两张（two）、余一张（one）的样子，和它要哪几张
function suitTables() {
  if (SUIT) return SUIT;
  const zero = Array.from({ length: 5 }, () => new Map()), pair = Array.from({ length: 5 }, () => new Map()), sets = [...Array(9).keys()].map((i) => [i, i, i]).concat([...Array(7).keys()].map((i) => [i, i + 1, i + 2])), code = (c) => c.reduce((s, x) => s * 5 + x, 0);
  const lay = (from, a, c) => { zero[a].set(code(c), c.slice()); for (let p = 0; p < 9; p += 1) if (c[p] < 3) { c[p] += 2; pair[a].set(code(c), c.slice()); c[p] -= 2; } if (a < 4) for (let g = from; g < 16; g += 1) { sets[g].forEach((i) => { c[i] += 1; }); if (sets[g].every((i) => c[i] < 5)) lay(g, a + 1, c); sets[g].forEach((i) => { c[i] -= 1; }); } };
  lay(0, 0, Array(9).fill(0));
  const less = (list, shift) => list.map((m) => { const out = new Map(); for (const c of m.values()) for (let i = 0; i < 9; i += 1) if (c[i]) { c[i] -= 1; const k = code(c); if (!out.has(k)) out.set(k, { c: c.slice(), want: 0 }); out.get(k).want |= 1 << i; c[i] += 1; } return [...out.values()]; }).slice(shift);
  const two = less(zero, 1), one = less(pair, 0), isPair = pair.map((m) => new Set(m.keys()));
  two.forEach((list, a) => list.forEach((x) => { x.pair = isPair[a].has(code(x.c)); })); // a：two[a] 是 a + 1 组面子去掉一张，里面自己凑得成 a 组面子加一对雀头的
  SUIT = { zero: zero.map((m) => [...m.values()]), pair: pair.map((m) => [...m.values()].map((c) => ({ c, key: code(c) }))), two, one, code };
  // 有雀头、可是没有要的牌的（two 里没有它），want 是 0
  const wantOf = two.map((list) => new Map(list.map((x) => [code(x.c), x.want]))); SUIT.pair.forEach((list, a) => list.forEach((x) => { x.want = a < 4 ? wantOf[a].get(x.key) || 0 : 0; }));
  return SUIT;
}
/* 立直家的全部结果 → Map(能荣和的那几张, { n: 抽法有多少种, make: 摆得出来的一副 }) */
export function reachWorlds(v) {
  const S = suitTables(), un = v.un, own = v.own, need = v.need, fits = (c, s) => { for (let i = 0; i < 9; i += 1) if (c[i] > un[9 * s + i]) return false; return true; }, many = (c, s) => { let n = 1; for (let i = 0; i < 9; i += 1) if (c[i]) n *= CHOOSE[un[9 * s + i]][c[i]]; return n; };
  let outMask = [0, 0, 0]; for (const t of v.out) if (t < 27) outMask[Math.floor(t / 9)] |= 1 << (t % 9);
  const zero = [0, 1, 2].map((s) => S.zero.slice(0, need + 1).map((list) => { let n = 0, one = null; for (const c of list) if (fits(c, s)) { n += many(c, s); one ||= c; } return { n, one }; }));
  // 字牌：几组刻子；一对雀头加几组刻子
  const hz = Array.from({ length: need + 1 }, () => ({ n: 0, one: null })), hp = Array.from({ length: 7 }, () => Array.from({ length: need + 1 }, () => ({ n: 0, one: null })));
  const honors = (i, a, n, c, p) => { if (i === 7) { const x = p < 0 ? hz[a] : hp[p][a]; x.n += n; x.one ||= c.slice(); return; } honors(i + 1, a, n, c, p); const u = un[27 + i]; if (a < need && u > 2) { c[i] = 3; honors(i + 1, a + 1, n * CHOOSE[u][3], c, p); c[i] = 0; } if (p < 0 && u > 1) { c[i] = 2; honors(i + 1, a, n * CHOOSE[u][2], c, i); c[i] = 0; } };
  honors(0, 0, 1, Array(7).fill(0), -1);
  // 另外几门凑 a 组面子，有几种抽法；skip 是已经用掉的几门（3 是字牌）
  const rest = (skip, a) => { let n = 0, how = null; const parts = [0, 1, 2, 3].filter((s) => !skip.includes(s)), go = (j, left, m, now) => { if (j === parts.length) { if (!left) { n += m; how ||= now.slice(); } return; } for (let k = 0; k <= left; k += 1) { const x = parts[j] < 3 ? zero[parts[j]][k] : hz[k]; if (x.n) go(j + 1, left - k, m * x.n, now.concat([[parts[j], x.one]])); } }; go(0, a, 1, []); return { n, how }; }, memo = new Map(), restOf = (skip, a) => { const k = skip.join() + "|" + a; if (!memo.has(k)) memo.set(k, rest(skip, a)); return memo.get(k); };
  const found = new Map(), put = (key, n, make) => { const x = found.get(key); if (x) x.n += n; else found.set(key, { n, make }); }, lay = (parts) => { const c = new Int8Array(34); for (const [s, x] of parts) x.forEach((k, i) => { c[9 * s + i] += k; }); return c; };
  const can = (want, c, s) => { let m = 0; for (let i = 0; i < 9; i += 1) if ((want >> i) & 1 && un[9 * s + i] + own[9 * s + i] - c[i] > 0) m |= 1 << i; return m; };
  // 字牌里避开 skip 这几种，凑 a 组刻子
  const trips = (skip, a) => { let n = 0, one = null; const go = (j, left, k, c) => { if (j === 7) { if (!left) { n += k; one ||= c.slice(); } return; } go(j + 1, left, k, c); if (!skip.includes(j) && left && un[27 + j] > 2) { c[j] = 3; go(j + 1, left - 1, k * CHOOSE[un[27 + j]][3], c); c[j] = 0; } }; go(0, a, 1, Array(7).fill(0)); return { n, one }; };
  // 一、听的牌在一门里：这门余一张
  for (let s = 0; s < 3; s += 1) for (let a = 0; a <= need; a += 1) { const r = restOf([s], need - a); if (!r.n) continue; for (const x of S.one[a]) { if (x.want & outMask[s] || !fits(x.c, s)) continue; const m = can(x.want, x.c, s); if (m) put(m * 2 ** (9 * s), many(x.c, s) * r.n, () => lay([[s, x.c], ...r.how])); } }
  for (let i = 0; i < 7; i += 1) if (un[27 + i] > 0 && !v.out.has(27 + i) && un[27 + i] + own[27 + i] > 1) { // 单骑字牌
    // 别的字牌还能凑刻子，自己这张不行
    let n = 0, make = null; const keep = un[27 + i]; for (let a = 0; a <= need; a += 1) { const { n: m, one: c } = trips([i], a), r = restOf([3], need - a); if (m && r.n) { n += m * r.n * keep; make ||= () => { const h = lay([[3, c], ...r.how]); h[27 + i] += 1; return h; }; } }
    if (n) put(2 ** (27 + i), n, make);
  }
  // 二、两门各余两张：一门要牌，另一门出雀头；两门都凑得成雀头的，两边都听
  const pairs = [0, 1, 2].map((s) => S.pair.slice(0, need).map((list) => list.filter((x) => fits(x.c, s)).map((x) => ({ c: x.c, want: x.want, n: many(x.c, s) }))));
  const lone = [0, 1, 2].map((s) => S.two.slice(0, need).map((list) => list.filter((x) => !x.pair && !(x.want & outMask[s]) && fits(x.c, s)).map((x) => ({ c: x.c, m: can(x.want, x.c, s), n: many(x.c, s) })).filter((x) => x.m))); // 自己凑不成雀头的
  const heads = [0, 1, 2].map((s) => pairs[s].map((list) => { let n = 0, one = null; for (const x of list) { n += x.n; one ||= x.c; } return { n, one }; }));
  for (let s = 0; s < 3; s += 1) for (let a = 0; a < need; a += 1) {
    if (!lone[s][a].length) continue;
    // a：这门 a + 1 组面子去掉一张。别处还要 need - a - 1 组面子、一对雀头
    let n = 0, make = null;
    for (let y = 0; y < 3; y += 1) if (y !== s) for (let b = 0; b <= need - a - 1; b += 1) { const h = heads[y][b], r = h && h.n ? restOf([s, y], need - a - 1 - b) : null; if (r && r.n) { n += h.n * r.n; make ||= [[y, h.one], ...r.how]; } }
    for (let p = 0; p < 7; p += 1) for (let b = 0; b <= need - a - 1; b += 1) { const h = hp[p][b], r = h.n ? restOf([s, 3], need - a - 1 - b) : null; if (r && r.n) { n += h.n * r.n; make ||= [[3, h.one], ...r.how]; } }
    if (n) for (const x of lone[s][a]) put(x.m * 2 ** (9 * s), x.n * n, () => lay([[s, x.c], ...make]));
  }
  // 两门都凑得成雀头的：先照“听什么、几组面子”归在一起
  const both = [0, 1, 2].map((s) => pairs[s].map((list) => { const m = new Map(); for (const x of list) { if (x.want & outMask[s]) continue; const k = can(x.want, x.c, s) + (x.want ? 512 : 0); if (!m.has(k)) m.set(k, { n: 0, c: x.c }); m.get(k).n += x.n; } return m; }));
  const hb = Array.from({ length: need }, (_, b) => { const m = new Map(); for (let p = 0; p < 7; p += 1) { const h = hp[p][b]; if (!h.n || v.out.has(27 + p)) continue; m.set(p, { n: h.n, c: h.one, m: un[27 + p] + own[27 + p] > 2 ? 2 ** (27 + p) : 0 }); } return m; });
  for (let x = 0; x < 3; x += 1) for (let a = 0; a < need; a += 1) {
    for (let y = x + 1; y < 3; y += 1) for (let b = 0; a + b < need; b += 1) { const r = restOf([x, y], need - 1 - a - b); if (r.n) for (const [k, u] of both[x][a]) for (const [l, w] of both[y][b]) { if (!((k | l) & 512)) continue; const key = (k & 511) * 2 ** (9 * x) + (l & 511) * 2 ** (9 * y); if (key) put(key, u.n * w.n * r.n, () => lay([[x, u.c], [y, w.c], ...r.how])); } }
    for (let b = 0; a + b < need; b += 1) { const r = restOf([x, 3], need - 1 - a - b); if (r.n) for (const [k, u] of both[x][a]) for (const w of hb[b].values()) { const key = (k & 511) * 2 ** (9 * x) + w.m; if (key) put(key, u.n * w.n * r.n, () => lay([[x, u.c], [3, w.c], ...r.how])); } }
  }
  // 两对都是字牌的双碰；另外几组里也可以有字牌的刻子
  for (let p = 0; p < 7; p += 1) for (let o = p + 1; o < 7; o += 1) if (un[27 + p] > 1 && un[27 + o] > 1 && !v.out.has(27 + p) && !v.out.has(27 + o)) {
    const key = (un[27 + p] + own[27 + p] > 2 ? 2 ** (27 + p) : 0) + (un[27 + o] + own[27 + o] > 2 ? 2 ** (27 + o) : 0); if (!key) continue;
    let n = 0, make = null; for (let a = 0; a < need; a += 1) { const { n: m, one: c } = trips([p, o], a), r = restOf([3], need - 1 - a); if (m && r.n) { n += m * r.n; make ||= () => { const h = lay([[3, c], ...r.how]); h[27 + p] += 2; h[27 + o] += 2; return h; }; } }
    if (n) put(key, CHOOSE[un[27 + p]][2] * CHOOSE[un[27 + o]][2] * n, make);
  }
  if (need === 4) {
    // 七对子：六对加一张。和四组面子重的（两杯口的样子）听牌一样，不另算
    const twos = [...Array(34).keys()].filter((i) => un[i] > 1); if (twos.length > 6) for (let t = 0; t < 34; t += 1) if (!v.out.has(t) && un[t] > 0 && un[t] + own[t] > 1) { const six = twos.filter((i) => i !== t).sort((a, b) => (a % 3) - (b % 3)).slice(0, 6); if (six.length === 6) { const h = new Int8Array(34); six.forEach((i) => { h[i] = 2; }); h[t] = 1; if (!found.has(2 ** t)) put(2 ** t, 1, () => h); } }
    const ends = [...Array(34).keys()].filter(yao), gone = ends.filter((i) => un[i] < 1); // 国士
    if (gone.length === 0 && ends.every((i) => !v.out.has(i))) { const live = ends.filter((i) => un[i] + own[i] > 1); if (live.length) put(keyOf(live), 1, () => { const h = new Int8Array(34); ends.forEach((i) => { h[i] = 1; }); return h; }); }
    for (const t of ends) if (!v.out.has(t) && un[t] + own[t] > 0 && gone.every((i) => i === t)) { const two = ends.find((i) => i !== t && un[i] > 1); if (two !== undefined) put(2 ** t, 1, () => { const h = new Int8Array(34); ends.forEach((i) => { if (i !== t) h[i] = 1; }); h[two] = 2; return h; }); }
  }
  return found;
}

/* 铳牌：他能荣和的是哪几张，全部可能的结果。回 Map(键, { n, make })，键用 listOf 拆开 */
export function ronWorlds(q) {
  const v = view(q); if (v.reach && !v.melds.length) return reachWorlds(v);
  const found = new Map(); sweep(v, false, (T, id, stuck, n) => { if (stuck) return; const key = join(T.got[id], T.top[id]), x = found.get(key); if (x) x.n += n; else found.set(key, { n, make: () => handAt(T, id) }); });
  return found;
}
/* 手役：他荣和时有哪些役，全部可能的结果。键的第 k 位是第 k 种役（YAKU 的次序），第 17 位是一个都没有。有役可是振听的，和不了，不算；役满的不出题，也不算 */
export function yakuWorlds(q) {
  const v = view(q), found = new Map();
  sweep(v, true, (T, id, stuck, n) => { const all = T.lab[id], is = all & 131071; if (all < 0 || (is ? stuck : all)) return; const m = is || 1 << 17, x = found.get(m); if (x) x.n += n; else found.set(m, { n, make: () => handAt(T, id) }); });
  return found;
}
export const yakuNames = (key) => YAKU.filter((_, k) => (key >> k) & 1).concat((key >> 17) & 1 ? ["none"] : []);
export const tileNames = (key) => listOf(key).map((i) => TILES[i]);
