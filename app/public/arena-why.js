/* 读牌擂台的“依据”：一个选项的百分比，是照哪几条看得见的线索、从多少个真实局面里数出来的。服务器只给数，话在这里说。
   每条线索先照题面算出是第几级，再说成一句话；数数的时候用的是同样的算法。
   steps(q, seat, option, path)：path 是服务器给的一步一步 [线索, 出现几次, 各样结果几次…]，回 [{ say 一句话, on 点亮哪几件事, n, got }] */
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.ArenaWhy = make();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var SUIT = "mpsz", COLOR = ["万子", "筒子", "索子"], HONOR = "东南西北白发中", YAKU = ["tanyao", "honitsu", "chinitsu", "toitoi", "sanshoku", "ittsu", "chanta", "junchan", "sanankou", "doukou", "honroutou", "shousangen", "haku", "hatsu", "chun", "round", "seat", "none"];
  function k34(code) { return SUIT.indexOf(code[1]) * 9 + (code[0] === "0" ? 5 : Number(code[0])) - 1; }
  function name(k) { return k >= 27 ? HONOR[k - 27] : (k % 9 + 1) + "万筒索"[Math.floor(k / 9)]; }
  function names(list) { return list.map(name).join("、"); }
  function num(k) { return k < 27; }
  function m9(k) { return num(k) ? k % 9 : 0; }
  function suit(k) { return num(k) ? Math.floor(k / 9) : 3; }
  function rank(k) { return num(k) ? Math.min(m9(k), 8 - m9(k)) : 5; }
  function zeros() { return Array.from({ length: 34 }, function () { return 0; }); }
  function sum(list) { return list.reduce(function (a, b) { return a + b; }, 0); }
  /* 在同一门里挪 d 格，出了这一门是 -1 */
  function move(k, d) { return num(k) && m9(k) + d >= 0 && m9(k) + d <= 8 ? k + d : -1; }
  function bins(x, edges) { return edges.filter(function (e) { return x >= e; }).length; }
  function doraOf(k) { return num(k) ? suit(k) * 9 + (m9(k) + 1) % 9 : k < 31 ? 27 + (k - 26) % 4 : 31 + (k - 30) % 3; }

  /* 桌面上看得见的：每种牌还有几枚没露面（自己手里的算露面）、牌山还剩几张、三枚赤看见了几枚 */
  function board(q) {
    var vis = zeros(), own = zeros(), wall = 70, reds = {};
    function see(code) { if (code[0] === "0") reds[code] = true; return k34(code); }
    vis[see(q.dora)] += 1; q.hand.forEach(function (code) { own[see(code)] += 1; });
    q.ev.forEach(function (e) {
      if (e[0] === "t") { wall -= 1; if (e[2]) own[see(e[2])] += 1; }
      if (e[0] === "d") { vis[see(e[2])] += 1; if (e[1] === q.me) own[k34(e[2])] -= 1; }
      if (e[0] === "c" || e[0] === "p") e[3].forEach(function (code) { vis[see(code)] += 1; if (e[1] === q.me) own[k34(code)] -= 1; });
    });
    return { un: vis.map(function (n, k) { return 4 - n - own[k]; }), own: own, wall: wall, unred: 3 - Object.keys(reds).length, dora: doraOf(k34(q.dora)), ind: k34(q.dora) };
  }
  /* 一家的牌局走一遍。cuts：他打过的每张牌（牌种、手切、是不是吃碰以后马上打的、第几件事）；still 他最后一次变手以后别家打过的，left 他第一次副露以后上家打过的，any 第一次副露以后别家打过的，记的都是第几件事 */
  function walk(q, seat) {
    var w = { cuts: [], decl: 0, calls: [], still: {}, left: {}, any: {}, md: zeros(), chi: zeros(), pon: zeros(), redm: 0, first: 0, last: 0, safe: {} }, said = false, called = false, before = (seat + 3) % 4, since = {}, i;
    function add(box, k, at) { (box[k] = box[k] || []).push(at); }
    function drop(box, k) { if (box[k]) { box[k].pop(); if (!box[k].length) delete box[k]; } }
    for (i = 0; i < q.ev.length; i += 1) {
      var e = q.ev[i], k = e[2] ? k34(e[2]) : -1;
      if (e[0] === "r" && e[1] === seat) said = true;
      if (e[0] === "d" && e[1] !== seat) { add(w.still, k, i); add(since, k, i); if (w.calls.length) { add(w.any, k, i); if (e[1] === before) add(w.left, k, i); } }
      if (e[0] === "d" && e[1] === seat) {
        w.cuts.push({ k: k, code: e[2], hand: !e[3], forced: called, at: i }); called = false;
        if (!e[3]) w.still = {};
        if (!w.decl) since = {}; /* 立直以后别家打过的，一直算现物 */
        if (said && !w.decl) { w.decl = w.cuts.length; since = {}; }
      }
      if ((e[0] === "c" || e[0] === "p") && e[1] === seat) {
        var used = e[3].map(k34), low = Math.min.apply(null, used.concat(k));
        if (w.calls.length) { drop(w.any, k); if (e[4] === before) drop(w.left, k); } else w.first = w.cuts.length;
        w.calls.push({ chi: e[0] === "c", k: k, low: low, at: i }); w.last = w.cuts.length; called = true; w.still = {};
        (e[0] === "c" ? w.chi : w.pon)[e[0] === "c" ? low : k] += 1; used.concat(k).forEach(function (t) { w.md[t] += 1; });
        w.redm += e[3].concat(e[2]).filter(function (code) { return code[0] === "0"; }).length;
      }
    }
    w.nd = w.cuts.length; w.since = since; return w;
  }
  function seatOf(q, w, seat) {
    var wind = (seat - q.oya + 4) % 4, worth = zeros(), own = {}; [31, 32, 33, 27 + q.wind, 27 + wind].forEach(function (k) { worth[k] += 1; }); w.cuts.forEach(function (c) { own[c.k] = true; });
    return { wind: wind, worth: worth, passed: function (k) { return Boolean(own[k] || w.since[k]); } };
  }
  /* 到第 end 张为止，每种牌最早、最晚是第几张打的 */
  function river(w, end) { var first = {}, last = {}; w.cuts.slice(0, end).forEach(function (c, i) { if (!(c.k in first)) first[c.k] = i + 1; last[c.k] = i + 1; }); return { first: first, last: last }; }
  function suitCount(w, end, s) { return w.cuts.slice(0, end).filter(function (c) { return suit(c.k) === s; }).length; }
  /* 役从哪来，数牌副露在哪一门 */
  function meldFacts(w, s) {
    var suits = [0, 1, 2].filter(function (x) { return sum(w.md.slice(9 * x, 9 * x + 9)) > 0; }), yk = w.pon.some(function (n, k) { return n > 0 && s.worth[k] > 0; }), edge = w.md.some(function (n, k) { return n > 0 && (!num(k) || rank(k) === 0); });
    return { fan: yk ? 1 : !edge ? 2 : 3, col: suits.length === 1 ? suits[0] : 3, ms: suits.length };
  }
  /* 某一张牌对着 k 看是几：同一门的，照离哪一头近折过来写成 1 到 9；10 是别的门，11 是字牌，12 是没有这张 */
  function facing(t, k) { if (t < 0) return 12; if (!num(t)) return 11; if (!num(k) || suit(t) !== suit(k)) return 10; var a = m9(t), b = m9(k); return (b > 4 ? 8 - a : b === 4 ? Math.min(a, 8 - a) : a) + 1; }
  function near(dora, k) { var g; if (k === dora) return 1; if (!num(k) || !num(dora) || suit(k) !== suit(dora)) return 0; g = Math.abs(k - dora); return g === 1 ? 2 : g === 2 ? 3 : 4; }
  function nearSay(dora, k) { return ["和宝牌不沾边", "它就是宝牌", "宝牌 " + name(dora) + " 挨着它", "宝牌 " + name(dora) + " 和它隔一张", "宝牌 " + name(dora) + " 和它同一门"][near(dora, k)]; }
  function span(words, at) { return words[Math.min(at, words.length - 1)]; }
  var WHEN = ["", "后来", "早早", "最近"], TURNS = ["6 张以内", "7、8 张", "9、10 张", "11、12 张", "13、14 张", "15、16 张", "17 张以上"], HONS = ["一张都没打过", "打过 1 张", "打过 2 张", "打过 3 张", "打过 4、5 张", "打过 6 张以上"];
  /* 一条线索：第几级、怎么说、说的是桌上哪几件事 */
  function fact(l, say, on) { return { l: l, say: say, on: (on || []).filter(function (x) { return x >= 0; }) }; }

  function common(q, w, s, b, k, reach, end) {
    var V = {}, r = river(w, end), cutAt = function (t) { return w.cuts.slice(0, end).filter(function (c) { return c.k === t; }).map(function (c) { return c.at; }); };
    var hands = w.cuts.slice(0, reach && s.ron ? end - 1 : end).filter(function (c) { return c.hand && !c.forced; }), k1 = hands[hands.length - 1], k2 = hands[hands.length - 2], lead = reach && s.ron ? "宣言前" : "", tail = reach ? "" : "（吃碰以后打的不算）", till = reach ? "到宣言牌为止，" : ""; /* 立直家的牌河只数到宣言牌：以后是摸到什么打什么，看不出手牌。话里要写明，不然和牌桌上摆着的对不上 */
    function cutSay(words, c) { return c ? words + (num(c.k) && suit(c.k) === suit(k) || !num(c.k) ? "是 " + name(c.k) : "在别的花色（" + name(c.k) + "）") : "除了吃碰以后打的，没有别的手切"; }
    V.cut1 = fact(facing(k1 ? k1.k : -1, k), cutSay(lead + "最后一张手切" + tail, k1), k1 ? [k1.at] : []); V.cut2 = fact(facing(k2 ? k2.k : -1, k), cutSay(lead + "倒数第二张手切" + tail, k2), k2 ? [k2.at] : []);
    var n = suitCount(w, end, suit(k)); V.suit = fact(Math.min(n, 5), till + (num(k) ? COLOR[suit(k)] : "字牌") + "他" + (n ? "打过 " + (n > 4 ? "5 张以上" : n + " 张") : "一张都没打过"));
    V.dora = fact(near(b.dora, k), nearSay(b.dora, k)); n = bins(end, [7, 9, 11, 13, 15, 17]); V.turn = fact(n, reach ? "他打到第 " + ["6 张或更早", "7、8 张", "9、10 张", "11、12 张", "13、14 张", "15、16 张", "17 张或更晚"][n] + "立直" : "他已经打了 " + (n === 1 ? "8 张" : TURNS[n]));
    n = bins(suitCount(w, end, 3), [1, 2, 3, 4, 6]); V.hons = fact(n, till + "字牌他" + HONS[n]);
    if (!reach) opened(V, q, w, s, k);
    V.river = r; V.cutAt = cutAt; return V;
  }
  function callsSay(pons, chis) { function n(x) { return x > 2 ? "3 次以上" : x + " 次"; } return pons && chis ? "他碰了 " + n(pons) + "，吃了 " + n(chis) : pons ? "他碰了 " + n(pons) + "，没有吃过" : "他吃了 " + n(chis) + "，没有碰过"; }
  /* 只有副露家才有的几条 */
  function opened(V, q, w, s, k) {
    var f = meldFacts(w, s), few, forced = w.cuts.filter(function (c) { return c.forced; }).pop(), hand = 0, pons = Math.min(sum(w.pon), 3), chis = Math.min(sum(w.chi), 3), call = w.calls.map(function (c) { return c.at; });
    V.calls = fact(Math.min(w.calls.length, 4), "他副露了 " + w.calls.length + " 次", call); V.fan = fact(f.fan, ["", "他碰了役牌", "副露全是二到八，像断幺", "没碰役牌，副露里又有幺九或字牌，断幺做不成"][f.fan], call);
    few = f.col < 3 ? Math.min(suitCount(w, w.nd, f.col), 3) : 0;
    V.flush = f.ms > 1 ? fact(8, "数牌副露了不止一门，做不成染手", call) : f.ms === 0 ? fact(9, "还没有数牌的副露", call) : num(k) && suit(k) === f.col ? fact(few, "数牌副露只有" + COLOR[f.col] + "，它就是" + COLOR[f.col] + "，" + COLOR[f.col] + "他" + (few ? "打过 " + (few > 2 ? "3 张以上" : few + " 张") : "一张都没打过"), call)
      : fact((num(k) ? 6 : 4) + (few > 1 ? 1 : 0), "数牌副露只有" + COLOR[f.col] + "，它" + (num(k) ? "不是" + COLOR[f.col] : "是字牌") + "，" + COLOR[f.col] + (few > 1 ? "他打过 2 张以上" : "他打过不到 2 张"), call);
    function took(t) { return w.still[t] ? 3 : w.left[t] ? 2 : w.any[t] ? 1 : 0; }
    V.took = took; V.pass = fact(took(k), ["他副露以后，别家还没有打过它（他吃碰走的不算）", "他副露以后，对家或下家打过它，他没碰", "他副露以后，上家打过它，他没吃也没碰", "他最后一次手切以后，别家打过它，他没和"][took(k)], w.still[k] || w.left[k] || w.any[k]);
    V.pons = fact(pons * 4 + chis, callsSay(sum(w.pon), sum(w.chi)), call);
    var beside = num(k) && [1, -1].some(function (d) { return w.md[move(k, d)] > 0; }), same = w.md[k] > 0, l = num(k) ? (beside ? 1 : 0) + (same ? 2 : 0) : same ? 2 : 0; V.meld = fact(l, ["副露里没有它，也没有挨着它的牌", "副露里有挨着它的牌", "副露里已经用了它", "副露里用了它，也用了挨着它的牌"][l], call);
    V.after = fact(facing(forced ? forced.k : -1, k), !forced ? "他还没有在吃碰以后打过牌" : "最后一次吃碰以后马上打的" + (num(forced.k) && suit(forced.k) !== suit(k) ? "在别的花色（" + name(forced.k) + "）" : "是 " + name(forced.k)), forced ? [forced.at] : []);
    w.cuts.forEach(function (c, i) { if (c.hand) hand = i + 1; }); l = Math.min(w.nd - hand, 5); V.still = fact(l, l ? "最后一次手切以后，他" + (l > 4 ? "连着摸切了 5 张以上" : "又摸切了 " + l + " 张") : "他上一张是手切", hand ? [w.cuts[hand - 1].at] : []);
  }

  /* 读铳牌 */
  function ron(q, seat, k, b, w) {
    var reach = q.sit === "riichi", s = seatOf(q, w, seat), end = reach ? w.decl : w.nd; s.ron = true; var V = common(q, w, s, b, k, reach, end), un = b.un, r = V.river, both = num(k) && m9(k) >= 3 && m9(k) <= 5;
    function gone(t) { return s.passed(t) || (!reach && Boolean(w.still[t])); }
    function prior(t) { return t in r.first && (!reach || r.first[t] < end); }
    var up = num(k) && m9(k) <= 5 && !gone(k + 3), dn = num(k) && m9(k) >= 3 && !gone(k - 3), lines = (up ? 1 : 0) + (dn ? 1 : 0), over = [k + 3, k - 3].filter(function (t, i) { return num(k) && (i ? m9(k) >= 3 : m9(k) <= 5) && gone(t); });
    /* 只靠别家打过、他没和来排除的筋，牢不牢要看他的役：2 副露全是二到八，过的是一、九（多半做断幺，那时候多半没有役，和不了）；1 没碰役牌、断幺也做不成，过的是二到八（可能只有一头有役）；0 大体上可以当过了。
       两样不在内：他上一次打牌以后才过的（同一巡里他振听，那条筋这一刻真的和不了）；中间那两种牌有一种四枚都见到了的（两面本来就凑不出来） */
    function by(t) { return !reach && !(t in r.first) && !s.passed(t) && Boolean(w.still[t]) && un[t > k ? k + 1 : k - 1] * un[t > k ? k + 2 : k - 2] > 0; }
    function weak(t) { return !by(t) ? 0 : V.fan.l === 2 && rank(t) === 0 ? 2 : V.fan.l === 3 && rank(t) > 0 ? 1 : 0; }
    var soft = over.filter(weak), doubt = !soft.length ? "" : V.fan.l === 2 ? "。可是他副露全是二到八，多半做断幺，" + names(soft) + " 打出来的时候多半没有役、和不了：它过了，不等于他不听这条筋" : "。可是他没碰役牌、断幺也做不成，可能只有一头有役：" + names(soft) + " 过了，不等于他不听这条筋";
    function later(t) { return reach ? w.cuts.slice(end).filter(function (c) { return c.k === t; }).map(function (c) { return c.at; }) : []; } /* 他立直以后自己摸切的 */
    V.cls = fact(num(k) ? rank(k) * 3 + (both ? 2 : 1) - lines : 15 + (s.worth[k] > 0 ? 1 : 0), !num(k) ? (s.worth[k] > 0 ? "役牌 " : "客风 ") + name(k) : !over.length ? "无筋的 " + name(k) : both && over.length === 1 ? "半筋的 " + name(k) + "（" + names(over) + " 过了）" : both ? "两筋的 " + name(k) + "（" + names(over.slice().reverse()) + " 都过了）" : "筋牌 " + name(k) + "（" + names(over) + " 过了）", over.reduce(function (list, t) { return list.concat(V.cutAt(t), (reach ? w.since : w.still)[t] || [], later(t)); }, []));
    if (doubt) V.cls.say += doubt;
    V.left = fact(un[k], un[k] ? (un[k] === 4 ? "四枚都没见到" : "还有 " + un[k] + " 枚没见到") : "剩下的都在您手里");
    function pair(d) { return [k + d, k + 2 * d]; }
    var ways = (up ? [pair(1)] : []).concat(dn ? [pair(-1).reverse()] : []), comb = sum(ways.map(function (x) { return un[x[0]] * un[x[1]]; })), middle = num(k) && m9(k) >= 1 && m9(k) <= 7 ? un[k + 1] * un[k - 1] : 0, end3 = m9(k) === 2 && num(k) ? [k - 2, k - 1] : m9(k) === 6 && num(k) ? [k + 1, k + 2] : null, kan = middle + (end3 ? un[end3[0]] * un[end3[1]] : 0);
    var shut = soft.length ? "照筋算，两面听不到它（" + names(soft) + " 那条除外）" : over.some(by) ? "照筋算，两面听不到它" : "两面听不到它"; /* 副露家靠别家打过的牌排除的，偶尔还有例外，不说死 */
    function rest(x) { return names(x) + "，还剩 " + un[x[0]] + " 枚、" + un[x[1]] + " 枚没见到"; }
    V.comb = fact(!num(k) || !lines ? 9 : bins(comb, [1, 4, 7, 10, 13, 17, 25]), comb ? "两面听它要的 " + ways.map(rest).join("；或者 ") + "，能凑 " + comb + " 种" + (comb > 24 ? "" : "（" + ["", "1 到 3", "4 到 6", "7 到 9", "10 到 12", "13 到 16", "17 到 24"][bins(comb, [1, 4, 7, 10, 13, 17, 25])] + " 种算一档）") : "两面听它要的牌见了四枚，凑不出来了");
    V.kan = fact(!num(k) || lines ? 9 : bins(kan, [1, 4, 7, 10, 13]), !kan ? (m9(k) === 0 || m9(k) === 8 ? shut + "，只能单骑、双碰" : shut + "，嵌张、边张也凑不出来") : shut + "；嵌张要的 " + rest([k - 1, k + 1]) + (end3 ? "；边张要的 " + rest(end3) : ""));
    /* 那几张牌他打过没有：0 没打过，1 后来打的，2 前五张里就打了，3 最近三张里才打的（只有副露家分出来） */
    function state(list) {
      var hit = list.filter(function (t) { return t >= 0 && prior(t); }), first, last;
      if (!hit.length) return { s: 0, hit: [] };
      first = Math.min.apply(null, hit.map(function (t) { return r.first[t]; })); last = Math.max.apply(null, hit.map(function (t) { return r.last[t]; }));
      return { s: first <= 5 ? 2 : !reach && end - last < 3 ? 3 : 1, hit: hit, first: first };
    }
    function told(x, list) { return x.s === 0 ? names(list) + (reach ? "，宣言牌以前他" : "，他") + (list.length > 1 ? "都没打过" : "没打过") : names(x.hit) + (x.s === 2 ? "，他前五张里就打了" : x.s === 3 ? "，他最近三张里刚打过" : "，他后来打过"); }
    function seen(x) { return x.hit.reduce(function (list, t) { return list.concat(V.cutAt(t)); }, []); }
    var sides = [up && un[k + 1] * un[k + 2] > 0 ? [k + 1, k + 2] : null, dn && un[k - 1] * un[k - 2] > 0 ? [k - 2, k - 1] : null].filter(Boolean).map(function (x) { return { tiles: x, st: state(x) }; }).sort(function (x, y) { return x.st.s - y.st.s; }), next = [move(k, -1), move(k, 1)].filter(function (t) { return t >= 0; }), a, c;
    if (!num(k)) V.broke = fact(9, "");
    else if (sides.length) V.broke = fact(sides[0].st.s, "两面听它要的 " + told(sides[0].st, sides[0].tiles), seen(sides[0].st));
    else { a = state([move(k, 1)]); c = state([move(k, -1)]); V.broke = fact(4 + Math.max(a.s, c.s), a.s || c.s ? "挨着它的 " + told(a.s >= c.s ? a : c, []) : "挨着它的 " + told(a, next), seen(a).concat(seen(c))); }
    V.broke2 = sides.length > 1 ? fact(sides[1].st.s, (sides[1].st.s ? "另一边的 " : "另一边的 ") + told(sides[1].st, sides[1].tiles), seen(sides[1].st)) : fact(9, lines === 2 ? (sides.length ? "能两面听它的两边，有一边要的牌见了四枚，只剩 " + names(sides[0].tiles) + " 这一边" : "能两面听它的两边都凑不出来了") : "");
    if (up !== dn && num(k)) { a = move(k, up ? -1 : 1); c = state([a]); V.behind = fact(c.s, a < 0 ? "它背后没有牌了" : "它背后的 " + told(c, [a]), seen(c)); } else V.behind = fact(9, "");
    if (reach) { a = w.cuts[end - 1]; V.decl = fact(facing(a.k, k) + (a.hand ? 0 : 13), "宣言牌是" + (a.hand ? "手切" : "摸切") + "的 " + name(a.k) + (num(k) && num(a.k) && suit(a.k) !== suit(k) ? "，在别的花色" : ""), [a.at]); }
    function from(t) { return !(t in r.first) ? 4 : reach && r.first[t] === end ? 3 : r.first[t] <= 5 ? 1 : 2; }
    var src = over.map(function (t) { return { t: t, s: from(t) }; }).sort(function (x, y) { return y.s - x.s; });
    V.suji = fact(!num(k) ? 9 : !src.length ? 0 : src.length > 1 ? 5 : src[0].s, src.length === 1 ? ["", name(src[0].t) + " 是他前五张里打的", name(src[0].t) + " 是他后来打的", name(src[0].t) + " 就是宣言牌", name(src[0].t) + (!reach ? " 是别家打过、他没和的" : w.since[src[0].t] ? " 是立直以后别家打过、他没和的" : " 是他立直以后自己摸切的")][src[0].s] : "", src.length === 1 ? V.cutAt(src[0].t).concat((reach ? w.since : w.still)[src[0].t] || [], src[0].s === 4 ? later(src[0].t) : []) : []);
    var alive = 0, good = 0, x, t;
    for (x = 0; x < 3; x += 1) for (t = 9 * x; t < 9 * x + 6; t += 1) {
      if (!gone(t) && !gone(t + 3) && un[t + 1] > 0 && un[t + 2] > 0) alive += 1;
      if (!gone(t) && !gone(t + 3) && (reach || !w.left[t] && !w.left[t + 3]) && un[t + 1] * un[t + 2] >= 4 && !prior(t + 1) && !prior(t + 2)) good += 1;
    }
    a = bins(alive, [4, 6, 8, 10, 12, 14]); V.lines = fact(a, "还没排除的筋，" + (a < 2 ? "只剩 " : "还剩 ") + ["不到 4 条", "4、5 条", "6、7 条", "8、9 条", "10、11 条", "12、13 条", "14 条以上"][a]); V.good = fact(Math.min(good, 11), "还没排除的筋里，" + (reach ? "搭子他宣言牌以前没拆过" : "他副露以后上家没有打过、搭子他也没拆过") + "、还凑得出 4 种以上的，" + (good ? (good < 3 ? "只剩 " : "还剩 ") + (good > 10 ? "11 条以上" : good + " 条") : "一条都没有了"));
    a = up && prior(k - 1 >= 0 && m9(k) > 0 ? k - 1 : -1) && m9(k) + 4 <= 8 && prior(k + 4) ? [k - 1, k + 4, k, k + 3] : dn && m9(k) < 8 && prior(k + 1) && m9(k) - 4 >= 0 && prior(k - 4) ? [k - 4, k + 1, k - 3, k] : null; V.span = fact(a ? 1 : 0, a ? names(a.slice(0, 2)) + " 他都打过，中间正好夹着 " + (m9(a[2]) + 1) + "-" + name(a[3]) : "这条筋两头外侧的牌，" + (reach ? "宣言牌以前" : "") + "他没有都打过", a ? V.cutAt(a[0]).concat(V.cutAt(a[1])) : []);
    if (!reach) {
      a = [up ? k + 3 : -1, dn ? k - 3 : -1].filter(function (z) { return z >= 0; }).map(function (z) { return { t: z, s: V.took(z) }; }).sort(function (y, z) { return z.s - y.s; });
      V.pass3 = !num(k) || !lines ? fact(4, "") : fact(a[0].s, a[0].s ? "同一条筋的 " + name(a[0].t) + "，" + (a[0].s === 2 ? "他副露以后上家打过，他没吃" : "他副露以后别家打过，他没动") : "同一条筋的 " + names(a.map(function (z) { return z.t; })) + "，他副露以后别家还没有打过（他吃碰走的不算）", a[0].s ? w.left[a[0].t] || w.any[a[0].t] : []);
    }
    return V;
  }

  /* 他手里有没有 */
  function hold(q, seat, k, b, w) {
    var reach = q.sit === "riichi", s = seatOf(q, w, seat), end = reach ? w.decl : w.nd, V = common(q, w, s, b, k, reach, end), un = b.un, r = V.river, n;
    V.kind = fact(num(k) ? rank(k) : 5 + (s.worth[k] > 0 ? 1 : 0), num(k) ? ["一、九", "二、八", "三、七", "四、六", "五"][rank(k)] + "这一类（" + name(k) + "）" : (s.worth[k] > 0 ? "役牌 " : "客风 ") + name(k)); V.left = fact(un[k], un[k] === 4 ? "四枚都没见到" : "还有 " + un[k] + " 枚没见到");
    function st(t) { return t < 0 || !(t in r.last) ? 0 : end - r.last[t] < 3 ? 3 : r.first[t] <= 5 ? 2 : 1; }
    function told(list) { var hit = list.filter(function (t) { return st(t); }); return !list.length ? "" : !hit.length ? names(list) + (reach ? "，到宣言牌为止他" : "，他") + (list.length > 1 ? "都没打过" : "没打过") : hit.map(function (t) { return name(t) + ["", " 他后来打过", " 他前五张里就打了", reach ? " 他立直时的最后三张里打过" : " 他最近三张里刚打过"][st(t)]; }).join("，"); }
    function two(d, words) { var list = [move(k, -d), move(k, d)], a = st(list[1]), c = st(list[0]), on = list.filter(function (t) { return t >= 0; }); return num(k) ? fact(Math.min(a, c) * 4 + Math.max(a, c), words + told(on), on.reduce(function (all, t) { return all.concat(V.cutAt(t)); }, [])) : fact(20, ""); }
    V.same = fact(st(k), [reach ? "到宣言牌为止，他没打过它" : "他没打过它", "他后来打过它", "他前五张里就打过它", reach ? "他立直时的最后三张里打过它" : "他最近三张里刚打过它"][st(k)], V.cutAt(k)); V.beside = two(1, "挨着它的 "); V.beyond = two(2, "隔一张的 ");
    n = sum([1, -1, 2, -2].map(function (d) { var t = move(k, d); return t < 0 ? 0 : un[t]; })); V.around = num(k) ? fact(bins(n, [5, 8, 11, 14]), "它旁边两格以内的牌，一共" + ["剩不到 5 枚", "还剩 5 到 7 枚", "还剩 8 到 10 枚", "还剩 11 到 13 枚", "还剩 14 枚以上"][bins(n, [5, 8, 11, 14])] + "没见到") : fact(9, "");
    return V;
  }

  function sort(k, s) { return k < 0 ? 6 : !num(k) ? (s.worth[k] > 0 ? 1 : 0) : 2 + Math.min(rank(k), 3); }
  var SORT = ["客风", "役牌", "一九", "二八", "三七", "四五六", ""];
  /* 一家整手牌的线索：差几步听牌、真假染手、手役、打点共用 */
  function player(q, seat, b, w) {
    var s = seatOf(q, w, seat), f = meldFacts(w, s), V = {}, nd = w.nd, hands = w.cuts.map(function (c, i) { return { c: c, i: i + 1 }; }).filter(function (x) { return x.c.hand; }), h1 = hands[hands.length - 1], h2 = hands[hands.length - 2], call = w.calls.map(function (c) { return c.at; }), n, l, col = f.col < 3 ? COLOR[f.col] : "";
    function ago(x) { return x > 5 ? "6 张以前或更早" : x ? x + " 张以前" : "就是上一张"; }
    V.calls = fact(Math.min(w.calls.length, 4), "他副露了 " + w.calls.length + " 次", call); l = bins(nd, [9, 10, 11, 12, 13, 14, 15, 17]); V.turn = fact(l, "他已经打了 " + ["8 张", "9 张", "10 张", "11 张", "12 张", "13 张", "14 张", "15、16 张", "17 张以上"][l]);
    l = Math.min(nd - (h1 ? h1.i : 0), 5); V.still = fact(l, l ? "最后一次手切以后，他" + (l > 4 ? "连着摸切了 5 张以上" : "又摸切了 " + l + " 张") : "他上一张是手切", w.cuts.slice(h1 ? h1.i : 0).map(function (c) { return c.at; }));
    l = bins(nd - w.last, [2, 3, 4, 5, 7]); V.since = fact(l, "最后一次吃碰以后，他" + ["才打了 1 张", "打了 2 张", "打了 3 张", "打了 4 张", "打了 5、6 张", "打了 7 张以上"][l], call.slice(-1));
    hands = w.cuts.filter(function (c, i) { return c.hand && !c.forced && i + 1 > w.last; }); n = hands.length; V.hcut = fact(Math.min(n, 4), "最后一次吃碰以后，" + (n ? "他又手切过 " + (n > 3 ? "4 次以上" : n + " 次") : "他再没手切过（吃碰当下打的不算）"), hands.map(function (c) { return c.at; }));
    l = bins(w.first, [3, 5, 7, 10]); V.begin = fact(l, "他" + ["打了 2 张以内", "打了 3、4 张", "打了 5、6 张", "打了 7 到 9 张", "打了 10 张以上"][l] + "才第一次副露".replace("才", l ? "才" : "就"), call.slice(0, 1));
    function kindSay(words, x) { return x ? words + "是 " + name(x.c.k) + "（" + SORT[sort(x.c.k, s)] + "）" : "没有" + words; }
    V.kind1 = fact(sort(h1 ? h1.c.k : -1, s), kindSay("最后一张手切", h1), h1 ? [h1.c.at] : []); V.kind2 = fact(sort(h2 ? h2.c.k : -1, s), kindSay("倒数第二张手切", h2), h2 ? [h2.c.at] : []);
    n = w.cuts.filter(function (c) { return num(c.k) && rank(c.k) >= 2; }); V.mid = fact(Math.min(n.length, 8), "三到七他" + (n.length ? "打过 " + (n.length > 7 ? "8 张以上" : n.length + " 张") : "一张都没打过"), n.map(function (c) { return c.at; }));
    n = w.cuts.filter(function (c) { return !num(c.k); }); V.hons = fact(Math.min(n.length, 6), "字牌他" + (n.length ? "打过 " + (n.length > 5 ? "6 张以上" : n.length + " 张") : "一张都没打过"), n.map(function (c) { return c.at; }));
    V.fan = fact(f.fan, ["", "他碰了役牌", "副露全是二到八，像断幺", "没碰役牌，副露里又有幺九或字牌，断幺做不成"][f.fan], call); V.pons = fact(Math.min(sum(w.pon), 3) * 4 + Math.min(sum(w.chi), 3), callsSay(sum(w.pon), sum(w.chi)), call); V.deal = fact(s.wind === 0 ? 1 : 0, s.wind === 0 ? "他是亲家" : "他是子家");
    n = w.md[b.dora] + w.redm; V.shown = fact(Math.min(n, 3), n ? "副露里露出来的宝牌、赤牌有 " + (n > 2 ? "3 张以上" : n + " 张") : "副露里没有宝牌、赤牌", call);
    function lastOf(test) { var at = 0; w.cuts.forEach(function (c, i) { if (test(c)) at = i + 1; }); return at; }
    var none = f.ms > 1 ? "数牌副露了不止一门" : "还没有数牌的副露", one = f.col < 3, inside = function (c) { return num(c.k) && suit(c.k) === f.col; }, off = function (c) { return num(c.k) && suit(c.k) !== f.col; }, fh = w.cuts.findIndex(function (c) { return !num(c.k); });
    n = w.cuts.filter(inside).length; V.incut = one ? fact(Math.min(n, 4), "数牌副露只有" + col + "，" + col + "他" + (n ? "打过 " + (n > 3 ? "4 张以上" : n + " 张") : "一张都没打过"), w.cuts.filter(inside).map(function (c) { return c.at; })) : fact(f.ms > 1 ? 8 : 9, none, call);
    n = lastOf(function (c) { return off(c) && c.hand; }); V.offlast = one ? fact(n ? Math.min(nd - n, 6) : 7, n ? "别的门的数牌，最后一次手切" + (nd - n ? "在 " : "") + ago(nd - n) : "别的门的数牌，他从来没有手切过", n ? [w.cuts[n - 1].at] : []) : fact(8, none, call);
    n = w.cuts.slice(0, fh < 0 ? nd : fh).filter(function (c) { return off(c) && rank(c.k) >= 2; }); V.offmid = one ? fact(Math.min(n.length, 4), "打第一张字牌以前，别的门的三到七" + (n.length ? "已经打了 " + (n.length > 3 ? "4 张以上" : n.length + " 张") : "一张都没打"), n.map(function (c) { return c.at; })) : fact(8, none, call);
    n = lastOf(inside); V.inlast = one ? fact(n ? Math.min(nd - n, 6) : 7, n ? col + "他最后一次打出来" + (nd - n ? "在 " : "") + ago(nd - n) : col + "他从来没有打过", n ? [w.cuts[n - 1].at] : []) : fact(8, none, call);
    n = one ? Math.floor(sum(w.md.slice(9 * f.col, 9 * f.col + 9)) / 3) : 0; V.nsuit = fact(Math.min(n, 3), one ? col + "副露了 " + n + " 组" : "", call); n = [27, 28, 29, 30, 31, 32, 33].filter(function (t) { return w.pon[t] > 0; }).length; V.honp = fact(Math.min(n, 2), n ? "字牌碰了 " + n + " 组" : "没有碰过字牌", call);
    n = lastOf(function (c) { return !num(c.k) && c.hand; }); V.honlast = fact(n ? Math.min(nd - n, 6) : 7, n ? "最后一次手切字牌" + (nd - n ? "在 " : "") + ago(nd - n) : "他从来没有手切过字牌", n ? [w.cuts[n - 1].at] : []);
    V.seat = s; V.meld = f; V.call = call; return V;
  }

  /* 一个役 */
  function yaku(q, seat, code, b, w) {
    var V = player(q, seat, b, w), y = YAKU.indexOf(code), s = V.seat, f = V.meld, nc = Math.min(w.calls.length, 4), hp = [27, 28, 29, 30, 31, 32, 33].filter(function (t) { return w.pon[t] > 0; }).length, chis = sum(w.chi), pons = sum(w.pon), one = f.ms === 1, group = one ? Math.floor(sum(w.md.slice(9 * f.col, 9 * f.col + 9)) / 3) : 0, l = 0, say = "", t, i;
    function most(make) { return Math.max.apply(null, make); }
    var tri = most([0, 1, 2, 3, 4, 5, 6].map(function (i) { return [0, 1, 2].filter(function (x) { return w.chi[9 * x + i] > 0; }).length; })), run = most([0, 1, 2].map(function (x) { return [0, 3, 6].filter(function (i) { return w.chi[9 * x + i] > 0; }).length; })), same3 = most([0, 1, 2, 3, 4, 5, 6, 7, 8].map(function (i) { return [0, 1, 2].filter(function (x) { return w.pon[9 * x + i] > 0; }).length; }));
    var lowt = sum([0, 6, 9, 15, 18, 24].map(function (i) { return w.chi[i]; })), pe = sum([0, 8, 9, 17, 18, 26].map(function (i) { return w.pon[i]; })), ends = lowt + pe + hp === w.calls.length, edge = f.fan === 3 || w.md.some(function (n, k) { return n > 0 && (!num(k) || rank(k) === 0); }), dead = "照副露看，已经做不成了";
    function part(n, words) { return n ? fact(n * 4 + Math.min(nc - n, 2), words + "已经有 " + n + " 组" + (nc - n ? "，另外还副露了 " + (nc - n > 1 ? "2 组以上" : "1 组") : ""), V.call) : fact(nc <= 1 ? 1 : 0, nc <= 1 ? "只副露了 1 组，还看不出来" : dead, V.call); }
    if (code === "tanyao") V.fit = fact(edge ? 0 : nc, edge ? "副露里有幺九或字牌，断幺做不成了" : "副露的 " + w.calls.length + " 组全是二到八", V.call);
    else if (code === "honitsu") V.fit = f.ms > 1 ? fact(0, "数牌副露了不止一门，做不成了", V.call) : f.ms === 0 ? fact(10 + hp, "数牌还没有副露，字牌碰了 " + hp + " 组", V.call) : fact(group + 3 * Math.min(hp, 2), COLOR[f.col] + "副露了 " + group + " 组" + (hp ? "，字牌碰了 " + hp + " 组" : "，没有别的门"), V.call);
    else if (code === "chinitsu") V.fit = !one || hp ? fact(0, one ? "已经碰了字牌，做不成了" : f.ms ? "数牌副露了不止一门，做不成了" : dead, V.call) : fact(group, COLOR[f.col] + "副露了 " + group + " 组，没有别的门", V.call);
    else if (code === "toitoi") V.fit = fact(chis ? 0 : pons, chis ? "吃过牌，对对和做不成了" : "碰了 " + pons + " 组，没有吃过", V.call);
    else if (code === "sanshoku") V.fit = part(tri, "同样的顺子，不同花色"); else if (code === "ittsu") V.fit = part(run, "同一门的 123、456、789 里"); else if (code === "doukou") V.fit = part(same3, "同样的刻子，不同花色");
    else if (code === "chanta") V.fit = fact(ends ? nc + (hp ? 4 : 0) : 0, ends ? "副露的 " + w.calls.length + " 组都带幺九" + (hp ? "，其中有字牌" : "") : "副露里有不带幺九的，做不成了", V.call); else if (code === "junchan") V.fit = fact(ends && !hp ? nc : 0, ends && !hp ? "副露的 " + w.calls.length + " 组都带一或九" : "照副露看，做不成了", V.call);
    else if (code === "sanankou") V.fit = fact(nc <= 1 ? 1 : 0, nc <= 1 ? "只副露了 1 组" : "副露了 2 组以上，做不成了", V.call); else if (code === "honroutou") V.fit = fact(!chis && pe + hp === w.calls.length ? nc : 0, !chis && pe + hp === w.calls.length ? "碰的 " + w.calls.length + " 组全是幺九、字牌" : "照副露看，做不成了", V.call);
    else if (code === "shousangen") { l = [31, 32, 33].filter(function (z) { return w.pon[z] > 0; }).length; V.fit = fact(l, l ? "三元牌已经碰了 " + l + " 组" : "三元牌一组都没碰", V.call); } else if (code === "none") V.fit = fact(f.fan, V.fan.say, V.call);
    if (y >= 12 && y <= 16) {
      t = [31, 32, 33, 27 + q.wind, 27 + s.wind][y - 12]; var r = river(w, w.nd), at = w.cuts.filter(function (c) { return c.k === t; }).map(function (c) { return c.at; });
      V.fit = fact(w.md[t] > 0 ? 0 : 1, w.md[t] > 0 ? name(t) + " 已经碰出来了" : "副露里还没有 " + name(t)); V.left = fact(b.un[t], b.un[t] ? name(t) + (b.un[t] === 4 ? " 四枚都没见到" : " 还有 " + b.un[t] + " 枚没见到") : name(t) + " 没有剩下的了"); i = w.still[t] ? 3 : w.left[t] ? 2 : w.any[t] ? 1 : 0; V.pass = fact(i, ["他副露以后，还没有别家打过 " + name(t), "他副露以后，别家打过 " + name(t) + "，他没碰", "他副露以后，上家打过 " + name(t) + "，他没碰", "他最后一次手切以后，别家打过 " + name(t) + "，他没动"][i], w.still[t] || w.left[t] || w.any[t]);
      i = !(t in r.last) ? 0 : r.first[t] <= 5 ? 2 : 1; V.same = fact(i, name(t) + ["他自己没打过", "他自己后来打过", "他自己前五张里就打了"][i], at);
    } else { V.left = fact(9, ""); V.pass = fact(9, ""); V.same = fact(9, ""); }
    V.yaku = fact(y, ""); return V;
  }

  /* 打点：打的是 t */
  function price(q, seat, t, b, w) {
    var V = player(q, seat, b, w), s = V.seat, f = V.meld, k = b.dora, yk = sum(w.pon.map(function (n, i) { return n > 0 ? s.worth[i] : 0; })), sure = Math.min(w.md[k] + w.redm + (t === k ? 1 : 0) + Math.max(yk, 1), 6), l, threw = w.cuts.filter(function (c) { return c.k === k; }), reds = w.cuts.filter(function (c) { return c.code[0] === "0"; });
    V.base = fact((s.wind === 0 ? 8 : 0) + sure, (s.wind === 0 ? "亲家" : "子家") + "，光看副露和打出去的这张，至少 " + (sure > 5 ? "6 翻以上" : sure + " 翻"), V.call); V.yk = fact(Math.min(yk, 3), yk ? "碰出来的役牌有 " + yk + " 翻" : "没有碰出役牌", V.call); V.dleft = fact(b.un[k], "宝牌 " + name(k) + (b.un[k] ? " 还有 " + b.un[k] + " 枚没见到" : " 全都见到了")); V.rleft = fact(b.unred, b.unred ? "赤牌还有 " + b.unred + " 枚没见到" : "三枚赤牌都见到了");
    l = Math.min((threw.length ? 1 : 0) + (reds.length ? 2 : 0), 3); V.threw = fact(l, ["宝牌、赤牌他都没打过", "他自己打过宝牌", "他自己打过赤牌", "他自己打过宝牌，也打过赤牌"][l], threw.concat(reds).map(function (c) { return c.at; })); V.tile = fact(t === k ? 6 : sort(t, s), t === k ? "打出去的就是宝牌" : "打出去的 " + name(t) + " 是" + SORT[sort(t, s)] + "牌".replace("牌", sort(t, s) > 1 ? "这一类" : ""));
    l = !num(t) ? 2 : f.col === 3 ? 3 : suit(t) === f.col ? 1 : 0; V.tsuit = fact(l, l === 2 ? "打出去的是字牌" : l === 3 ? "数牌副露不是只有一门" : "数牌副露只有" + COLOR[f.col] + "，打出去的" + (l ? "也是" : "不是") + COLOR[f.col], V.call);
    var tri = Math.max.apply(null, [0, 1, 2, 3, 4, 5, 6].map(function (i) { return [0, 1, 2].filter(function (x) { return w.chi[9 * x + i] > 0; }).length; })), run = Math.max.apply(null, [0, 1, 2].map(function (x) { return [0, 3, 6].filter(function (i) { return w.chi[9 * x + i] > 0; }).length; }));
    V.tri = fact(tri, tri > 1 ? "同样的顺子，" + tri + " 门花色都吃了，像三色" : tri ? "吃出来的顺子，还没有两门花色一样的" : "没有吃过牌", V.call); V.run = fact(run, run > 1 ? "同一门的 123、456、789 吃了 " + run + " 组，像一气" : run ? "123、456、789 里吃了 1 组" : "123、456、789 一组都没吃", V.call); return V;
  }

  /* 山存量：三家各看一遍 */
  function wall(q, k, b, all) {
    var V = {}, un = b.un, n, l, hit = function (test) { return all.filter(test).length; }, at = function (list) { return all.reduce(function (sum, w) { return sum.concat(w.cuts.filter(function (c) { return list.indexOf(c.k) >= 0; }).map(function (c) { return c.at; })); }, []); }, own = function (w, t) { return t >= 0 && w.cuts.some(function (c) { return c.k === t; }); }, one = [move(k, 1), move(k, -1)], two = [move(k, 2), move(k, -2)];
    function homes(n, words, none) { return n ? "三家里有 " + n + " 家" + words : none; }
    V.base = fact(rank(k) * 5 + un[k], name(k) + "，还有 " + un[k] + " 枚没见到"); n = hit(function (w) { return own(w, k); }); V.by = fact(n, homes(n, "打过它", "它三家都没打过"), at([k])); n = hit(function (w) { return river(w, w.nd).first[k] <= 6; }); V.early = fact(n, homes(n, "前六张里就打了它", "没有人前六张里就打它"), at([k]));
    n = hit(function (w) { return own(w, one[0]) || own(w, one[1]); }); V.side = fact(n, homes(n, "打过挨着它的牌", "挨着它的牌，三家都没打过"), at(one)); n = hit(function (w) { return own(w, two[0]) || own(w, two[1]); }); V.two = fact(n, homes(n, "打过隔一张的牌", "隔一张的牌，三家都没打过"), at(two));
    n = hit(function (w) { return w.md[k] > 0 || one.some(function (t) { return t >= 0 && w.md[t] > 0; }); }); V.use = fact(n, homes(n, "的副露用着它或者挨着它的牌", "三家的副露都没用到它，也没用到挨着它的牌")); n = hit(function (w) { return num(k) && meldFacts(w, seatOf(q, w, w.seat)).col === suit(k); }); V.col = fact(n, homes(n, "数牌只副露了这一门", "没有哪一家的数牌只副露这一门"));
    n = sum(one.concat(two).map(function (t) { return t < 0 ? 0 : un[t]; })); l = bins(n, [3, 5, 7, 9, 11, 13]); V.around = num(k) ? fact(l, "它旁边两格以内的牌，一共还剩 " + ["2 枚以内", "3、4 枚", "5、6 枚", "7、8 枚", "9、10 枚", "11、12 枚", "13 枚以上"][l] + "没见到") : fact(9, "");
    V.dora = fact(near(b.dora, k), nearSay(b.dora, k)); l = bins(b.wall, [12, 20, 28, 36, 44]); V.turn = fact(l, "牌山还剩 " + ["11 张以内", "12 到 19 张", "20 到 27 张", "28 到 35 张", "36 到 43 张", "44 张以上"][l]); n = hit(function (w) { return w.decl > 0; }); V.reach = fact(Math.min(n, 2), n ? "有 " + n + " 家立直" : "没有人立直"); n = sum(all.map(function (w) { return w.calls.length; })); V.calls = fact(Math.min(n, 6), "三家一共副露了 " + n + " 次"); V.mine = fact(Math.min(b.own[k], 3), b.own[k] ? "您自己手里有 " + b.own[k] + " 张" : "您自己手里没有"); return V;
  }

  /* 一道题的一个选项，身上的每条线索 */
  function facts(q, option) {
    var b = board(q), seat = q.mode === "who" ? Number(option) : q.target[0], w;
    if (q.mode === "wall") return wall(q, k34(option), b, [1, 2, 3].map(function (r) { var s = (q.me + r) % 4, x = walk(q, s); x.seat = s; return x; }));
    w = walk(q, seat); if (["four", "single", "multi"].indexOf(q.mode) >= 0) return ron(q, seat, k34(option), b, w); if (q.mode === "held" || q.mode === "heldfill") return hold(q, seat, k34(option), b, w);
    return q.mode === "yaku" ? yaku(q, seat, option, b, w) : q.mode === "value" || q.mode === "valuefill" ? price(q, seat, k34(q.tile), b, w) : player(q, seat, b, w);
  }
  /* 每种题的线索，在计数里排第几 */
  var PLAYER = ["calls", "turn", "still", "since", "hcut", "begin", "kind1", "kind2", "mid", "hons", "fan", "pons", "deal", "shown", "incut", "offlast", "offmid", "inlast", "nsuit", "honp", "honlast"], RON = ["cls", "left", "comb", "kan", "broke", "broke2", "behind"], OPEN = ["calls", "fan", "flush", "pass", "pons", "meld", "after", "still"], TAIL = ["cut1", "cut2", "suji", "suit", "lines", "good", "dora", "turn", "hons", "span"], HOLD = ["kind", "left", "same", "beside", "beyond", "cut1", "cut2", "suit", "dora", "turn", "hons", "around"];
  var ORDER = { ron_riichi: RON.concat("decl", TAIL), ron_open: RON.concat(TAIL, OPEN, "pass3"), hold_riichi: HOLD, hold_open: HOLD.concat(OPEN), ready: PLAYER, flush: PLAYER, yaku: ["yaku", "fit", "left", "pass", "same"].concat(PLAYER), price: ["base", "yk", "dleft", "rleft", "threw", "tile", "tsuit", "tri", "run"].concat(PLAYER), wall_riichi: ["base", "by", "early", "side", "two", "use", "col", "around", "dora", "turn", "reach", "calls", "mine"] };
  ORDER.wall_open = ORDER.wall_riichi;
  function poolOf(q) { return ["four", "single", "multi"].indexOf(q.mode) >= 0 ? "ron_" + q.sit : q.mode === "held" || q.mode === "heldfill" ? "hold_" + q.sit : q.mode === "wall" ? "wall_" + q.sit : q.mode === "who" ? "ready" : q.mode === "value" || q.mode === "valuefill" ? "price" : q.mode; }
  /* 整手牌只数一次的几种：选项共用一条路，只是各看各的结果 */
  function oneRow(q) { return ["ready", "flush", "value", "valuefill"].indexOf(q.mode) >= 0; }
  /* 照桌上看得见的就知道不可能的选项，说为什么；可能的回空。只收确定的，不确定的一概不说 */
  function pay(han, fu, dealer) { var raw = fu * Math.pow(2, 2 + han), unit = han > 12 ? 8000 : han > 10 ? 6000 : han > 7 ? 4000 : han > 5 ? 3000 : han > 4 || raw > 2000 ? 2000 : raw; return Math.ceil(unit * (dealer ? 6 : 4) / 100) * 100; }
  /* 他荣和这张最少付多少：碰出来的役牌（连风 2 翻）、宝牌、赤牌，没有役牌的至少还要 1 翻役；符是 20 加上碰出来的刻子（幺九、字牌 4 符，别的 2 符） */
  function least(q) {
    var b = board(q), w = walk(q, q.target[0]), s = seatOf(q, w, q.target[0]), t = k34(q.tile), yk = sum(w.pon.map(function (n, i) { return n > 0 ? s.worth[i] : 0; })), han = w.md[b.dora] + w.redm + (t === b.dora ? 1 : 0) + Math.max(yk, 1), fu = 20;
    w.pon.forEach(function (n, k) { if (n > 0) fu += !num(k) || rank(k) === 0 ? 4 : 2; }); fu = fu === 20 ? 30 : Math.ceil(fu / 10) * 10;
    return { points: pay(han, fu, s.wind === 0), han: han, fu: fu, dealer: s.wind === 0 };
  }
  function cannot(q, option) {
    var x, b, w, s, t, n, more, fit, z = [31, 32, 33];
    function three(t) { return b.un[t] > 2 || (b.un[t] === 2 && b.own[t] > 0); } /* 他手里两张，另一张从别人那里来；您手里有的也算 */
    if (q.mode === "value" || q.mode === "valuefill") { x = least(q); return Number(option) < x.points ? "光看副露和打出去的这张，至少 " + x.han + " 翻 " + x.fu + " 符，" + (x.dealer ? "亲家" : "子家") + "最少付 " + x.points + " 点" : ""; }
    if (q.mode === "ready") return option === "3" && walk(q, q.target[0]).calls.length === 3 ? "副露三组，手里只剩四张，最多差两步" : "";
    if (q.mode !== "yaku" || option === "none") return "";
    n = YAKU.indexOf(option); if (n < 0) return ""; /* 问大类的旧题不在这里面 */
    b = board(q); w = walk(q, q.target[0]); s = seatOf(q, w, q.target[0]);
    if (n >= 12 && n <= 16) { t = [31, 32, 33, 27 + q.wind, 27 + s.wind][n - 12]; return three(t) ? "" : name(t) + (b.un[t] ? " 只剩 " + b.un[t] + " 枚没见到" : " 没有剩下的了") + "，凑不成三张"; }
    if (option === "shousangen") return w.calls.length < 3 && z.some(function (t, i) { return (b.un[t] > 1 || (b.un[t] === 1 && b.own[t] > 0)) && three(z[(i + 1) % 3]) && three(z[(i + 2) % 3]); }) ? "" : w.calls.length < 3 ? "三元牌剩的枚数不够，做不成了" : "副露了 3 组以上，做不成了";
    fit = facts(q, option).fit;
    if (["sanshoku", "ittsu", "doukou"].indexOf(option) >= 0) { more = w.calls.length - Math.floor(fit.l / 4); return more > 1 ? (fit.l > 3 ? "三组里只亮出 " + Math.floor(fit.l / 4) + " 组，别的副露已经有 " + more + " 组，做不成了" : "照副露看，做不成了") : ""; }
    return fit.l === 0 ? fit.say : "";
  }
  /* 亲家、子家各有各的点数：这个数他付不付得出来 */
  /* 听这张的搭子还有没有：单骑、双碰、两面、嵌张、边张，要用的牌还有没露面的，两面的另一头也不是他和不了的 */
  function reachable(q, tile) {
    var b = board(q), seat = q.target[0], w = walk(q, seat), t = k34(tile), off = {}, i, a, two, other;
    w.cuts.forEach(function (c) { off[c.k] = true; }); Object.keys(w.since).forEach(function (k) { off[k] = true; });
    if (b.un[t] + b.own[t] > 1 && b.un[t] > 0) return true;
    if (b.un[t] > 1 && b.un[t] + b.own[t] > 2 && b.un.some(function (n, k) { return n > 1 && k !== t && !off[k]; })) return true;
    if (!num(t)) return false;
    for (i = -2; i <= 0; i += 1) {
      a = move(t, i); if (a < 0 || move(a, 2) < 0) continue;
      two = [a, a + 1, a + 2].filter(function (k) { return k !== t; }); other = i === -2 ? move(t, -3) : i === 0 ? move(t, 3) : -1;
      if (two.every(function (k) { return b.un[k] > 0; }) && !(other >= 0 && off[other])) return true;
    }
    return false;
  }
  function legal(q, value) { for (var han = 1; han < 14; han += 1) for (var fu = 30; fu < 120; fu += 10) if (pay(han, fu, q.target[0] === q.oya) === Number(value)) return true; return false; }
  /* 打点数的是十四格，子家、亲家一格对一格 */
  var CELLS = [[1000, 1300, 1600, 2000, 2600, 3200, 3900, 5200, 6400, 7700, 8000, 12000, 16000, 24000], [1500, 2000, 2400, 2900, 3900, 4800, 5800, 7700, 9600, 11600, 12000, 18000, 24000, 36000]];
  function cellsOf(q) { return CELLS[q.target[0] === q.oya ? 1 : 0]; }
  function cellOf(q, value) { return cellsOf(q).indexOf(Number(value)); }
  /* 两种题和牌桌上自然出现的不一样多，数出来的要折一下才能和机器队比。差几步听牌：NATURE 是牌桌上四样各占多少，MIX 是出的题里各占多少（一代机器队一份），两边相除。
     真假染手：一眼看得出来的不出题，剩下的都是两可的，数出来偏到一边的，真的没有那么偏。LEAN 是照真结果定的（对数几率上一条直线） */
  var NATURE = [0.459, 0.409, 0.118, 0.014], MIX = { 1: [0.30, 0.32, 0.24, 0.14], 2: [0.28, 0.37, 0.27, 0.08] }, LEAN = [0.05, 0.25];
  function mixOf(team) { return MIX[team] || MIX[1]; }
  function odds(p) { return Math.log(p / (1 - p)); }
  function back(z) { return 1 / (1 + Math.exp(-z)); }
  /* 数出来的次数折成每个选项几成，和 open 一一对应。get(i) 是第 i 个选项最后一步的 [线索, 出现几次, 各样结果几次…]，数不到的没有。
     四选一、四种里恰好一种在手里、两家恰好一家听牌：先各看各的，再照“恰好一个是对的”折成 100%。山存量：四种各有几枚在山里的分布，算出每一种单独最多的机会 */
  function shares(q, open, get, team, gone) {
    function out(i) { return Boolean(gone && gone(open[i])); } /* 照牌理不可能的：同一档的别的手牌里有过，他这一手配不出来，去掉它再折成 100% */
    function yes(i) { var x = out(i) ? null : get(i); return x ? ((q.mode === "who" ? x[2] : x[3]) || 0) / x[1] : 0; } /* 谁听牌了：头一样结果就是听牌 */
    function whole(list) { var all = sum(list); return list.map(function (x) { return all ? x / all : 0; }); }
    var x = oneRow(q) ? get(0) : null, d;
    if (oneRow(q) && !x) return open.map(function () { return 0; });
    if (q.mode === "ready") return whole(open.map(function (_, i) { return out(i) ? 0 : mixOf(team)[i] / NATURE[i] * (x[2 + i] || 0) / x[1]; }));
    if (q.mode === "flush") { d = back(LEAN[0] + LEAN[1] * odds(Math.min(0.995, Math.max(0.005, (x[3] || 0) / x[1])))); return open.map(function (code) { return code === "yes" ? d : 1 - d; }); }
    if (q.mode === "value" || q.mode === "valuefill") { d = open.map(function (value, i) { var c = cellOf(q, value); return c < 0 || out(i) ? 0 : (x[2 + c] || 0) / x[1]; }); return whole(d); }
    if (q.mode === "wall") {
      d = open.map(function (_, i) { var y = get(i); return y ? [0, 1, 2, 3, 4].map(function (n) { return (y[2 + n] || 0) / y[1]; }) : [1, 0, 0, 0, 0]; });
      return whole(d.map(function (mine, i) { return sum(mine.map(function (p, n) { return p * d.reduce(function (all, other, j) { return j === i ? all : all * sum(other.slice(0, n)); }, 1); })); }));
    }
    d = open.map(function (_, i) { return yes(i); });
    return q.mode === "four" || q.mode === "held" || q.mode === "who" ? whole(d.map(function (p) { return p / Math.max(1 - p, 0.001); })) : d;
  }
  return { cannot: cannot, reachable: reachable, cellsOf: cellsOf, board: board, least: least, legal: legal, shares: shares, mixOf: mixOf, NATURE: NATURE, oneRow: oneRow, cellOf: cellOf, facts: facts, ORDER: ORDER, poolOf: poolOf, k34: k34, name: name };
});
