/* 读牌擂台的“依据”：一个选项的百分比，是照哪几条看得见的线索、从多少个真实局面里数出来的。服务器只给数，话在这里说。
   每条线索先照题面算出是第几级，再说成一句话；数数的时候用的是同样的算法。
   每一句都照人读的意思核过全部的题，改一个字也要重核。写的时候守这几条：
     点了名的每一张牌，各自都要做到那句话；说没有，就是一次也没有；打过几张、前五张、最近三张，被别家吃碰走的也算；
     点亮的正好是说到的那几张，立直家在宣言牌以后摸切的不算线索，话里写明“宣言牌以前”，也不点亮；上家、下家照看的人的位置说，他的上家另外写明；说死的，必须牌理上定得死；说到哪一边，就写出那一边的牌；
     写准数，写明是谁、从什么时候算起；数数的时候归在一档的，另写在次数旁边：话说得比那一档窄的，都要写，不然后面再加一条早就说过的，次数还往下掉，看的人会以为数错了；
     只是这一手才有的情形，和那一档没有关系的，写在小字里 */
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
        w.cuts.push({ k: k, code: e[2], hand: !e[3], forced: called, at: i, taken: false }); called = false;
        if (!e[3]) w.still = {};
        if (!w.decl) since = {}; /* 立直以后别家打过的，一直算现物 */
        if (said && !w.decl) { w.decl = w.cuts.length; since = {}; }
      }
      if ((e[0] === "c" || e[0] === "p") && e[4] === seat) w.cuts[w.cuts.length - 1].taken = true; /* 他刚打的这张被别家吃碰走了 */
      if ((e[0] === "c" || e[0] === "p") && e[1] === seat) {
        var used = e[3].map(k34), low = Math.min.apply(null, used.concat(k));
        if (w.calls.length) { drop(w.any, k); if (e[4] === before) drop(w.left, k); } else w.first = w.cuts.length;
        w.calls.push({ chi: e[0] === "c", k: k, low: low, at: i, red: e[3].concat(e[2]).some(function (code) { return code[0] === "0"; }) }); w.last = w.cuts.length; called = true; w.still = {};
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
  /* 副露里已经亮全了的役（三色、一气、三色同刻）：不管手里是什么、和哪一张，他都有役 */
  function made(w) {
    function has(box, list) { return list.every(function (k) { return box[k] > 0; }); }
    return [0, 1, 2, 3, 4, 5, 6, 7, 8].some(function (i) { return has(w.pon, [i, 9 + i, 18 + i]) || (i < 7 && has(w.chi, [i, 9 + i, 18 + i])); }) || [0, 9, 18].some(function (a) { return has(w.chi, [a, a + 3, a + 6]); });
  }
  /* 役从哪来，数牌副露在哪一门 */
  function meldFacts(w, s) {
    var suits = [0, 1, 2].filter(function (x) { return sum(w.md.slice(9 * x, 9 * x + 9)) > 0; }), yk = w.pon.some(function (n, k) { return n > 0 && s.worth[k] > 0; }), edge = w.md.some(function (n, k) { return n > 0 && (!num(k) || rank(k) === 0); });
    return { fan: yk ? 1 : !edge ? 2 : 3, col: suits.length === 1 ? suits[0] : 3, ms: suits.length };
  }
  /* 某一张牌对着 k 看是几：同一门的，照离哪一头近折过来写成 1 到 9；10 是别的门，11 是字牌，12 是没有这张 */
  function facing(t, k) { if (t < 0) return 12; if (!num(t)) return 11; if (!num(k) || suit(t) !== suit(k)) return 10; var a = m9(t), b = m9(k); return (b > 4 ? 8 - a : b === 4 ? Math.min(a, 8 - a) : a) + 1; }
  function near(dora, k) { var g; if (k === dora) return 1; if (!num(k) || !num(dora) || suit(k) !== suit(dora)) return 0; g = Math.abs(k - dora); return g === 1 ? 2 : g === 2 ? 3 : 4; }
  function nearSay(dora, k) { return ["它和宝牌不沾边", "它就是宝牌", "宝牌 " + name(dora) + " 挨着它", "宝牌 " + name(dora) + " 和它隔一张", "宝牌 " + name(dora) + " 和它同一门"][near(dora, k)]; }
  /* ---------- 怎么说 ---------- */
  /* 一条线索：l 第几级；say 怎么说，写准数；on 说的是桌上哪几件事；note 要当心的地方，另起一行写；band 数数的时候归在一档的是哪些，写在次数旁边 */
  function fact(l, say, on, note, band) { return { l: l, say: say, on: (on || []).filter(function (x) { return x >= 0; }), note: note || "", band: band || "" }; }
  function ats(cuts) { return cuts.map(function (c) { return c.at; }); }
  /* 哪几组副露里有这样的牌 */
  function sets(w, test) { return ats(w.calls.filter(function (c) { return (c.chi ? [c.low, c.low + 1, c.low + 2] : [c.k]).some(test); })); }
  /* x 归在哪一档，和它一档的写成“4 到 6 种”；一档里只有它自己的回空。from 是最少会有几个，top 是最多 */
  function bandOf(x, edges, unit, from, top) {
    var i = bins(x, edges), lo = i ? edges[i - 1] : from || 0, hi = Math.min(edges[i] - 1, top || Infinity);
    return i === edges.length ? lo + " " + unit + "以上" : lo === hi ? "" : !i ? hi + " " + unit + "以内" : lo + (hi - lo === 1 ? "、" : " 到 ") + hi + " " + unit;
  }
  function cap(n, top, unit) { return n >= top ? top + " " + unit + "以上" : ""; }
  /* 一张手切、宣言牌是什么：同一门的写牌名；别的门、字牌归成一档，牌名写在括号里。k 是问的那张，extra 是括号里另外要写的（“就是宣言牌”） */
  function cutIs(t, k, extra, is) {
    var word = !num(t) ? "字牌" : !num(k) ? "数牌" : suit(t) !== suit(k) ? "别的花色" : "", more = extra ? "，" + extra : "";
    return word ? (is && word === "别的花色" ? "在" : is || "") + word + "（" + name(t) + more + "）" : (is || "") + " " + name(t) + (extra ? "（" + extra + "）" : "");
  }
  var RANKS = ["一、九", "二、八", "三、七", "四、六", "五"], OWN = "那一张是吃碰以后马上打的，也算手切；平常的手切同样在这一档里。", ONCE = "手切过的不到 2 张", NOTONE = "不止一门、还没有副露数牌的都算";
  function gone1(c) { return c.taken ? "被吃碰走了" : ""; }
  function EARLY(n) { return "数的都是打过八张以上的，" + n + " 张算早的。"; }
  /* 这几件事是哪几家做的。光写“上家”，分不清是您的还是他的，一律写“您的上家” */
  function who(q, events) { var list = ["您", "您的下家", "您的对家", "您的上家"].filter(function (_, r) { return events.some(function (i) { return (q.ev[i][1] - q.me + 4) % 4 === r; }); }); return list.length > 1 ? list.slice(0, -1).join("、") + "和" + list[list.length - 1] : list[0]; }
  /* 他的上家是谁。光写“上家”，会被看成您的上家 */
  function upper(q, seat) { return ["您（他的上家）", "他的上家（您的下家）", "他的上家（您的对家）"][(seat + 3 - q.me) % 4]; }
  /* 被别家吃碰走的，牌河里数不到，也算他打过的：数在里面的时候写明 */
  function plus(cuts) { return cuts.some(function (c) { return c.taken; }) ? "（连被吃碰走的）" : ""; }
  function count(cuts) { return cuts.length ? "打过 " + cuts.length + " 张" + plus(cuts) : "一张都没打过"; }
  /* 筋剩几条。list 是每条小的那一头；五条以内的写出是哪几条。不说“只剩”：同样的局面里，四条也可能算多的 */
  function left(list) { return list.length ? "还剩 " + list.length + " 条" + (list.length < 6 ? "：" + list.map(function (t) { return (m9(t) + 1) + "-" + name(t + 3); }).join("、") : "") : "一条都没有了"; }
  /* 字牌对他是什么 */
  function honor(k, s) { return s.worth[k] > 0 ? (k > 30 ? "役牌" : "他的役牌") : "他的客风"; }
  /* 一种牌他是什么时候打的。end 是数到第几张为止，算第几级只看到那里；late 是最近三张怎么说（不分的不给），early 是先看前五张还是先看最近三张。
     回第几级（0 没打过，1 第五张以后，2 前五张里，3 最近三张里）、怎么说、说的是哪几件事。立直家宣言以后是摸到什么打什么，不算线索：“第五张以后”的后头要写明“宣言牌以前”，不然牌河里后来又摸切的那一张也像是说到了。
     被吃碰走的不在牌河里，照牌河数会数成别的时候的，写明 */
  function moment(w, t, end, late, early) {
    var all = w.cuts.slice(0, w.decl || w.nd).map(function (c, i, list) { return { k: c.k, at: c.at, i: i + 1, taken: c.taken, seen: i + 1 - list.slice(0, i).filter(function (x) { return x.taken; }).length }; }).filter(function (c) { return c.k === t; }), mine = all.filter(function (c) { return c.i <= end; });
    function first5(c) { return c.i <= 5; }
    function last3(c) { return c.i <= end && end - c.i < 3; }
    function between(c) { return c.i > 5 && (!w.decl || c.i < w.decl); }
    function made(s, when, test) {
      var list = all.filter(test), shown = list.filter(function (c) { return !c.taken; });
      return { t: t, s: s, when: when, on: ats(list), off: !shown.length ? "（被吃碰走了）" : s === 1 && shown.some(function (c) { return c.seen <= 5; }) ? "（把被吃碰走的也数上）" : "" };
    }
    if (!mine.length) return { t: t, s: 0, on: [], off: "" };
    if (mine.some(first5) && (early || !late || !mine.some(last3))) return made(2, "前五张里", first5);
    return late && mine.some(last3) ? made(3, late, last3) : made(1, "第五张以后" + (w.decl ? "、宣言牌以前" : ""), between);
  }
  /* 点了名的几张，张张都交代：一样的合起来说，不一样的各说各的，没打过的也写明。till 是数到哪里（“宣言牌以前”）；其中有一张就是宣言牌、以前没打过的，写明是哪一张，也点亮。decl 是宣言的那一张 */
  function told(head, list, till, decl) {
    var hit = list.filter(function (x) { return x.s; }), alike = hit.length === list.length && hit.every(function (x) { return x.when === hit[0].when && x.off === hit[0].off; }), all = list.length > 1 ? "都" : "", mine = Boolean(decl) && list.some(function (x) { return x.t === decl.k && !x.s; });
    return { on: hit.reduce(function (sum, x) { return sum.concat(x.on); }, mine ? [decl.at] : []), say: head + "，" + (!hit.length ? till + "他" + all + "没打过" + (mine ? "（" + name(decl.k) + " 是宣言牌）" : "") : alike ? "他" + hit[0].when + all + "打过" + hit[0].off
      : hit.concat(list.filter(function (x) { return !x.s; })).map(function (x) { return name(x.t) + (x.s ? " 他" + x.when + "打过" + x.off : mine && x.t === decl.k ? " 是宣言牌，以前没打过" : " " + till + "没打过"); }).join("，")) };
  }
  /* 别家打过 t、他没要：3 他最后一次手切以后，2 他副露以后他的上家打过，1 他副露以后别家打过，0 没有。从头一次副露算起。it 是怎么叫这张牌，pon 是只能碰的（字牌） */
  function letGo(q, w, seat, t, it, pon) {
    var l = w.still[t] ? 3 : w.left[t] ? 2 : w.any[t] ? 1 : 0, on = w.still[t] || w.left[t] || w.any[t] || [], from = "他第一次副露以后，", also = w.calls.some(function (c) { return c.k === t; }) ? "（另有一张他吃碰走了）" : "", but = pon ? "（他碰走的不算）" : "（他吃碰走的不算）";
    return { l: l, on: on, say: l === 3 ? "他最后一次手切以后，" + who(q, on) + "打过" + it + "，他没" + (pon ? "碰也没和" : "和") : l === 2 ? from + upper(q, seat) + "打过" + it + "，他没" + (pon ? "碰" : "吃也没碰") + also : l ? from + who(q, on) + "打过" + it + "，他没碰" + also + "；" + upper(q, seat) + "那以后没打过" + but : from + "别家还没有打过" + it + but };
  }
  var FAN = ["", "他碰了役牌", "副露全是二到八，像断幺", "没碰役牌，副露里又有幺九或字牌，断幺做不成"], TURN = [7, 9, 11, 13, 15, 17];
  function fanOf(w, s, f, call) { return fact(f.fan, FAN[f.fan], f.fan === 1 ? sets(w, function (t) { return s.worth[t] > 0; }) : call); }
  function callsOf(w, call) {
    var pons = sum(w.pon), chis = sum(w.chi);
    return fact(Math.min(pons, 3) * 4 + Math.min(chis, 3), pons && chis ? "他碰了 " + pons + " 次，吃了 " + chis + " 次" : pons ? "他碰了 " + pons + " 次，没有吃过" : "他吃了 " + chis + " 次，没有碰过", call, "", pons > 2 ? "碰 3 次以上" : chis > 2 ? "吃 3 次以上" : "");
  }
  /* 最后一次手切以后又摸切了几张 */
  function stillOf(w) {
    var hand = 0, list; w.cuts.forEach(function (c, i) { if (c.hand) hand = i + 1; }); list = w.cuts.slice(hand);
    return fact(Math.min(list.length, 5), list.length ? "最后一次手切以后，他又摸切了 " + list.length + " 张" + plus(list) : "他最近打的一张是手切" + (w.cuts[w.cuts.length - 1].taken ? "（被吃碰走了）" : ""), ats(list.length ? list : w.cuts.slice(-1)), !list.length && w.cuts[w.cuts.length - 1].forced ? OWN : "", cap(list.length, 5, "张"));
  }

  /* 读铳牌、他手里有没有，两种都有的几条。立直家的牌河只数到宣言牌：以后是摸到什么打什么，看不出手牌。话里要写明，不然和牌桌上摆着的对不上 */
  function common(q, w, s, b, k, reach, end, seat) {
    var V = {}, sofar = w.cuts.slice(0, end), decl = reach ? sofar[end - 1] : null, till = reach ? "到宣言牌为止，" : "", lead = !reach ? "不算吃碰以后马上打的，" : s.ron ? "不算宣言牌，" : "", list;
    var hands = (reach && s.ron ? sofar.slice(0, -1) : sofar).filter(function (c) { return c.hand && !c.forced; }), k1 = hands[hands.length - 1], k2 = hands[hands.length - 2];
    function cutSay(words, c) { return lead + "他" + (!c ? k1 ? "只手切过一张（" + [name(k1.k), gone1(k1)].filter(Boolean).join("，") + "）" : "没有手切过" : words + cutIs(c.k, k, [decl && c.at === decl.at ? "就是宣言牌" : "", gone1(c)].filter(Boolean).join("，"), "是")); }
    V.cut1 = fact(facing(k1 ? k1.k : -1, k), cutSay("最后一张手切", k1), k1 ? [k1.at] : []); if (reach && !s.ron) lead = "连宣言牌在内，"; V.cut2 = fact(facing(k2 ? k2.k : -1, k), cutSay("倒数第二张手切", k2), k2 ? [k2.at] : k1 ? [k1.at] : [], "", k2 ? "" : ONCE);
    list = sofar.filter(function (c) { return suit(c.k) === suit(k); }); V.suit = fact(Math.min(list.length, 5), till + (num(k) ? COLOR[suit(k)] : "字牌") + "他" + count(list), ats(list), "", cap(list.length, 5, "张"));
    V.dora = fact(near(b.dora, k), nearSay(b.dora, k)); V.turn = fact(bins(end, TURN), (reach ? "他打到第 " + end + " 张立直" : "他打过 " + end + " 张牌") + plus(sofar), reach ? [decl.at] : ats(sofar), reach || end > 9 ? "" : EARLY(end), reach ? bandOf(end, TURN, "张") : bandOf(end, TURN.slice(1), "张", 8));
    list = sofar.filter(function (c) { return !num(c.k); }); V.hons = fact(bins(list.length, [1, 2, 3, 4, 6]), till + "字牌他" + count(list), ats(list), "", bandOf(list.length, [1, 2, 3, 4, 6], "张"));
    if (!reach) opened(V, q, w, s, k, seat);
    return V;
  }
  /* 只有副露家才有的几条 */
  function opened(V, q, w, s, k, seat) {
    var f = meldFacts(w, s), call = ats(w.calls), nums = sets(w, num), col = f.col < 3 ? COLOR[f.col] : "", own = w.cuts.filter(function (c) { return f.col < 3 && suit(c.k) === f.col; }), few = own.length, mine = num(k) && suit(k) === f.col, forced = w.cuts.filter(function (c) { return c.forced; }).pop(), beside, same, l;
    V.calls = fact(Math.min(w.calls.length, 4), "他副露了 " + w.calls.length + " 次", call); V.fan = fanOf(w, s, f, call);
    V.flush = f.ms > 1 ? fact(8, "他副露的数牌不止一门，做不成染手", nums) : f.ms === 0 ? fact(9, "他还没有副露数牌", call)
      : fact(mine ? Math.min(few, 3) : (num(k) ? 6 : 4) + (few > 1 ? 1 : 0), "他副露的数牌只有" + col + "；" + name(k) + (mine ? " 就是" + col : num(k) ? " 不是" + col : " 是字牌") + "，" + col + "他" + count(own), nums.concat(ats(own)), "", mine ? cap(few, 3, "张") : few > 1 ? "2 张以上" : "不到 2 张");
    l = letGo(q, w, seat, k, " " + name(k)); V.pass = fact(l.l, l.say, l.on); V.pons = callsOf(w, call);
    beside = num(k) && [1, -1].some(function (d) { return w.md[move(k, d)] > 0; }); same = w.md[k] > 0; l = (beside ? 1 : 0) + (same ? 2 : 0);
    V.meld = fact(l, ["副露里没有它，也没有挨着它的牌", "副露里有挨着它的牌", "副露里已经用了它", "副露里用了它，也用了挨着它的牌"][l], l ? sets(w, function (t) { return t === k || (num(k) && (t === move(k, 1) || t === move(k, -1))); }) : call);
    V.after = fact(facing(forced ? forced.k : -1, k), !forced ? "他还没有在吃碰以后打过牌" : "最后一次吃碰以后马上打的" + cutIs(forced.k, k, gone1(forced), "是"), forced ? [forced.at] : []);
    V.still = stillOf(w);
  }

  /* 读铳牌 */
  function ron(q, seat, k, b, w) {
    var reach = q.sit === "riichi", s = seatOf(q, w, seat), end = reach ? w.decl : w.nd, solo = w.calls.length === 4; s.ron = true;
    var V = common(q, w, s, b, k, reach, end, seat), un = b.un, r = river(w, end), both = num(k) && m9(k) >= 3 && m9(k) <= 5, till = reach ? "宣言牌以前" : "", decl = reach ? w.cuts[end - 1].k : -1, said = reach ? w.cuts[end - 1] : null;
    function gone(t) { return s.passed(t) || (!reach && Boolean(w.still[t])); }
    function prior(t) { return t in r.first && (!reach || r.first[t] < end); }
    function can(x) { return un[x[0]] * un[x[1]] > 0; }
    function between(t) { return t > k ? [k + 1, k + 2] : [k - 2, k - 1]; }
    function line(t) { return (Math.min(m9(k), m9(t)) + 1) + "-" + name(Math.max(k, t)); }
    var up = num(k) && m9(k) <= 5 && !gone(k + 3), dn = num(k) && m9(k) >= 3 && !gone(k - 3), lines = (up ? 1 : 0) + (dn ? 1 : 0), over = [k - 3, k + 3].filter(function (t, i) { return num(k) && (i ? m9(k) <= 5 : m9(k) >= 3) && gone(t); });
    /* 筋是怎么过的：他自己打过，还是别家打过、他没和 */
    var how = over.map(function (t) { var own = w.cuts.filter(function (c) { return c.k === t; }), other = (reach ? w.since : w.still)[t] || []; return { t: t, own: own.length > 0, say: own.length ? "他打过" : (reach ? "立直以后" : "") + who(q, other) + "打过" + (reach ? "" : "，他没和"), on: own.length ? ats(own) : other }; });
    /* 只靠别家打过、他没和来排除的筋，过的时候他不一定和得了，牢不牢要看他的役：副露全是二到八、过的是一、九（多半做断幺），或者没碰役牌、断幺也做不成（可能只有一头有役）。
       两样不在内：他上一次打牌以后才过的（同一巡里他振听，那条筋这一刻真的和不了）；中间那两种牌有一种四枚都见到了的（两面本来就凑不出来） */
    function loose(t) { return !reach && !(t in r.first) && !s.passed(t) && Boolean(w.still[t]) && can(between(t)); }
    var soft = over.filter(function (t) { return loose(t) && !made(w) && (V.fan.l === 3 || (V.fan.l === 2 && rank(t) === 0)); }), turn = over.filter(function (t) { return !reach && !solo && !(t in r.first) && s.passed(t) && can(between(t)) && !made(w) && (V.fan.l === 3 || (V.fan.l === 2 && rank(t) === 0)); }), note = solo ? "他副露了四组，只剩一张暗牌，只能单骑。" : !soft.length ? "" : names(soft) + " 他没和，不等于他不听 " + soft.map(line).join("、") + "：" + (V.fan.l === 2 ? "他像断幺，那时候 " + names(soft) + " 不一定和得了。" : "他没碰役牌，断幺也做不成，那时候 " + names(soft) + " 不一定有役。") + (b.wall ? "" : "您现在打的是最后一张，河底也算役，别的役都没有也和得了。");
    V.cls = fact(num(k) ? rank(k) * 3 + (both ? 2 : 1) - lines : 15 + (s.worth[k] > 0 ? 1 : 0), !num(k) ? honor(k, s) + " " + name(k) : !over.length ? "无筋的 " + name(k) : (!both ? "筋牌 " : over.length > 1 ? "两筋的 " : "半筋的 ") + name(k) + "（" + (how.length > 1 && how[0].own && how[1].own ? names(over) + " 他都打过" : how.map(function (x) { return name(x.t) + " " + x.say; }).join("；")) + "）", how.reduce(function (all, x) { return all.concat(x.on); }, []), note + (turn.length ? names(turn) + " 是他上一次打牌以后才过的：同一巡里没有役也算振听，这一刻 " + turn.map(line).join("、") + " 他真的和不了。" : ""), !num(k) ? (s.worth[k] > 0 ? "役牌" : "客风") : (!over.length ? "无筋的" + RANKS[rank(k)] : (!both ? "筋牌的" : over.length > 1 ? "两筋的" : "半筋的") + RANKS[rank(k)] + "，不分筋是谁打过的"));
    /* 筋那头别家打过、可是不算过的：打在他立直以前，或者那以后他又手切过，那时候他的手牌还在变。打底的这一条里说清楚，别的几条数筋的时候也照这个算 */
    var target = ["您", "您的下家", "您的对家", "您的上家"][(seat - q.me + 4) % 4], stale = solo ? [] : [k - 3, k + 3].filter(function (t, i) { return num(k) && (i ? m9(k) <= 5 : m9(k) >= 3) && !gone(t); }).map(function (t) { return { t: t, on: q.ev.map(function (e, i) { return e[0] === "d" && e[1] !== seat && k34(e[2]) === t && !(q.ev[i + 1] && /^[cp]$/.test(q.ev[i + 1][0]) && q.ev[i + 1][1] === seat) ? i : -1; }).filter(function (i) { return i >= 0; }) }; }).filter(function (x) { return x.on.length; });
    if (stale.length) V.cls.note += stale.map(function (x) { return name(x.t) + " " + who(q, x.on) + "打过"; }).join("，") + (reach ? "，可那是" + target + "立直以前，不算过。" : "，可那以后" + target + "又手切过，不算过。");
    V.left = fact(un[k], un[k] ? (un[k] === 4 ? "一枚都没见到" : "还有 " + un[k] + " 枚没见到") : "剩下的都在您手里");
    /* 要的两张各剩几枚；有四枚都见到了的，写明是哪一张。他只剩一张暗牌的，说不上谁听它，只写枚数 */
    function rest(x) { var none = x.filter(function (t) { return !un[t]; }), out = solo ? "" : "，凑不出来"; return names(x) + "，" + (none.length > 1 ? "两种各四枚都见到了" + out : none.length ? name(none[0]) + " 四枚都见到了" + out : "还剩 " + un[x[0]] + " 枚、" + un[x[1]] + " 枚没见到"); }
    /* 几种搭子放在一起说：heads 是各自怎么开头，凑得出来的合起来数一共几种 */
    function shapes(list, heads, all) {
      var good = list.filter(can).length, seen = 0;
      return list.map(function (x, i) { if (can(x)) seen += 1; return (solo ? "它旁边的 " : heads[i]) + rest(x) + (!solo && can(x) && seen === good ? "，搭子" + (good > 1 ? "一共" : "") + "能凑 " + all + " 种" : ""); }).join("；");
    }
    var ways = (up ? [[k + 1, k + 2]] : []).concat(dn ? [[k - 2, k - 1]] : []), good2 = ways.filter(can), bad2 = ways.filter(function (x) { return !can(x); }), comb = sum(ways.map(function (x) { return un[x[0]] * un[x[1]]; }));
    var inner = num(k) && m9(k) >= 1 && m9(k) <= 7 ? [[k - 1, k + 1]] : [], outer = m9(k) === 2 && num(k) ? [[k - 2, k - 1]] : m9(k) === 6 && num(k) ? [[k + 1, k + 2]] : [], kan = sum(inner.concat(outer).map(function (x) { return un[x[0]] * un[x[1]]; }));
    V.comb = fact(!num(k) || !lines ? 9 : bins(comb, [1, 4, 7, 10, 13, 17, 25]), !lines ? "" : shapes(good2.concat(bad2), ["两面听它，手里要有 ", good2.length > 1 ? "或者 " : "另一边要有 "], comb), [], "", solo ? "" : bandOf(comb, [1, 4, 7, 10, 13, 17, 25], "种"));
    V.kan = fact(!num(k) || lines ? 9 : bins(kan, [1, 4, 7, 10, 13]), !num(k) ? "" : !inner.length ? "嵌张、边张听不到它" + (over.some(loose) ? "" : "，要铳只能是单骑、双碰") : shapes(inner.concat(outer), ["嵌张听它，手里要有 ", "边张听它，手里要有 "], kan), [], "", solo ? "" : bandOf(kan, [1, 4, 7, 10, 13], "种"));
    /* 那几张牌他打过没有：立直家只看宣言牌以前的。几张合起来是几级，照最早的一张、最晚的一张算（和数数的时候一样）；说的时候各说各的 */
    function level(list) {
      var hit = list.filter(function (t) { return t >= 0 && prior(t); }), first = Math.min.apply(null, hit.map(function (t) { return r.first[t]; })), last = Math.max.apply(null, hit.map(function (t) { return r.last[t]; }));
      return !hit.length ? 0 : first <= 5 ? 2 : !reach && end - last < 3 ? 3 : 1;
    }
    /* 两张合起来归在哪一档。lead 是挨着它的两张（照牌河先看有没有最近三张里的），别的先看有没有前五张里的 */
    function pairBand(l, lead) { return ["", "有一张打过就算，都不在前五张里" + (reach ? "" : "，也不在最近三张里"), "有一张在前五张里打过就算" + (lead && !reach ? "，没有最近三张里才打的" : ""), lead ? "有一张是最近三张里才打的就算" : "前五张里没有，有一张在最近三张里打过就算"][l]; }
    function broken(l, head, list, tail) { var x = told((solo ? "它旁边的 " : head) + names(list) + (solo ? "" : tail || ""), list.map(function (t) { return moment(w, t, reach ? end - 1 : end, reach ? "" : "最近三张里", true); }), till, said); return fact(l, x.say, x.on, "", list.length > 1 ? pairBand(l % 4, l > 3) : ""); }
    /* 两边里只说了一边的：另一边怎么算，写在次数旁边，不然会以为另一边打过、或者没打过 */
    function aside(f, words) { f.band = (f.band ? f.band + "；" : "") + words; }
    var sides = good2.map(function (x) { return { tiles: x, s: level(x) }; }).sort(function (x, y) { return x.s - y.s; }), next = [move(k, -1), move(k, 1)].filter(function (t) { return t >= 0; }), a, c;
    if (!num(k)) V.broke = fact(9, "");
    else if (sides.length) { V.broke = broken(sides[0].s, sides.length > 1 ? "两面听它，" : "两面听它，手里要有 ", sides[0].tiles, sides.length > 1 ? " 这一边" : ""); if (sides.length > 1) aside(V.broke, sides[0].s ? "另一边也打过" : "另一边打没打过，不分"); }
    else V.broke = broken(4 + Math.max.apply(null, next.map(function (t) { return level([t]); })), "挨着它的 ", next);
    if (sides.length > 1) { V.broke2 = sides[1].s ? broken(sides[1].s, "两面听它，", sides[1].tiles, " 这一边") : broken(0, "两面听它，两边要的 ", sides[0].tiles.concat(sides[1].tiles).sort(function (x, y) { return x - y; })); if (sides[1].s) aside(V.broke2, "另一边打没打过，不分"); }
    else V.broke2 = fact(9, lines < 2 ? "" : bad2.length > 1 ? "两面听它，两边都凑不出来：" + bad2.map(rest).join("；") : (solo ? "它旁边的 " : "两面听它，") + rest(bad2[0]).replace("，", solo ? "，" : " 这一边，"));
    if (up !== dn && num(k)) { a = move(k, up ? -1 : 1); c = line(up ? k + 3 : k - 3); c = (both ? "它只剩 " : "它的两面只有 ") + c + " 这一头，外侧"; V.behind = a < 0 ? fact(0, c + "没有牌了") : broken(level([a]), c + "的 ", [a]); if (!V.behind.l && !solo) V.behind.band = "外侧没有牌、有牌他没打过的都算"; } else V.behind = fact(9, "");
    if (reach) { a = w.cuts[end - 1]; V.decl = fact(facing(a.k, k) + (a.hand ? 0 : 13), "宣言牌是" + (a.hand ? "手切" : "摸切") + "的" + cutIs(a.k, k, gone1(a)), [a.at]); }
    /* 筋是谁打出来的、什么时候：0 无筋，1 他前五张里打的，2 他第五张以后打的，3 宣言牌，4 不是他宣言以前打的，5 两边都过了 */
    a = over[0]; c = over.length ? moment(w, a, end, "", true) : null;
    V.suji = !num(k) ? fact(9, "") : !over.length ? fact(0, "") : over.length > 1 ? fact(5, "") : !(a in r.first) ? fact(4, name(a) + " 是" + (!reach ? who(q, how[0].on) + "打过、他没和的" : how[0].own ? "他立直以后自己摸切的" : "立直以后" + who(q, how[0].on) + "打过的"), how[0].on) : reach && r.first[a] === end ? fact(3, name(a) + " 就是宣言牌", [w.cuts[end - 1].at]) : fact(r.first[a] <= 5 ? 1 : 2, name(a) + " 是他" + c.when + "打的" + c.off, c.on);
    var alive = [], good = [], x, t;
    for (x = 0; x < 3; x += 1) for (t = 9 * x; t < 9 * x + 6; t += 1) {
      if (!gone(t) && !gone(t + 3) && un[t + 1] > 0 && un[t + 2] > 0) alive.push(t);
      if (!gone(t) && !gone(t + 3) && (reach || !w.left[t] && !w.left[t + 3]) && un[t + 1] * un[t + 2] >= 4 && !prior(t + 1) && !prior(t + 2)) good.push(t);
    }
    V.lines = fact(bins(alive.length, [4, 6, 8, 10, 12, 14]), (solo ? "桌面上" : "") + "没排除的筋，" + left(alive), [], "两头没过、中间也凑得出来的，算没排除；别家打过的，只算他" + (reach ? "立直" : "最后一次手切") + "以后的。" + (num(k) || solo ? "" : "数牌上能听的越少，听字牌的就越多。"), bandOf(alive.length, [4, 6, 8, 10, 12, 14], "条"));
    V.good = fact(Math.min(good.length, 11), (solo ? "桌面上" : "") + (alive.length ? "没排除的筋 " + alive.length + " 条里，" + (good.length ? "特别像他在等的有 " + good.length + " 条" + (good.length < 6 ? "：" + good.map(function (t) { return (m9(t) + 1) + "-" + name(t + 3); }).join("、") : "") : "没有一条特别像他在等的") : "没排除的筋一条都没有，更谈不上像他在等的"), [], "两头没过、中间也凑得出来的，算没排除。特别像的，还要中间两张" + till + "他自己没打过，搭子能凑 4 种以上" + (reach ? "" : "；两头" + upper(q, seat) + "从他第一次副露以后也没打过（被他吃碰走的不算）") + "。" + (good.some(function (t) { return decl === t + 1 || decl === t + 2; }) ? name(decl) + " 是宣言牌，不算在“打过”里。" : ""), cap(good.length, 11, "条"));
    V.lines.list = alive; V.good.list = good; /* 给网页看：哪几条的两头他其实都和不了 */
    /* 间四间：夹着这条筋的两张，他都打过 */
    function declared(y) { return (said.k === y.z - 1 || said.k === y.z + 4) && y.hit.indexOf(said.k) < 0; }
    c = [up ? k : -1, dn ? k - 3 : -1].filter(function (z) { return z >= 0 && m9(z) > 0 && m9(z) < 5; }).map(function (z) { return { z: z, hit: [z - 1, z + 4].filter(prior) }; }); a = c.filter(function (y) { return y.hit.length > 1; })[0];
    V.span = a ? fact(1, names(a.hit) + " " + till + "他都打过，中间正好夹着 " + (m9(a.z) + 1) + "-" + name(a.z + 3), ats(w.cuts.slice(0, reach ? end - 1 : end).filter(function (y) { return a.hit.indexOf(y.k) >= 0; }))) : fact(0, !c.length ? "没有牌能一头一张夹着它的筋" : c.map(function (y) { return "夹着 " + (m9(y.z) + 1) + "-" + name(y.z + 3) + " 的 " + names([y.z - 1, y.z + 4]) + "，" + till + "他" + (y.hit.length ? "只打过 " + name(y.hit[0]) : "都没打过") + (said && declared(y) ? "（" + name(said.k) + " 是宣言牌）" : ""); }).join("；"), c.reduce(function (all, y) { return all.concat(said && declared(y) ? [said.at] : [], ats(w.cuts.slice(0, reach ? end - 1 : end).filter(function (z) { return y.hit.indexOf(z.k) >= 0; }))); }, []), "", "没有两头都打过");
    if (!reach) {
      a = [up ? k + 3 : -1, dn ? k - 3 : -1].filter(function (z) { return z >= 0; }).map(function (z) { return { t: z, go: letGo(q, w, seat, z, "") }; }).sort(function (y, z) { return z.go.l - y.go.l; });
      V.pass3 = !num(k) || !lines ? fact(4, "") : fact(a[0].go.l, "和它同筋的 " + (a[0].go.l ? name(a[0].t) : names(a.map(function (z) { return z.t; }))) + "，" + a[0].go.say, a[0].go.on);
    }
    return V;
  }

  /* 别家打过、他没和的，作不作数：1 他碰了役牌，或者副露里已经亮全了一个役，和哪张都有役；2 副露全是二到八；3 两样都不是 */
  function standing(q) { var w = walk(q, q.target[0]); return made(w) ? 1 : meldFacts(w, seatOf(q, w, q.target[0])).fan; }

  /* 他手里有没有 */
  function hold(q, seat, k, b, w) {
    var reach = q.sit === "riichi", s = seatOf(q, w, seat), end = reach ? w.decl : w.nd, V = common(q, w, s, b, k, reach, end, seat), un = b.un, n, self, near2;
    function each(list) { return list.map(function (t) { return moment(w, t, end, reach ? "立直前最后三张里（连宣言牌）" : "最近三张里", false); }); }
    function two(d, head) { var on = [move(k, -d), move(k, d)].filter(function (t) { return t >= 0; }), x = each(on), l = x.map(function (y) { return y.s; }).concat(on.length < 2 ? [0] : []), y = told(head + names(on), x, reach ? "到宣言牌为止" : "", null); return num(k) ? fact(Math.min(l[0], l[1]) * 4 + Math.max(l[0], l[1]), y.say, y.on) : fact(20, ""); }
    V.kind = fact(num(k) ? rank(k) : 5 + (s.worth[k] > 0 ? 1 : 0), num(k) ? RANKS[rank(k)] + "这一类（" + name(k) + "）" : honor(k, s) + " " + name(k)); V.left = fact(un[k], un[k] === 4 ? "一枚都没见到" : "还有 " + un[k] + " 枚没见到");
    self = each([k])[0]; V.same = fact(self.s, self.s ? "他" + self.when + "打过 " + name(k) + self.off : (reach ? "到宣言牌为止，" : "") + "他自己没打过 " + name(k), self.on); V.beside = two(1, "挨着它的 "); V.beyond = two(2, "和它隔一张的 ");
    near2 = [1, -1, 2, -2].filter(function (d) { return move(k, d) >= 0; }); n = sum(near2.map(function (d) { return un[move(k, d)]; })); V.around = num(k) ? fact(bins(n, [5, 8, 11, 14]), "它旁边两格以内的牌，" + (n ? "一共" : "全") + (n ? "还剩 " + n + " 枚没见到" : "都见到了"), [], "", bandOf(n, [5, 8, 11, 14], "枚", 0, 4 * near2.length)) : fact(9, "");
    return V;
  }

  function sort(k, s) { return k < 0 ? 6 : !num(k) ? (s.worth[k] > 0 ? 1 : 0) : 2 + Math.min(rank(k), 3); }
  function sortSay(k, s) { return num(k) ? ["一、九", "二、八", "三、七", "四、五、六"][Math.min(rank(k), 3)] + "这一类" : honor(k, s); }
  /* 一家整手牌的线索：差几步听牌、真假染手、手役、打点共用 */
  function player(q, seat, b, w) {
    var s = seatOf(q, w, seat), f = meldFacts(w, s), V = {}, nd = w.nd, hands = w.cuts.filter(function (c) { return c.hand; }), h1 = hands[hands.length - 1], h2 = hands[hands.length - 2], call = ats(w.calls), nums = sets(w, num), honors = sets(w, function (t) { return !num(t); }), one = f.col < 3, col = one ? COLOR[f.col] : "", others = COLOR.filter(function (_, x) { return x !== f.col; }).join("、"), list, n, fh;
    V.calls = fact(Math.min(w.calls.length, 4), "他副露了 " + w.calls.length + " 次", call); V.turn = fact(bins(nd, [9, 10, 11, 12, 13, 14, 15, 17]), "他打过 " + nd + " 张牌" + plus(w.cuts), ats(w.cuts), nd > 9 ? "" : EARLY(nd), bandOf(nd, [9, 10, 11, 12, 13, 14, 15, 17], "张", 8)); V.still = stillOf(w);
    list = w.cuts.slice(w.last); n = list.length; V.since = fact(bins(n, [2, 3, 4, 5, 7]), (n > 1 ? "最后一次吃碰以后，他打了 " + n + " 张（连吃碰当下打的" + (plus(list) ? "，也连被吃碰走的" : "") + "）" : "他刚吃碰过，那以后只打了 1 张"), call.slice(-1).concat(ats(list)), "", bandOf(n, [2, 3, 4, 5, 7], "张", 1));
    list = list.filter(function (c) { return c.hand && !c.forced; }); n = list.length; V.hcut = fact(Math.min(n, 4), "最后一次吃碰以后，他" + (n ? "又手切过 " + n + " 次" : "再没手切过") + "（吃碰当下打的不算）", call.slice(-1).concat(ats(list)), nd - w.last > 1 ? "" : "他刚吃碰过，除了当下打的那一张，还没有再打过牌。", cap(n, 4, "次"));
    V.begin = fact(bins(w.first, [3, 5, 7, 10]), w.first ? "他打了 " + w.first + " 张" + plus(w.cuts.slice(0, w.first)) + "以后第一次副露" : "他一张牌都没打就副露了", ats(w.cuts.slice(0, w.first)).concat(call.slice(0, 1)), "", bandOf(w.first, [3, 5, 7, 10], "张"));
    function kindSay(words, c) { return c ? "他" + words + "是 " + name(c.k) + "（" + [sortSay(c.k, s) + (num(c.k) ? "，不分哪一门" : ""), gone1(c)].filter(Boolean).join("，") + "）" : h1 ? "他只手切过一张（" + [name(h1.k), gone1(h1)].filter(Boolean).join("，") + "）" : "他没有手切过"; }
    V.kind1 = fact(sort(h1 ? h1.k : -1, s), kindSay("最后一张手切", h1), h1 ? [h1.at] : [], h1 && h1.forced ? OWN : ""); V.kind2 = fact(sort(h2 ? h2.k : -1, s), kindSay("倒数第二张手切", h2), h2 ? [h2.at] : h1 ? [h1.at] : [], h2 && h2.forced ? OWN : "", h2 ? "" : ONCE);
    list = w.cuts.filter(function (c) { return num(c.k) && rank(c.k) >= 2; }); V.mid = fact(Math.min(list.length, 8), "三到七的数牌，他" + count(list), ats(list), "", cap(list.length, 8, "张"));
    list = w.cuts.filter(function (c) { return !num(c.k); }); V.hons = fact(Math.min(list.length, 6), "字牌他" + count(list), ats(list), "", cap(list.length, 6, "张"));
    V.fan = fanOf(w, s, f, call); V.pons = callsOf(w, call); V.deal = fact(s.wind === 0 ? 1 : 0, s.wind === 0 ? "他是亲家" : "他是子家");
    n = w.md[b.dora] + w.redm; V.shown = fact(Math.min(n, 3), n ? "副露里露出来的宝牌、赤牌，一共 " + n + " 翻" : "副露里没有宝牌、赤牌", n ? ats(w.calls.filter(function (c) { return c.red || (c.chi ? b.dora >= c.low && b.dora <= c.low + 2 : c.k === b.dora); })) : call, "", cap(n, 3, "翻"));
    /* 染手的几条：数牌副露恰好一门的才说得上“别的门”，说的时候写出是哪两门 */
    function inside(c) { return num(c.k) && suit(c.k) === f.col; }
    function off(c) { return num(c.k) && suit(c.k) !== f.col; }
    function lastOf(test) { var at = -1; w.cuts.forEach(function (c, i) { if (test(c)) at = i; }); return at; }
    function not(l) { return fact(l, f.ms > 1 ? "他副露的数牌不止一门" : "他还没有副露数牌", f.ms > 1 ? nums : call, "", NOTONE); }
    function since(i, head, never) { var n = nd - 1 - i; return i < 0 ? fact(7, never) : fact(Math.min(n, 6), head + "是 " + name(w.cuts[i].k) + (w.cuts[i].taken ? "（被吃碰走了）" : "") + (n ? "，那以后他一共又打了 " + n + " 张牌" + plus(w.cuts.slice(i + 1)) : "，就是上一张"), [w.cuts[i].at], "", cap(n, 6, "张")); }
    list = w.cuts.filter(inside); V.incut = one ? fact(Math.min(list.length, 4), "他副露的数牌只有" + col + "，" + col + "他" + count(list), nums.concat(ats(list)), "", cap(list.length, 4, "张")) : f.ms > 1 ? fact(8, COLOR.filter(function (_, x) { return sum(w.md.slice(9 * x, 9 * x + 9)) > 0; }).join("、") + "都有副露", nums) : fact(9, "他只碰了字牌", call);
    V.offlast = one ? since(lastOf(function (c) { return off(c) && c.hand; }), others + "里，他最后一次手切的", others + "，他从来没有手切过") : not(8);
    fh = w.cuts.findIndex(function (c) { return !num(c.k); }); list = w.cuts.slice(0, fh < 0 ? nd : fh).filter(function (c) { return off(c) && rank(c.k) >= 2; });
    V.offmid = !one ? not(8) : fact(Math.min(list.length, 4), fh === 0 ? "他第一张打的就是字牌" + (w.cuts[0].taken ? "（被吃碰走了）" : "") : "他打第一张字牌以前，" + others + "的三到七" + (list.length ? "已经打了 " + list.length + " 张" + plus(list) : "一张都没打"), fh === 0 ? [w.cuts[0].at] : ats(list), fh < 0 ? "他到现在还没打过字牌。" : "", list.length ? cap(list.length, 4, "张") : "第一张字牌以前没打过" + others + "三到七的都算");
    V.inlast = one ? since(lastOf(inside), col + "他最后一次打的", col + "他从来没有打过") : not(8);
    n = nums.length; V.nsuit = fact(one ? Math.min(n, 3) : 0, one ? col + "副露了 " + n + " 组" : "", nums, "", cap(n, 3, "组")); n = honors.length; V.honp = fact(Math.min(n, 2), n ? "字牌碰了 " + n + " 组" : "没有碰过字牌", n ? honors : call, "", cap(n, 2, "组"));
    V.honlast = since(lastOf(function (c) { return !num(c.k) && c.hand; }), "字牌里，他最后一次手切的", "他从来没有手切过字牌");
    V.seat = s; V.meld = f; V.call = call; V.nums = nums; V.honors = honors; V.others = others; return V;
  }

  /* 一个役 */
  function yaku(q, seat, code, b, w) {
    var V = player(q, seat, b, w), y = YAKU.indexOf(code), s = V.seat, f = V.meld, nc = Math.min(w.calls.length, 4), chis = sum(w.chi), pons = sum(w.pon), hp = V.honors.length, one = f.ms === 1, group = one ? V.nums.length : 0, l, t, x, i;
    if (V.fan.l === 3) V.fan.say = "副露里有幺九或字牌，断幺做不成"; /* 没碰役牌，打底的一条已经说了 */
    function most(list) { return Math.max.apply(null, list); }
    function in3(box, i) { return [0, 1, 2].filter(function (x) { return box[9 * x + i] > 0; }).length; }
    var tri = most([0, 1, 2, 3, 4, 5, 6].map(function (i) { return in3(w.chi, i); })), run = most([0, 1, 2].map(function (x) { return [0, 3, 6].filter(function (i) { return w.chi[9 * x + i] > 0; }).length; })), same3 = most([0, 1, 2, 3, 4, 5, 6, 7, 8].map(function (i) { return in3(w.pon, i); }));
    var lowt = sum([0, 6, 9, 15, 18, 24].map(function (i) { return w.chi[i]; })), pe = sum([0, 8, 9, 17, 18, 26].map(function (i) { return w.pon[i]; })), ends = lowt + pe + hp === w.calls.length, edge = f.fan === 3 || w.md.some(function (n, k) { return n > 0 && (!num(k) || rank(k) === 0); }), small = w.calls.filter(function (c) { return c.chi ? m9(c.low) > 0 && m9(c.low) < 6 : num(c.k) && rank(c.k) > 0; });
    /* 要凑三组的役：亮出来几组，别的副露占掉几组。别的占掉两组以上，就只剩不到要的那几组 */
    function part(n, words, none) { return !n ? fact(nc <= 1 ? 1 : 0, nc <= 1 ? "只副露了 1 组，还看不出来" : none + "，做不成了", V.call) : fact(n * 4 + Math.min(nc - n, 2), words + (nc - n > 1 ? "只亮出 " + n + " 组，别的副露已经有 " + (nc - n) + " 组，做不成了" : "已经亮出 " + n + " 组" + (nc - n ? "，别的副露还有 1 组" : "")), V.call, "", nc - n > 1 ? "别的副露 2 组以上" : ""); }
    if (code === "tanyao") V.fit = edge ? fact(0, "副露里有幺九或字牌，断幺做不成了", sets(w, function (t) { return !num(t) || rank(t) === 0; })) : fact(nc, "副露的 " + nc + " 组全是二到八", V.call);
    else if (code === "honitsu") V.fit = f.ms > 1 ? fact(0, "他副露的数牌不止一门，做不成了", V.nums) : f.ms === 0 ? fact(10 + hp, "只碰了 " + hp + " 组字牌，还看不出做哪一门", V.call) : fact(group + 3 * Math.min(hp, 2), COLOR[f.col] + "副露了 " + group + " 组" + (hp ? "，字牌碰了 " + hp + " 组" : "，没有别的副露"), V.call);
    else if (code === "chinitsu") V.fit = f.ms > 1 ? fact(0, "他副露的数牌不止一门，做不成了", V.nums) : hp ? fact(0, "已经碰了字牌，做不成了", V.honors) : fact(group, COLOR[f.col] + "副露了 " + group + " 组，没有别的副露", V.call);
    else if (code === "toitoi") V.fit = chis ? fact(0, "吃过牌，对对和做不成了", ats(w.calls.filter(function (c) { return c.chi; }))) : fact(pons, "碰了 " + pons + " 组，没有吃过", V.call);
    else if (code === "sanshoku") V.fit = part(tri, "三门花色同数字的顺子，", "已经碰了 " + nc + " 组，没有吃过"); else if (code === "ittsu") V.fit = part(run, "同一门的 123、456、789，", "副露的 " + nc + " 组里没有 123、456、789"); else if (code === "doukou") V.fit = part(same3, "三门花色同数字的刻子，", "副露的 " + nc + " 组里没有数牌的刻子");
    else if (code === "chanta") V.fit = ends ? fact(nc + (hp ? 4 : 0), "副露的 " + nc + " 组都带幺九" + (hp ? "，其中有字牌" : ""), V.call) : fact(0, "副露里有不带幺九的，做不成了", ats(small));
    else if (code === "junchan") V.fit = ends && !hp ? fact(nc, "副露的 " + nc + " 组都带一或九", V.call) : hp ? fact(0, "碰过字牌，做不成了", V.honors) : fact(0, "副露里有不带一、九的，做不成了", ats(small)); else if (code === "sanankou") V.fit = nc <= 1 ? fact(1, "只副露了 1 组", V.call) : fact(0, "副露了 " + nc + " 组，做不成了", V.call, "", "2 组以上");
    else if (code === "honroutou") V.fit = !chis && pe + hp === w.calls.length ? fact(nc, "碰的 " + nc + " 组全是幺九、字牌", V.call) : chis ? fact(0, "吃过牌，做不成了", ats(w.calls.filter(function (c) { return c.chi; }))) : fact(0, "碰过二到八，做不成了", ats(small));
    else if (code === "shousangen") { l = [31, 32, 33].filter(function (z) { return w.pon[z] > 0; }).length; V.fit = fact(l, l ? "三元牌已经碰了 " + l + " 组" : "三元牌一组都没碰", l ? sets(w, function (t) { return t > 30; }) : V.call); } else if (code === "none") V.fit = fact(f.fan, V.fan.say, V.fan.on);
    if (y >= 12 && y <= 16) {
      t = [31, 32, 33, 27 + q.wind, 27 + s.wind][y - 12]; x = letGo(q, w, seat, t, " " + name(t), true); i = moment(w, t, w.nd, "", true);
      V.fit = w.md[t] > 0 ? fact(0, name(t) + " 已经碰出来了", sets(w, function (x) { return x === t; })) : fact(1, "副露里还没有 " + name(t), V.call); V.left = fact(b.un[t], name(t) + (b.un[t] === 4 ? " 一枚都没见到" : b.un[t] ? " 还有 " + b.un[t] + " 枚没见到" : " 四枚都见到了")); V.pass = fact(x.l, x.say, x.on); V.same = fact(i.s, name(t) + " 他自己" + (i.s ? i.when + "打过" + i.off : "没打过"), i.on);
    } else { V.left = fact(9, ""); V.pass = fact(9, ""); V.same = fact(9, ""); }
    V.yaku = fact(y, ""); return V;
  }

  /* 打点：打的是 t */
  function price(q, seat, t, b, w) {
    var V = player(q, seat, b, w), s = V.seat, f = V.meld, k = b.dora, yk = sum(w.pon.map(function (n, i) { return n > 0 ? s.worth[i] : 0; })), shown = w.md[k] + w.redm + (t === k ? 1 : 0), least = shown + Math.max(yk, 1), chis = sum(w.chi), eaten = chis ? ats(w.calls.filter(function (c) { return c.chi; })) : V.call, threw = w.cuts.filter(function (c) { return c.k === k; }), reds = w.cuts.filter(function (c) { return c.code[0] === "0"; }), l;
    V.base = fact((s.wind === 0 ? 8 : 0) + Math.min(least, 6), (s.wind === 0 ? "亲家" : "子家") + "，照看得见的先算 " + least + " 翻", V.call, "这一题：" + (yk ? "碰出来的役牌 " + yk + " 翻" : "还看不出役，先算 1 翻") + (shown ? "，副露和打出去的这张里宝牌、赤牌 " + shown + " 翻" : "，副露和打出去的这张里没有宝牌、赤牌") + "。", (least > 5 ? "6 翻以上；" : "") + "只看翻数，不分是役牌还是宝牌来的，看不出役的算 1 翻");
    if (V.fan.l === 2 && (!num(t) || rank(t) === 0)) V.fan.say = "副露全是二到八；打出去的 " + name(t) + " 不是，和这张就没有断幺";
    V.yk = fact(Math.min(yk, 3), yk ? "碰出来的役牌有 " + yk + " 翻" : "没有碰出役牌", yk ? sets(w, function (t) { return s.worth[t] > 0; }) : V.call, "", cap(yk, 3, "翻")); V.dleft = fact(b.un[k], "宝牌 " + name(k) + (b.un[k] ? " 还有 " + b.un[k] + " 枚没见到" : " 四枚都见到了")); V.rleft = fact(b.unred, b.unred ? "赤牌还有 " + b.unred + " 枚没见到" : "三枚赤牌都见到了");
    l = (threw.length ? 1 : 0) + (reds.length ? 2 : 0); V.threw = fact(l, ["宝牌、赤牌他都没打过", "他自己打过宝牌", "他自己打过赤牌", "他自己打过宝牌，也打过赤牌"][l], ats(threw.concat(reds))); V.tile = fact(t === k ? 6 : sort(t, s), "打出去的" + (t === k ? "就是宝牌" : " " + name(t) + " 是" + sortSay(t, s)));
    l = !num(t) ? 2 : f.col === 3 ? 3 : suit(t) === f.col ? 1 : 0; V.tsuit = fact(l, l === 2 ? "打出去的是字牌" : l === 3 ? (f.ms ? "他副露的数牌不止一门" : "他还没有副露数牌") : "他副露的数牌只有" + COLOR[f.col] + "，打出去的" + (l ? "也是" : "不是") + COLOR[f.col], l === 2 ? [] : f.ms ? V.nums : V.call, "", l === 3 ? NOTONE : "");
    var tri = Math.max.apply(null, [0, 1, 2, 3, 4, 5, 6].map(function (i) { return [0, 1, 2].filter(function (x) { return w.chi[9 * x + i] > 0; }).length; })), run = Math.max.apply(null, [0, 1, 2].map(function (x) { return [0, 3, 6].filter(function (i) { return w.chi[9 * x + i] > 0; }).length; }));
    /* 说的是哪几组顺子，就亮哪几组 */
    function runs(test) { return ats(w.calls.filter(function (c) { return c.chi && test(m9(c.low)); })); }
    var twin = [0, 1, 2, 3, 4, 5, 6].filter(function (i) { return [0, 1, 2].filter(function (x) { return w.chi[9 * x + i] > 0; }).length === tri; });
    V.tri = fact(tri, tri > 1 ? "同数字的顺子，他吃了 " + tri + " 门花色的" : chis > 1 ? "他吃了 " + chis + " 组，没有哪两门是同数字的" : chis ? "他吃的只有 1 组" : "他没有吃过牌", tri > 1 ? runs(function (i) { return twin.indexOf(i) >= 0; }) : eaten); V.run = fact(run, run > 1 ? "同一门的 123、456、789，他吃了 " + run + " 组" : run ? "同一门的 123、456、789，他最多只吃了 1 组" : "123、456、789 他一组都没吃", runs(function (i) { return !run || i % 3 === 0; })); return V;
  }

  /* 山存量：三家各看一遍。写有几家，点亮的就是那几家打的、副露的 */
  function wall(q, k, b, all) {
    var V = {}, un = b.un, one = [move(k, 1), move(k, -1)].filter(function (t) { return t >= 0; }), two = [move(k, 2), move(k, -2)].filter(function (t) { return t >= 0; }), n;
    /* 三家各回自己做到了的是哪几件事 */
    function homes(each, words, none, top) { var on = all.map(each), n = on.filter(function (x) { return x.length; }).length; return fact(Math.min(n, top || 3), n ? "三家里有 " + n + " 家" + words : none, [].concat.apply([], on), "", top ? cap(n, top, "家") : ""); }
    function threw(tiles, turns) { return function (w) { return ats(w.cuts.slice(0, turns).filter(function (c) { return tiles.indexOf(c.k) >= 0; })); }; }
    V.base = fact(rank(k) * 5 + un[k], name(k) + "，还有 " + un[k] + " 枚没见到", [], "", num(k) ? RANKS[rank(k)] : "字牌"); V.by = homes(threw([k]), "打过它", "三家都没打过它"); V.early = homes(threw([k], 6), "前六张里就打了它", "三家前六张里都没打过它");
    V.side = homes(threw(one), "打过挨着它的牌", "挨着它的牌，三家都没打过"); V.two = homes(threw(two), "打过和它隔一张的牌", "和它隔一张的牌，三家都没打过"); V.use = homes(function (w) { return sets(w, function (t) { return t === k || one.indexOf(t) >= 0; }); }, "的副露用着它或者挨着它的牌", "三家的副露都没用到它，也没用到挨着它的牌");
    V.col = homes(function (w) { return num(k) && meldFacts(w, seatOf(q, w, w.seat)).col === suit(k) ? sets(w, num) : []; }, "，数牌只副露了这一门", "没有哪一家的数牌只副露这一门");
    n = sum(one.concat(two).map(function (t) { return un[t]; })); V.around = num(k) ? fact(bins(n, [3, 5, 7, 9, 11, 13]), "它旁边两格以内的牌，" + (n ? "一共" : "全") + (n ? "还剩 " + n + " 枚没见到" : "都见到了"), [], "", bandOf(n, [3, 5, 7, 9, 11, 13], "枚", 0, 4 * one.concat(two).length)) : fact(9, "");
    V.dora = fact(near(b.dora, k), nearSay(b.dora, k)); V.turn = fact(bins(b.wall, [12, 20, 28, 36, 44]), "牌山还剩 " + b.wall + " 张（王牌不算）", [], "", bandOf(b.wall, [12, 20, 28, 36, 44], "张")); V.reach = homes(function (w) { return w.decl ? [w.cuts[w.decl - 1].at] : []; }, "立直", "三家都没有立直", 2);
    n = sum(all.map(function (w) { return w.calls.length; })); V.calls = fact(Math.min(n, 6), n ? "三家一共副露了 " + n + " 次" : "三家都没有副露", [].concat.apply([], all.map(function (w) { return ats(w.calls); })), "", cap(n, 6, "次")); V.mine = fact(Math.min(b.own[k], 3), b.own[k] ? "您暗手里有 " + b.own[k] + " 张" : "您暗手里没有它", [], "", cap(b.own[k], 3, "张")); return V;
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
    if (q.mode === "value" || q.mode === "valuefill") { if (Number(option) < 100) return ""; /* 早先的打点题分四档，选项是第几档，不是点数 */ x = least(q); return Number(option) < x.points ? "照副露和打出去的这张，和了至少 " + x.han + " 翻 " + x.fu + " 符，" + (x.dealer ? "亲家" : "子家") + "最少付 " + x.points + " 点" : ""; }
    if (q.mode === "ready") return option === "3" && walk(q, q.target[0]).calls.length === 3 ? "副露三组，手里只剩四张，最多差两步" : "";
    if (q.mode !== "yaku" || option === "none") return "";
    n = YAKU.indexOf(option); if (n < 0) return ""; /* 问大类的旧题不在这里面 */
    b = board(q); w = walk(q, q.target[0]); s = seatOf(q, w, q.target[0]);
    if (n >= 12 && n <= 16) { t = [31, 32, 33, 27 + q.wind, 27 + s.wind][n - 12]; return three(t) ? "" : (n === 15 ? "场风是 " + name(t) + "，" : n === 16 ? "他的自风是 " + name(t) + "，" : "") + name(t) + (b.un[t] ? " 只剩 " + b.un[t] + " 枚没见到" : " 四枚都见到了") + "，凑不成三张"; }
    if (option === "shousangen") return w.calls.length < 3 && z.some(function (t, i) { return (b.un[t] > 1 || (b.un[t] === 1 && b.own[t] > 0)) && three(z[(i + 1) % 3]) && three(z[(i + 2) % 3]); }) ? "" : w.calls.length < 3 ? "三元牌剩的枚数不够，做不成了" : "副露了 3 组以上，做不成了";
    fit = facts(q, option).fit;
    if (["sanshoku", "ittsu", "doukou"].indexOf(option) >= 0) { more = w.calls.length - Math.floor(fit.l / 4); return more > 1 ? (fit.l > 3 ? "三组里只亮出 " + Math.floor(fit.l / 4) + " 组，别的副露已经有 " + more + " 组，做不成了" : fit.say) : ""; }
    return fit.l === 0 ? fit.say : "";
  }
  /* 亲家、子家各有各的点数：这个数他付不付得出来 */
  /* 照牌理他和不了这张，是因为哪一条：last 只剩最后一枚，他拿去单骑，就没有第二枚能打给他；shape 听它的搭子凑不出来；furiten 能听它的搭子听了都是振听；yaku 听得到，和了没有役。
     他手里的只能是没露面的；打给他的那一枚，没露面的、您手里的都算 */
  function whyDead(q, tile) {
    var b = board(q), un = b.un, seat = q.target[0], w = walk(q, seat), t = k34(tile), all = un[t] + b.own[t], solo = w.calls.length === 4, off = {}, free = un[t] > 0 && all > 1, bad = false, i, a, other;
    function mark(passed) { if (passed) bad = true; else free = true; }
    w.cuts.forEach(function (c) { off[c.k] = true; }); Object.keys(w.since).forEach(function (k) { off[k] = true; });
    if (!solo && un[t] > 1 && all > 2) un.forEach(function (n, k) { if (n > 1 && k !== t) mark(off[k]); });
    if (!solo && num(t)) for (i = -2; i <= 0; i += 1) {
      a = move(t, i); if (a < 0 || move(a, 2) < 0) continue;
      other = i === -2 ? move(t, -3) : i === 0 ? move(t, 3) : -1; if ([a, a + 1, a + 2].every(function (k) { return k === t || un[k] > 0; })) mark(other >= 0 && off[other]);
    }
    return free ? "yaku" : bad ? "furiten" : un[t] === 1 && !b.own[t] ? "last" : "shape";
  }
  /* 上面那一条说成一句话，每一种听法都交代：搭子（两面、嵌张、边张）为什么不成，单骑、双碰为什么不成。说到的牌写出来 */
  function deadSay(q, tile) {
    var kind = whyDead(q, tile), b = board(q), un = b.un, w = walk(q, q.target[0]), t = k34(tile), gone = {}, bad = {}, i, a, pair, lack, back;
    if (kind === "yaku") return w.calls.length > 3 ? "和了没有役" : "配得出来的听法，不是振听就是没有役"; /* 有役的听法也可能有：456 三色听 4、7，可是他打过 7；单骑有三色，可是没有第二枚能打给他 */
    if (w.calls.length < 4 && num(t)) for (i = -2; i <= 0; i += 1) {
      a = move(t, i); if (a < 0 || move(a, 2) < 0) continue;
      pair = [a, a + 1, a + 2].filter(function (k) { return k !== t; }); lack = pair.filter(function (k) { return !un[k]; });
      if (lack.length) lack.forEach(function (k) { gone[k] = true; }); else bad[i === -2 ? move(t, -3) : move(t, 3)] = true;
    }
    lack = Object.keys(gone).map(Number).sort(function (x, y) { return x - y; }); back = Object.keys(bad).map(Number).sort(function (x, y) { return x - y; });
    pair = back.length ? "另一头的 " + names(back) + " 过了，两面听它是振听" + (lack.length ? "，别的搭子要的 " + names(lack) + " 四枚都见到了" : "") : lack.length ? names(lack) + " 四枚都见到了，搭子凑不出来" : "";
    return pair ? pair + (un[t] ? "，单骑又只剩这 1 枚，没有第二枚能打给他" : "，它自己也四枚都见到了") : un[t] ? "只剩 1 枚没见到，他拿去单骑，就没有第二枚能打给他" : "四枚都见到了，他手里不可能有它";
  }
  function legal(q, value) { if (Number(value) === (q.target[0] === q.oya ? 96000 : 64000)) return true; /* 两倍役满 */ for (var han = 1; han < 14; han += 1) for (var fu = 30; fu < 120; fu += 10) if (pay(han, fu, q.target[0] === q.oya) === Number(value)) return true; return false; }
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
  return { cannot: cannot, standing: standing, whyDead: whyDead, deadSay: deadSay, cellsOf: cellsOf, board: board, least: least, legal: legal, shares: shares, mixOf: mixOf, NATURE: NATURE, oneRow: oneRow, cellOf: cellOf, facts: facts, ORDER: ORDER, poolOf: poolOf, k34: k34, name: name };
});
