// 副露的手荣和这一张有哪些役（不管宝牌）。和 able.mjs 是两套写法，用来互相核对
const last = (i) => i >= 27 || i % 9 === 0 || i % 9 === 8;
// 手里的牌拆成 need 副面子加一对
function splits(count, need) {
  const out = [];
  const go = (c, pair, sets) => {
    const i = c.findIndex((x) => x);
    if (i < 0) { if (sets.length === need) out.push({ pair, sets }); return; }
    const less = (...at) => { const d = c.slice(); at.forEach((x) => { d[x] -= 1; }); return d; };
    if (c[i] >= 3) go(less(i, i, i), pair, sets.concat([["k", i]]));
    if (i < 27 && i % 9 < 7 && c[i + 1] && c[i + 2]) go(less(i, i + 1, i + 2), pair, sets.concat([["s", i]]));
  };
  for (let p = 0; p < 34; p += 1) if (count[p] >= 2) { const d = count.slice(); d[p] -= 2; go(d, p, []); }
  return out;
}
// tiles：荣和以后手里的 34 种枚数；melds：[["s" 顺子或 "k" 刻子, 最小那张]]；winds：场风、自风；river：是不是最后一张；won：荣和的是哪张
export function openYaku(tiles, melds, winds, river, won) {
  const got = new Set(river ? ["河底"] : []);
  for (const { pair, sets } of splits(tiles, 4 - melds.length)) {
    const all = sets.concat(melds), seq = all.filter((x) => x[0] === "s").map((x) => x[1]), ko = all.filter((x) => x[0] === "k").map((x) => x[1]), each = all.flatMap(([k, i]) => (k === "k" ? [i] : [i, i + 1, i + 2])).concat(pair), three = (list) => list.some((i) => i < 9 && list.includes(i + 9) && list.includes(i + 18));
    if (!each.some(last)) got.add("断幺");
    if (ko.some((i) => i >= 31 || winds.includes(i))) got.add("役牌");
    if (ko.length === 4) got.add("对对和");
    if (new Set(each.filter((i) => i < 27).map((i) => Math.floor(i / 9))).size <= 1) got.add("混一色、清一色");
    if (three(seq)) got.add("三色同顺");
    if (three(ko)) got.add("三色同刻");
    if ([0, 9, 18].some((b) => [b, b + 3, b + 6].every((i) => seq.includes(i)))) got.add("一气通贯");
    if (last(pair) && all.every(([k, i]) => (k === "k" ? last(i) : i % 9 === 0 || i % 9 === 6))) got.add("全带");
    // 荣和的那张凑成的刻子不算暗刻；这一种拆法里它也能放进顺子或者对子的话，刻子还是暗的
    const shut = sets.filter((x) => x[0] === "k").map((x) => x[1]), elsewhere = pair === won || sets.some(([k, i]) => k === "s" && won >= i && won <= i + 2);
    if (shut.length - (shut.includes(won) && !elsewhere ? 1 : 0) >= 3) got.add("三暗刻");
    if (ko.filter((i) => i >= 31).length === 2 && pair >= 31) got.add("小三元");
  }
  return [...got];
}
