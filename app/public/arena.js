(function () {
  "use strict";
  var T = window.PracticeTiles, C = window.ArenaCore, Y = window.ArenaWhy;
  var api = window.ArenaApi || serverApi();
  /* 站长在后台翻开看别人的一轮（/admin/round，数据由 admin/look.js 去拿）：牌桌、答案、解释都用这一页的，只看不动。页面上说“您”的地方换成“选手”。
     还没答的那一题没有答案：是服务器不给，不是藏着 */
  var LOOK = window.ArenaLook || null;
  function said(text) { return LOOK && typeof text === "string" ? text.replace(/您/g, "选手") : text; }
  var WIND = ["东", "南", "西", "北"], REL = ["自己", "下家", "对家", "上家"], SIDE = ["下面", "右边", "对面", "左边"];
  var FAR = { 1: "一向听", 2: "两向听", 3: "三向听", 4: "四向听", 5: "五向听", 6: "六向听" };
  var SITS = { riichi: "立直", open: "副露" };
  /* 玩法是读什么，题型是怎么答，两样分开选（arena-core.js 的 THEMES、FORMS）。FORMS：题型的全名；THEMES：玩法叫什么、读的是什么，每种题型在这个玩法里怎么答；
     SHORT：写在名字后面的短说法。大厅、题面、规则里都不提桌上看得见的东西 */
  var FORMS = { pick: ["四选一", "选择题"], one: ["单项填空", "填空题"], some: ["一点读", "填空题"], judge: ["判断题", "判断题"] };
  var THEMES = {
    mix: { name: "综合", text: "六种玩法混着出。", forms: { pick: "四个选项里选一个", one: "不给四个选项，自己填", some: "可以选几张，由您定", judge: "二选一" } },
    waits: { name: "读铳牌", text: "哪张牌会放铳给他。", forms: { pick: "四张里挑出铳牌", one: "34 种牌里选一张", some: "可以选几张，由您定" } },
    tenpai: { name: "读听牌", text: "他听牌了没有，还差几步。", forms: { pick: "离听牌还差几步", judge: "两家里谁听牌了" } },
    yakus: { name: "读手役", text: "他靠什么役和牌。", forms: { one: "所有的役里选一个", judge: "染手是真是假" } },
    hands: { name: "读手牌", text: "他暗手里有什么牌。", forms: { pick: "四种里有一种在他手里", one: "34 种牌里选一种" } },
    left: { name: "读山存量", text: "哪种牌在牌山里剩得最多。", forms: { pick: "四种牌里选一种" } },
    price: { name: "读打点", text: "放铳给他，要付多少。", forms: { pick: "四个金额里选一个", one: "点数自己填" } },
  };
  /* 还没有题的两种，先占住位置：点开看得到是什么，开不了擂，综合里也没有 */
  var SOON = {
    calls: { name: "读鸣牌", text: "您打这张，有没有人要吃、要碰。", about: [
      ["读什么", "您想打的这张牌，别家需不需要：手里有没有一对等着碰，下家有没有搭子等着吃；鸣了以后，是离听牌近了一步，还是牌变大了。"],
      ["用在哪", "该不该扣牌。喂出去一张，他可能马上听牌，也可能把役定了下来。"],
      ["打算怎么问", "四张牌里，哪一张打出去会被吃、碰走。"]] },
    stance: { name: "读攻防", text: "有人立直以后，他是进攻、兜牌，还是弃和。", about: [
      ["读什么", "场上有人立直，没立直的那一家怎么应对：照样往前打，兜着打，还是已经弃和。"],
      ["用在哪", "知道还有谁在进攻，才知道要防几家，也估得出这一局会不会流局。"],
      ["打算怎么问", "别家立直以后，两家没立直的里面，哪一家听着牌。他心里怎么打算看不到，听没听牌，手牌摊开就知道。"]] },
  }, peek = ""; /* 正在看哪一种的介绍 */
  var SHORT = { four: "四选一", single: "单项填空", multi: "一点读", who: "谁听牌", ready: "差几步", steps: "差几步", yaku: "单项填空", flush: "真假染手", held: "四选一", heldfill: "单项填空", wall: "四选一", value: "四选一", valuefill: "单项填空" };
  /* 选项是字的那几种玩法：大字、小字。BEFORE 是不再出的旧出法，以前打过的轮次还要认得 */
  var SAYS = {
    yaku: { tanyao: "断幺", haku: "役牌 白", hatsu: "役牌 发", chun: "役牌 中", round: "场风", none: "其他", honitsu: "混一色", chinitsu: "清一色", toitoi: "对对和", sanshoku: "三色同顺", ittsu: "一气通贯", chanta: "混全带幺九", junchan: "纯全带幺九", sanankou: "三暗刻", doukou: "三色同刻", honroutou: "混老头", shousangen: "小三元" },
    flush: { yes: ["真的", "在做染手"], no: ["假的", "只是看着像"] },
    ready: { yes: ["听牌了", ""], no: ["还没听", ""], 0: ["听牌", ""], 1: ["一向听", ""], 2: ["两向听", ""], 3: ["三向听以上", ""] },
  };
  var BEFORE = { yaku: { tanyao: ["断幺", ""], yakuhai: ["役牌", "在他暗手里"], honitsu: ["染手", "混一色、清一色"], other: ["别的", "对对、带幺、三色、一通……"] }, steps: { 0: ["听牌", ""], 1: ["一向听", ""], 2: ["两向听以上", ""] }, value: { 1: ["最低一档", ""], 2: ["第二档", ""], 3: ["第三档", ""], 4: ["满贯以上", ""] } };
  /* 手役分几排摆，每一格都点得了，没有的不画。先付后付不分：没有统一的说法，三色片有役也算后付。最后一格是“其他”：十七种役一种都没有的，形式听牌也在里面，不叫“没有役” */
  var ROWS = [["tanyao", "honitsu", "chinitsu", "toitoi"], ["sanshoku", "ittsu", "chanta", "junchan"], ["haku", "hatsu", "chun", "round", "seat"], ["sanankou", "doukou", "honroutou", "shousangen", "none"]];
  function textOf(q, value) {
    if (BEFORE[q.mode] && BEFORE[q.mode][value] && q.options.length <= 4) return BEFORE[q.mode][value];
    if (q.mode === "value" || q.mode === "valuefill") return [value + " 点", ""];
    if (q.mode !== "yaku") return SAYS[q.mode][value];
    return [value === "seat" ? ((q.target[0] - q.oya + 4) % 4 === q.wind ? "连风" : "自风") : SAYS.yaku[value], ""];
  }
  function rightIn(a, value) { return [].concat(a.right).indexOf(value) >= 0; }
  /* 选项是牌的题 */
  function isTiles(mode) { return ["four", "held", "wall"].indexOf(mode) >= 0 || isGrid(mode); }
  /* 一轮、或者大厅里勾着的，是哪几种题。只有一种的 modes 是空的 */
  function modesOf(what) { return C.listOf(what.modes && what.modes.length ? what.modes : what.mode); }
  /* 还没有评分的玩法先不计积分（现在一种都没有，arena-core.js 的 NEW）。混在一起的，只要有一种算积分就不算在这里 */
  function isPlain(what) { return modesOf(what).every(function (mode) { return !C.scored(mode); }); }
  /* 差几步听牌：四选一的新题，和原来只问听没听的旧题 */
  function isSteps(q) { return q.mode === "ready" && q.options.length === 4; }
  /* 一种题的名字：读铳牌 · 四选一 */
  function kindName(mode) { return THEMES[C.cellOf(mode).theme].name + " · " + SHORT[mode]; }
  /* 一轮的名字：这个玩法的题型全勾着，只写玩法；没有全勾，后面写是哪几种 */
  function roundName(what) {
    var modes = modesOf(what), theme = C.themeOf(modes), forms = C.FORMS.filter(function (form) { return modes.some(function (mode) { return C.cellOf(mode).form === form; }); });
    if (C.modesIn(theme, C.FORMS).filter(stocked).every(function (mode) { return modes.indexOf(mode) >= 0; }) && modes.some(stocked)) return THEMES[theme].name;
    return THEMES[theme].name + " · " + (theme === "mix" ? forms.map(function (form) { return FORMS[form][0]; }) : modes.map(function (mode) { return SHORT[mode]; })).join("、");
  }
  /* 这种题有没有：题库里没有的，就不摆出来 */
  function stocked(mode) { return Object.keys(status.unused).some(function (key) { return key.split("|")[0] === mode; }); }
  function themes() { return Object.keys(THEMES).filter(function (key) { return C.modesIn(key, C.FORMS).some(stocked); }); }
  var WHY = { fresh: "答一题就上榜", review: "的成绩暂时没有列进排行榜", other: "在榜上用的是答题更多的那个名字" }; /* 前面都接“您” */
  var START = C.LADDER.START;
  var RESULTS = { win: "赢了", draw: "打平", loss: "输了", resigned: "认输", late: "超时判负" };
  function resultOf(x) { return x.late ? "late" : x.result; }
  /* 大厅里选的。默认什么都勾着，题库用得最省；off 只记他自己动手取消的，一个玩法一份，换玩法不会互相带走，也不会替他取消。
     不记“勾着什么”：那样点过只有副露的玩法，立直就悄悄没了 */
  var SETUP = "arena-setup-5", setup = Object.assign({ size: 20, passes: true }, load(SETUP, {}), { theme: "mix", off: {}, shut: [] }); /* 每次打开都从综合、全勾开始，题用得最开，不扎堆在一种题上。取消了哪一样只管这一次打开；设备上只记每轮几题、可不可以 pass */
  /* 被吃碰走的牌默认不摆在牌河里：它在别人的副露里，手切摸切也看得出来，牌河里只留一条虚线。想看的人自己打开，记在这台设备上。
     默认要是再换，就换一个名字存，大家都从新的默认开始 */
  var CALLED = "arena-show-called-2";
  /* 看的是哪张榜：all 是总榜，别的是单项榜。看过哪张记在这台设备上 */
  var BOARD = "arena-board", boardOf = load(BOARD, "all"), modeBoards = {}, modeLost = {}, modeAsks = {};
  var opened = null, longer = false, showCalled = load(CALLED, false), status = null, round = null, at = 0, chosen = null, cursor = 0, busy = false, note = "";

  function $(id) { return document.getElementById(id); }
  /* 出了没料到的错，按钮不能装作没事：写出来，告诉他刷新就能接着打 */
  function oops(error) { $("oops").hidden = false; $("oopsText").textContent = "页面出了点问题，刷新一下就能接着打，进度都在。请把这一行发给管理员：" + ((error && (error.message || (error.reason && error.reason.message))) || "不知道是什么错"); }
  window.addEventListener("error", oops); window.addEventListener("unhandledrejection", oops);
  var elsewhere = false; /* 同一个浏览器的另一个网页里正打着一轮 */
  function load(key, fallback) { try { var raw = localStorage.getItem(key); return raw === null ? fallback : JSON.parse(raw); } catch (e) { return fallback; } }
  function keep(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 存不了就只管这一次 */ } }
  function h(tag, attrs) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var value = attrs[key];
      if (value === null || value === undefined || value === false) return;
      if (key === "on") Object.keys(value).forEach(function (name) { el.addEventListener(name, value[name]); });
      else el.setAttribute(key, value === true ? "" : said(value));
    });
    Array.prototype.slice.call(arguments, 2).forEach(function add(child) {
      if (Array.isArray(child)) child.forEach(add);
      else if (child !== null && child !== undefined && child !== false) el.append(said(child));
    });
    return el;
  }
  function fill(id, children) { var el = $(id); el.replaceChildren.apply(el, children.filter(Boolean)); return el; }
  function cn(code) {
    if (code[1] === "z") return "东南西北白发中"[Number(code[0]) - 1];
    return (code[0] === "0" ? "红5" : code[0]) + { m: "万", p: "筒", s: "索" }[code[1]];
  }
  function sortHand(hand) {
    var key = function (code) { return "mpsz".indexOf(code[1]) * 10 + (code[0] === "0" ? 4.5 : Number(code[0])); };
    return hand.sort(function (a, b) { return key(a) - key(b); });
  }
  /* 要猜的那家用黄牌背，别家用灰蓝的 back2。牌图在浏览器里缓存一年，改了 back2.svg 的颜色就把后面的色号一起改，不然看到的还是旧的 */
  function art(code) { return T.src(code) || T.src("back").replace(/back\.svg.*$/, "back2.svg?v=506b78"); }
  function tile(code, cls, title, call) {
    return h("span", { class: "tile" + (cls ? " " + cls : ""), title: title, "data-call": call }, h("img", { src: art(code), alt: code.indexOf("back") === 0 ? "暗牌" : cn(code), draggable: "false" }));
  }
  /* 返回上一级：从哪儿来的回哪儿去，一次只退一级，不一下子退到网站首页。浏览器、手机自己的返回键也照这个走：
     不在大厅的时候，历史里多垫一格，按返回用掉那一格，就退一级；到了大厅再按，才离开擂台 */
  var here = "lobby", cameFrom = "lobby", padded = false, skipping = false, scrolls = {}, trail = !LOOK && window.history && window.history.pushState ? window.history : null, HOME = { words: LOOK ? "回后台" : "回大厅", go: LOOK ? LOOK.leave : lobby };
  function above() {
    var last;
    if (pending) return { words: "返回", go: function () { closeReady(false); } };
    if (here === "play" && round) {
      if (round.over) return { words: "回到结果", go: finish };
      last = round.top || 0; /* 翻回去看前面的题，先回到正在答的这一题 */
      return at < last ? { words: "回到第 " + (last + 1) + " 题", go: function () { look(last); } } : HOME;
    }
    if (here === "result" && cameFrom === "record") return { words: "回到战绩", go: function () { return record().then(function () { window.scrollTo(0, scrolls.record || 0); }); } };
    return here === "lobby" ? null : HOME;
  }
  function goUp() { var up = above(); if (up && !busy) up.go(); return Boolean(up); }
  function pad() {
    var deep = here !== "lobby" || Boolean(pending);
    if (!trail || skipping) return;
    if (deep && !padded) { padded = true; trail.pushState({ arena: true }, ""); } else if (!deep && padded) { padded = false; skipping = true; trail.back(); }
  }
  function drawBack() { var link = $("homeLink"), up = above(); if (link) link.textContent = "← " + (up ? up.words : "返回总览"); }
  if (trail) {
    padded = Boolean(trail.state && trail.state.arena); /* 垫着一格的时候刷新了网页：那一格还在 */
    if ("scrollRestoration" in trail) trail.scrollRestoration = "manual";
    window.addEventListener("popstate", function () { if (skipping) { skipping = false; pad(); return; } padded = false; goUp(); pad(); });
  }
  if ($("homeLink")) $("homeLink").addEventListener("click", function (event) { if (goUp()) event.preventDefault(); });
  /* 手机上“开擂”那一条贴着屏幕底下。它在的时候，页脚下面留出它那么高的地方，不然翻到最底下，页脚被它盖着，链接点不到 */
  function startBar() { document.body.classList.toggle("start-bar", here === "lobby" && !$("setupPanel").hidden); }
  function screen(id) {
    if (here !== id) scrolls[here] = window.scrollY || 0;
    here = id; startBar();
    ["lobby", "rules", "record", "clues", "play", "result"].forEach(function (name) { $(name).classList.toggle("is-active", name === id); });
    document.body.classList.toggle("playing", id === "play");
    $("tabs").hidden = id === "play" || id === "result";
    if (id !== "clues") $("clues").replaceChildren(); /* 看完就从网页里拿走，开了擂翻不回来 */
    Array.prototype.forEach.call(document.querySelectorAll("#tabs button"), function (el) { el.classList.toggle("is-on", el.getAttribute("data-to") === id); });
    window.scrollTo(0, 0); gate(); drawBack(); pad();
  }
  function relOf(q, seat) { return (Number(seat) - q.me + 4) % 4; }
  function relName(q, seat) { return REL[relOf(q, seat)]; }
  function roomName(key) { return (status && status.rooms[key]) || key; }
  /* What the bank says about its questions, for instance that they are samples. A bank may say nothing. */
  function bankLabel() { return (status && status.label) || ""; }
  function labelled(words) { return bankLabel() ? words + " · " + bankLabel() : words; }
  function labelMark() { return bankLabel() ? h("span", { class: "mark sample" }, bankLabel()) : null; }

  /* ---------- 牌局：把事件走到第 n 件，得到那一刻的桌面 ---------- */
  function tableAt(q, n) {
    var s = { dora: [q.dora], left: 70, sticks: q.sticks, scores: q.scores.slice(), closed: [13, 13, 13, 13], hand: q.hand.slice(), drawn: null, riichi: [false, false, false, false], river: [[], [], [], []], melds: [[], [], [], []], last: null };
    var declaring = -1;
    function lose(code) {
      if (s.drawn) { s.hand.push(s.drawn); s.drawn = null; }
      s.hand.splice(s.hand.indexOf(code), 1);
      sortHand(s.hand);
    }
    q.ev.slice(0, n).forEach(function (e, ev) {
      var kind = e[0], a = e[1], mine = a === q.me;
      if (kind === "t") { s.left -= 1; s.closed[a] += 1; s.last = null; if (mine) s.drawn = e[2]; }
      else if (kind === "d") {
        s.closed[a] -= 1;
        if (mine) { if (e[3] && s.drawn === e[2]) s.drawn = null; else lose(e[2]); }
        s.river[a].push({ t: e[2], cut: e[3], riichi: declaring === a, ev: ev });
        if (declaring === a) declaring = -1;
        s.last = [a, s.river[a].length - 1];
      } else if (kind === "r") { declaring = a; s.riichi[a] = true; }
      else if (kind === "a") { s.scores[a] -= 1000; s.sticks += 1; }
      else if (kind === "c" || kind === "p") {
        /* 副露：记下拿了谁的牌、人家是手切还是摸切打出来的（cut）、是在自己打过几张以后拿的，牌河里的竖线和被拿走的那张用同一个编号 */
        var call = { id: a + "-" + s.melds[a].length, kind: kind === "c" ? "吃" : "碰", tile: e[2], used: e[3], by: a, from: e[4], at: s.river[a].length, ev: ev }, taken = s.river[e[4]][s.river[e[4]].length - 1];
        call.cut = taken.cut; call.cutEv = taken.ev; taken.called = call;
        s.closed[a] -= e[3].length;
        if (mine) e[3].forEach(lose);
        s.melds[a].push(call);
        s.last = null;
      }
    });
    return s;
  }
  /* 吃碰的记号：一道颜色，外面一圈很细的深边，夹在白牌、灰牌中间和压在桌布上都看得清。cuts 是从几成画到几成，虚线就是断成几段。
     用图来画，不用背景色画：有的浏览器夜间模式会把网页的背景色统统盖掉，图不动 */
  function stroke(flat, cuts) {
    var NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "ln"); svg.setAttribute("aria-hidden", "true");
    ["edge", "core"].forEach(function (part) {
      (cuts || [[0, 100]]).forEach(function (cut) {
        var line = document.createElementNS(NS, "line"), a = Math.round(10 * cut[0]) / 10 + "%", b = Math.round(10 * cut[1]) / 10 + "%";
        [["class", part], ["x1", flat ? a : "0"], ["y1", flat ? "0" : a], ["x2", flat ? b : "0"], ["y2", flat ? "0" : b]].forEach(function (at) { line.setAttribute(at[0], at[1]); });
        svg.append(line);
      });
    });
    return svg;
  }
  /* 拿来的那张横着放，下面一条线是从谁那里拿的；人家要是摸切打出来的，放在副露里也照摸切的样子画暗 */
  function meldEl(q, m) {
    var side = (m.from - m.by + 4) % 4, who = relName(q, m.from), rest = m.used.map(function (code) { return tile(code); });
    var took = tile(m.tile, "side took c" + relOf(q, m.from) + (m.cut ? " tsumogiri" : ""), m.kind + "了" + who + "的 " + cn(m.tile) + "，" + who + (m.cut ? "摸切" : "手切") + "打的");
    took.append(stroke(true)); took.setAttribute("data-ev", String(m.cutEv)); /* 说到这张牌的时候，牌河里已经没有它了，亮的是这里 */
    rest.splice(side === 3 ? 0 : side === 2 ? 1 : rest.length, 0, took);
    return h("div", { class: "meld", "data-call": m.id, "data-ev": String(m.ev) }, rest);
  }
  /* 先副露的放在最外面 */
  function meldsEl(q, list) { return list.slice().reverse().map(function (m) { return meldEl(q, m); }); }
  function riverEl(q, s, seat) {
    /* turn：立直以后牌河里还没有横着的牌。宣言牌被吃碰走了，又不显示被拿走的牌，就由他接下来打的那张横着放；那张也被拿走，再往后接 */
    var rows = [h("div", { class: "row" })], shown = 0, marks = [], turn = false;
    /* 两张牌中间那条缝上的记号，按先后记着：他在这里吃碰，画实线；他打的这张被拿走了又不显示，画虚线。
       碰在一起的叠着画：实线整条垫在底下，虚线压在上面，空隙里露出实线的颜色。实线、虚线各有几条的，按先后从上往下排 */
    function flush() {
      var row = rows[rows.length - 1], solid = [], gone = [], words = marks.map(function (m) {
        return m.gone ? "这里" + (m.gone.cut ? "摸切" : "手切") + "的 " + cn(m.gone.t) + " 被" + relName(q, m.call.by) + m.call.kind + "走了" : relName(q, seat) + "在这里" + m.call.kind + "了" + relName(q, m.call.from) + "的 " + cn(m.call.tile);
      }).join("；");
      marks.forEach(function (m) {
        var who = relOf(q, m.gone ? m.call.by : m.call.from), list = m.gone ? gone : solid, last = list[list.length - 1];
        if (last && last.who === who) last.call = m.call; else list.push({ who: who, call: m.call }); /* 接连两条一个颜色的，并成一条 */
      });
      function put(m, cls, cuts) { row.append(h("i", { class: "seam c" + m.who + cls, "data-call": m.call.id, title: words }, stroke(false, cuts))); }
      solid.forEach(function (m, i) { put(m, "", [[100 * i / solid.length, 100 * (i + 1) / solid.length]]); });
      var each = gone.length > 1 ? (solid.length ? 1 : 2) : solid.length ? 2 : 3, all = each * gone.length, unit = 100 / all, size = solid.length ? 0.44 * unit : 100 / (1.77 * all - 0.77), step = solid.length ? unit : 1.77 * size, from = solid.length ? 0.28 * unit : 0;
      gone.forEach(function (m, i) {
        put(m, solid.length ? " gone over" : " gone", Array.from({ length: each }, function (_, k) { var a = from + step * (i * each + k); return [a, a + size]; }));
      });
      marks = [];
    }
    function bars(count) { s.melds[seat].forEach(function (m) { if (m.at === count) marks.push({ call: m }); }); }
    bars(0);
    s.river[seat].forEach(function (d, i) {
      if (d.riichi) turn = true;
      if (showCalled || !d.called) {
        flush(); /* 换行以前的记号留在上一行的末尾 */
        if (shown && shown % 6 === 0 && rows.length < 3) rows.push(h("div", { class: "row" }));
        var cls = [d.cut ? "tsumogiri" : "", turn ? "side" : "", d.called ? "called" : "", s.last && s.last[0] === seat && s.last[1] === i ? "last" : ""].filter(Boolean).join(" ");
        var words = "第 " + (i + 1) + " 张 " + cn(d.t) + "，" + (d.cut ? "摸切" : "手切") + (d.riichi ? "，立直宣言牌" : turn ? "，立直宣言牌被拿走了，这张横着放" : "") + (d.called ? "，被" + relName(q, d.called.by) + d.called.kind + "走" : "");
        var face = tile(d.t, cls, words, d.called ? d.called.id : null); face.setAttribute("data-ev", String(d.ev)); rows[rows.length - 1].append(face);
        shown += 1; turn = false;
      } else marks.push({ call: d.called, gone: d });
      bars(i + 1);
    });
    flush();
    return h("div", { class: "river" }, rows);
  }
  function drawTable() {
    var item = round.items[at], q = item.q, s = tableAt(q, cursor), end = cursor === q.ev.length;
    $("play").setAttribute("data-room", q.room);
    var parts = [h("div", { class: "centre" }, h("div", { class: "mid" },
      h("em", {}, labelled(roomName(q.room))), h("b", {}, WIND[q.wind] + q.kyoku + "局"), h("span", {}, q.honba + " 本场 · 供托 " + s.sticks), h("span", {}, "余 " + s.left + " 张"))),
      h("div", { class: "sign" }, tile(s.dora[0], "", "宝牌指示牌 " + cn(s.dora[0])), h("small", {}, "指示牌"))];
    [0, 1, 2, 3].forEach(function (rel) {
      var seat = (q.me + rel) % 4, target = q.target.indexOf(seat) >= 0, wind = (seat - q.oya + 4) % 4, pick = q.mode === "who" && target && !item.a;
      var layer = h("div", { class: "seat r" + rel + " c" + rel + (target ? " target" : "") + (pick ? " pickable" : "") + (pick && chosen === String(seat) ? " chosen" : ""), on: pick ? { click: function () { choose(String(seat)); } } : null });
      layer.append(h("div", { class: "plate" + (wind === 0 ? " dealer" : "") }, h("i", {}, WIND[wind]), String(s.scores[seat])));
      if (s.riichi[seat]) layer.append(h("div", { class: "stick" }));
      layer.append(riverEl(q, s, seat));
      if (rel) {
        var opened = end && item.a && item.a.hands[String(seat)];
        layer.append(h("div", { class: "strip" },
          h("div", { class: "closed" + (opened ? " open-now" : "") }, opened ? opened.map(function (code) { return tile(code); }) : Array.from({ length: s.closed[seat] }, function () { return target ? tile("back", "focus") : tile("back2"); })),
          meldsEl(q, s.melds[seat])));
      }
      parts.push(layer);
    });
    fill("felt", parts);
    fill("tray", s.hand.map(function (code) { return tile(code); }).concat(s.drawn ? [tile(s.drawn, "drawn", "刚摸到的")] : [], meldsEl(q, s.melds[q.me])));
    $("seek").max = q.ev.length; $("seek").value = cursor;
    /* 跳到最后一步看线索的，“现在”的位置换成回去的按钮：只要还没回去、没有自己动过牌桌、没有换题，它一直在 */
    fill("seekText", [paused === null ? (end ? "现在" : "第 " + cursor + " / " + q.ev.length + " 步") : h("button", { type: "button", class: "stopped", on: { click: resumeStep } }, "回到第 " + paused + " 步")]);
    glow(lit);
  }
  /* 线索和牌桌怎么连着，只记四样，页面上的按钮、点亮的牌都照它们画，不各记各的：
     cursor 牌桌停在第几步；paused 从第几步跳到最后一步去看线索的，没有跳就是 null；lit 点了哪条线索，亮的是哪几件事；told 正看着的那条 { on 说到哪几件事, li 页面上的哪一行 } */
  var paused = null, lit = [], told = null;
  function seek(n) { paused = null; cursor = Math.max(0, Math.min(round.items[at].q.ev.length, n)); drawTable(); lead(); }
  /* 看完了，牌桌回到原来停着的那一步 */
  function resumeStep() { lit = []; told = null; seek(paused); }
  /* 放下正看着的那条线索：换了选项、收起了解释、换了一题 */
  function letDown() { var way = $("wayBack"); if (way) way.remove(); lit = []; told = null; glow(lit); lead(); }
  /* 指着一副副露，把它在牌河里的竖线和被拿走的那张一起点亮 */
  function light(event) {
    var el = event.target.closest && event.target.closest("[data-call]"), id = el && el.getAttribute("data-call");
    Array.prototype.forEach.call(document.querySelectorAll(".scene [data-call]"), function (node) { node.classList.toggle("is-lit", Boolean(id) && node.getAttribute("data-call") === id); });
  }

  /* ---------- 比分 ---------- */
  function pip(state, text, title, now, click) {
    return h(click ? "button" : "span", { class: "pip " + state + (now ? " now" : ""), type: click ? "button" : null, title: title, on: click ? { click: click } : null }, text);
  }
  /* 单打一点读的一轮，小圆点里写得几分；别的都打勾打叉，综合里一点读只得了一部分的打三角；pass 掉的写 P */
  function mark(item, who, passed, now, title, click) {
    var points = item[who], some = item.q.mode === "multi" && points && points < C.FULL;
    if (passed) return pip("swap", "P", title + " pass", now, click);
    if (round.mode === "multi") return pip(points === C.FULL ? "hit" : points ? "part" : "miss", String(points), title, now, click);
    if (some) return pip("part", "△", title + "，得了 " + score(points) + " 分", now, click);
    return pip(points ? "hit" : "miss", points ? "✓" : "×", title, now, click);
  }
  function signed(n) { return (n > 0 ? "+" : n < 0 ? "−" : "±") + points(Math.abs(n)); }
  function isDropped(i) { return round.standing.dropped.indexOf(i) >= 0; }
  function drawDuel() {
    /* 打的时候只写自己的。机器队得了几分、领先几题，打完再一起看：一直看着它领先，像是没有尽头 */
    var alone = !round.over, whole = modesOf(round).indexOf("multi") < 0, closed = round.items.filter(function (item) { return item.done; }).length, rest = round.over ? 0 : round.total - round.standing.answered, slots = Array.from({ length: closed + rest }, function (_, i) { return i; });
    /* 手机上两边的小圆点太小，换成一整行：一格一题，上半截是您，下半截是机器队（打的时候只有您的），点一格回去看那一题 */
    function cell(i) {
      var item = round.items[i], name = "第 " + (i + 1) + " 题", done = item && item.done;
      function half(points, passed) { return h("i", { class: passed ? "swap" : !points ? "miss" : points < C.fullOf(item.q.mode) ? "part" : "hit" }); }
      return h("button", { type: "button", class: "cell" + (alone ? " one" : "") + (i === at ? " now" : ""), disabled: !done, title: name, "aria-label": name, on: done ? { click: function () { look(i); } } : null }, done ? [half(item.points, item.passed), alone ? null : half(item.machine, isDropped(i))] : null);
    }
    function side(who, label) {
      return h("div", { class: "side " + who }, h("b", {}, label), h("div", { class: "pips", style: "--cols:" + Math.max(10, Math.ceil(slots.length / (slots.length > 40 ? 3 : 2))) }, slots.map(function (i) {
        var item = round.items[i], title = "第 " + (i + 1) + " 题", now = i === at;
        if (!item || !item.done) return pip("", "", title, now);
        return mark(item, who === "you" ? "points" : "machine", who === "you" ? item.passed : isDropped(i), now, title, function () { look(i); });
      })));
    }
    $("duel").className = "duel" + (slots.length > 40 ? " long" : "");
    fill("duel", [
      h("button", { type: "button", class: "leave", on: { click: goUp } }, "← " + above().words),
      side("you", round.who || "您"),
      h("div", {}, alone ? h("div", { class: "tally solo" }, h("small", {}, whole ? "对了" : "得了"), h("span", {}, String(round.standing.mine)), h("small", {}, whole ? "题" : "分")) : h("div", { class: "tally" }, h("span", {}, String(round.standing.mine)), h("i", {}, "比"), h("span", {}, String(round.standing.machine))),
        h("span", { class: "round" }, "答了 " + round.standing.answered + " / " + round.total + " 题", isPlain(round) ? null : ["　本轮 ", h("em", { class: round.gain > 0 ? "up" : round.gain < 0 ? "down" : "" }, signed(round.gain))])),
      alone ? h("div", { class: "side machine wait" }, h("b", {}, "机器队"), h("small", {}, "打完再比")) : side("machine", "机器队"),
      h("div", { class: "strip-all" + (alone ? " one" : "") }, h("div", { class: "who" }, h("i", {}, "您"), alone ? null : h("i", {}, "机")), h("div", { class: "cells", style: "--cols:" + (slots.length > 24 ? Math.ceil(slots.length / 2) : slots.length) }, slots.map(cell))),
    ]);
  }
  /* 上一题还在存的时候不切题，免得把结果记到别的题上 */
  function look(i) { if (!busy) { note = ""; view(i); } }

  /* ---------- 出题、作答、开牌 ---------- */
  /* 题面只说问什么、怎么算对。桌上看得见的一概不提：还有几枚没露面、副露了几次、他是不是亲家、打过哪几张，看不看得出来本身就是水平 */
  function headline(q) {
    var who = q.target.length ? relName(q, q.target[0]) : "", s, state;
    if (q.mode === "wall") return ["哪一种牌在牌山里剩得最多？", "王牌也算在牌山里。"];
    if (q.mode === "yaku") return [who + "听牌了。他有哪个役？", "选一个，他荣和时有就算对，宝牌不算役。" + (q.options.indexOf("none") < 0 ? "" : "都没有的选“其他”，形式听牌也算。")];
    if (q.mode === "held") return [who + "暗手里有哪一种？", "四种里有且仅有一种。红 5 和普通的 5 算同一种。"];
    if (q.mode === "heldfill") return [who + "暗手里有哪种牌？", "选一种，他有就算对。红 5 和普通的 5 算同一种。"];
    if (isSteps(q) || q.mode === "steps") return [who + "离听牌还差几步？", "按牌型算，不管有没有役。"];
    if (q.mode === "value" || q.mode === "valuefill") {
      s = tableAt(q, q.ev.length);
      return [(countIn(s.hand.concat(s.drawn || []), q.tile) ? "假如您把手里的 " + cn(q.tile) + " 打出去" : "假如您摸到一张 " + cn(q.tile) + " 打出去") + "，被" + who + "荣和，要付多少？", "宝牌、赤牌都算，本场不算。"];
    }
    if (q.mode === "flush") return [who + "真在做染手吗？", "真的：把他暗手里别门的数牌全扔掉，离听牌也不会变远。"];
    if (q.mode === "who") return [who + "和" + relName(q, q.target[1]) + "，谁听牌了？", "有且仅有一家听牌。按牌型算，不管有没有役。也可以直接点牌桌上的那一家。"];
    if (q.mode === "ready") return [who + "听牌了吗？", "按牌型算，不管有没有役。"];
    state = q.sit === "riichi" ? "" : who + "听牌了。";
    if (q.mode === "four") return [state + (state ? "哪一张是铳牌？" : "哪一张是" + who + "的铳牌？"), "四张里有且仅有一张是铳牌。"];
    return [state + (state ? "什么牌是铳牌？" : "什么牌是" + who + "的铳牌？"), q.mode === "single" ? "选一张，它是铳牌就算对。" : "可以选几张，由您定。"];
  }
  /* 直接填点数：万、千、百三位各点一个数字，后两位永远是 0；没点过的位当 0，点错了再点一下别的就行，不分先后。
     填什么都收，不提前验错，也不提醒：点数表里没有的数照样交得上去，开牌判错。不知道有哪些点数，本来就该错 */
  var PLACES = ["万", "千", "百"], dial = [null, null, null], typed = "";
  function dialed() { return String(100 * dial.reduce(function (sum, x) { return 10 * sum + (x || 0); }, 0)); }
  function blank() { chosen = null; dial = [null, null, null]; typed = ""; }
  function turn(place, digit) { if (round.items[at].done || busy) return; dial[place] = digit; typed = ""; paintDial(); }
  /* 电脑上直接按键盘：写全的（3900、12000）、省掉后面两个 0 的（39、120）都认，边打边显示；放不下了就是重新填。all 是全清掉 */
  function typeIn(key) {
    var words = typed + key;
    if (words.length > 5 || (words.length > 3 && !/0$/.test(words)) || (words.length > 4 && !/00$/.test(words))) words = key;
    typed = words.replace(/^0+/, ""); spell();
  }
  function erase(all) { typed = all ? "" : typed.slice(0, -1); spell(); }
  function spell() { var n = Number(typed.length < 4 ? typed : typed.replace(/00?$/, "")); dial = [100, 10, 1].map(function (unit) { return n >= unit ? Math.floor(n / unit) % 10 : null; }); paintDial(); }
  function digits() {
    var on = false;
    return dial.concat("0", "0").map(function (x, i) { on = on || x > 0; return h("b", { class: (i > 2 ? "fixed" : "") + (on ? "" : " dim") }, String(x || 0)); }).concat(h("span", {}, "点"));
  }
  function paintDial() {
    note = ""; $("askMessage").textContent = ""; chosen = dial.some(function (x) { return x !== null; }) ? dialed() : null; fill("dialed", digits());
    Array.prototype.forEach.call(document.querySelectorAll("#ask .dk"), function (el) { var key = el.getAttribute("data-key"), on = dial[Number(key[0])] === Number(key[1]); el.classList.toggle("is-on", on); el.setAttribute("aria-pressed", String(on)); });
    gate();
  }
  function dialEl() {
    return [h("div", { class: "pads" }, PLACES.map(function (name, place) {
      return h("div", { class: "pad", role: "group", "aria-label": name + "位" }, h("span", { "aria-hidden": "true" }, name), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (digit) {
        var on = dial[place] === digit;
        /* 拿鼠标、手指点的，点完就松开焦点，接着按回车是开牌，不是再点一次这个数字 */
        return h("button", { type: "button", class: "dk" + (on ? " is-on" : ""), "data-key": place + "" + digit, "aria-pressed": String(on), on: { click: function (event) { turn(place, digit); if (event && event.detail && event.currentTarget.blur) event.currentTarget.blur(); } } }, String(digit));
      }));
    })), h("p", { class: "rule by-key" }, "也可以直接按键盘上的数字，按回车开牌。")];
  }
  function choose(value) {
    if (round.items[at].done || busy) return;
    note = "";
    if (!isGrid(asked())) { chosen = value; drawAsk(); drawTable(); return; }
    var has = picked().indexOf(value) >= 0;
    if (asked() !== "multi") chosen = has ? null : value;
    else { chosen = has ? picked().filter(function (x) { return x !== value; }) : picked().concat(value); if (!chosen.length) chosen = null; }
    paintPicked();
  }
  /* isGrid：从 34 种牌里选的；isFill：其中问铳牌的那两种 */
  function isGrid(mode) { return C.onGrid(mode); }
  function isFill(mode) { return C.FILL.indexOf(mode) >= 0; }
  /* 眼前这一题是哪种玩法：综合的一轮里每题不一样 */
  function asked() { return round.items[at].q.mode; }
  function picked() { return [].concat(chosen || []); }
  /* 填空点一张只改这一张的样子，三十四张牌不重画 */
  function paintPicked() {
    Array.prototype.forEach.call(document.querySelectorAll("#ask .pk"), function (el) { var on = picked().indexOf(el.getAttribute("data-tile")) >= 0; el.classList.toggle("is-on", on); el.setAttribute("aria-pressed", String(on)); });
    gate();
  }
  /* 牌图没载入：几个人用同一个网络一起进来，或者信号不好，会缺几张。隔一会儿自己再取，越隔越久；牌桌、答案上还缺着的时候先不让答，题目不换。
     取了几次还不行，让他自己决定要不要就这么答，不能把人卡死在这里 */
  var AGAIN = [1000, 2000, 4000, 8000, 15000, 30000], lost = {}, letGo = false;
  function lostNow() {
    if (letGo || !$("play").classList.contains("is-active")) return [];
    var shown = Array.prototype.map.call(document.querySelectorAll("#play img"), function (img) { return img.getAttribute("src"); });
    return Object.keys(lost).filter(function (src) { return shown.indexOf(src) >= 0; });
  }
  function fetchTile(src) {
    var x = lost[src], img = new Image();
    if (!x) return;
    clearTimeout(x.timer); x.timer = null;
    img.onload = function () {
      delete lost[src];
      Array.prototype.forEach.call(document.querySelectorAll("img"), function (el) { if (el.getAttribute("src") === src) el.setAttribute("src", src); });
      gate();
    };
    img.onerror = function () { loseTile(src); };
    img.src = src;
  }
  function loseTile(src) {
    var x = lost[src] = lost[src] || { n: 0, timer: null };
    if (!x.timer) { x.timer = setTimeout(function () { x.timer = null; fetchTile(src); }, AGAIN[Math.min(x.n, AGAIN.length - 1)]); x.n += 1; }
    gate();
  }
  /* 缺着牌的时候：下面写一句，答题和 pass 的按钮先停着；齐了自己放开 */
  function gate() {
    var list = lostNow(), item = round && round.items[at], go = document.querySelector("#ask .go"), skip = document.querySelector("#ask .pass-btn");
    $("lost").hidden = !list.length;
    if (list.length) { $("lostText").textContent = "有 " + list.length + " 种牌的图没载入，正在重新取。题目和进度都在，不会变。"; $("lostSkip").hidden = !list.some(function (src) { return lost[src].n > 4; }); }
    if (!item || item.done || !go) return;
    go.disabled = !chosen || busy || list.length > 0; go.textContent = list.length ? "牌图还没载入齐" : goText();
    if (skip) skip.disabled = !round.passesLeft || busy || list.length > 0;
  }
  document.addEventListener("error", function (event) { var el = event.target, src = el && el.tagName === "IMG" && el.getAttribute("src"); if (src && /^\/practice-tiles\//.test(src)) loseTile(src); }, true);
  $("lostAgain").addEventListener("click", function () { lostNow().forEach(fetchTile); });
  $("lostSkip").addEventListener("click", function () { letGo = true; gate(); });
  function goText() {
    if (C.onDial(asked())) return chosen ? "就填 " + chosen + " 点，开牌" : "先填点数";
    if (!isGrid(asked())) return chosen ? "就这么答，开牌" : "先选一个答案";
    return !chosen ? "先选牌" : asked() !== "multi" ? "就选" + cn(chosen) + "，开牌" : "选这 " + chosen.length + " 张，开牌";
  }
  function optionEl(q, a, item, value, body) {
    var mine = item.mine === value, theirs = a && a.machine === value, right = a && rightIn(a, value);
    return h("button", { type: "button", class: "opt" + (!a && chosen === value ? " is-on" : "") + (right ? " right" : a && mine ? " wrong" : ""), disabled: Boolean(a), on: { click: function () { choose(value); } } },
      body, a ? h("span", { class: "who" }, mine ? h("span", { class: "tag" }, "您") : null, theirs ? h("span", { class: "tag machine" }, "机器队") : null) : null);
  }
  function answerArea(q, a, item) {
    if (isGrid(q.mode)) {
      return a ? null : [h("div", { class: "pickall" }, C.TILES.map(function (code) {
        var on = picked().indexOf(code) >= 0;
        return h("button", { type: "button", class: "pk" + (on ? " is-on" : ""), "data-tile": code, "aria-pressed": String(on), title: cn(code), on: { click: function () { choose(code); } } }, tile(code));
      })), q.mode !== "multi" ? null : h("p", { class: "rule" }, "全部选中 ", h("b", {}, score(C.FULL) + " 分"), "，选中一部分按比例给；每选错一张", h("b", {}, "扣 " + score(C.WRONG) + " 分"), "，扣到 0 为止。")];
    }
    if (isTiles(q.mode)) return h("div", { class: "pick4" + (a ? " done" : "") }, q.options.map(function (code) { return optionEl(q, a, item, code, tile(code, "", cn(code))); }));
    if ((q.mode === "yaku" && q.options.length > 4) || C.onDial(q.mode)) return manyArea(q, a, item);
    if (q.mode !== "who" && (q.mode !== "ready" || isSteps(q))) return [q.mode === "value" ? h("p", { class: "asked" }, "打出去的是", tile(q.tile, "", cn(q.tile))) : null, h("div", { class: (q.options.length === 3 ? "pick3" : "pick2") + (a ? " done" : "") + " words" }, q.options.map(function (value) { var words = textOf(q, value); return optionEl(q, a, item, value, [h("span", {}, words[0]), words[1] ? h("small", {}, words[1]) : null]); }))];
    if (q.mode === "ready") return h("div", { class: "pick2" + (a ? " done" : "") }, optionEl(q, a, item, "yes", h("span", {}, "听牌了")), optionEl(q, a, item, "no", h("span", {}, "还没听")));
    return h("div", { class: "pick2" + (a ? " done" : "") }, q.options.map(function (seat) { return optionEl(q, a, item, seat, [h("span", {}, relName(q, seat)), h("small", {}, SIDE[relOf(q, seat)])]); }));
  }
  /* 选项多的：全摆出来，不可能的也不拦、不提醒；点数是自己填。开牌以后只留有关的：对的、您选的、机器队选的 */
  function manyArea(q, a, item) {
    var money = C.onDial(q.mode);
    function body(value) { var x = textOf(q, value); return [h("span", {}, x[0]), x[1] ? h("small", {}, x[1]) : null]; }
    var top = money ? h("div", { class: "asked" }, "打出去的是", tile(q.tile, "", cn(q.tile)), a ? null : h("div", { class: "dialed", id: "dialed", role: "status" }, digits())) : null;
    if (!a && money) return [top].concat(dialEl());
    /* 自己填的数，点数表里不一定有，所以照答案、您的、机器队的三个数来摆，从小到大 */
    var three = !money ? q.options : [a.right, item.mine, a.machine].filter(function (value, i, list) { return value && list.indexOf(value) === i; }).sort(function (x, y) { return x - y; });
    if (a) return [top, h("div", { class: "pick3 many done words" }, three.filter(function (value) { return rightIn(a, value) || item.mine === value || a.machine === value; }).map(function (value) { return optionEl(q, a, item, value, body(value)); }))];
    return [h("div", { class: "yakus" }, ROWS.map(function (row) {
      var list = row.filter(function (value) { return q.options.indexOf(value) >= 0; });
      return list.length ? h("div", { class: "yaku-row", style: "--cols:" + list.length }, list.map(function (value) { return optionEl(q, a, item, value, body(value)); })) : null;
    }))];
  }
  /* 一点读的分照这一轮的单位写：单打的时候满分 10 分，综合里满分 1 分 */
  function score(points) { return String(Math.round(10 * C.worthIn(round.mode, "multi", points)) / 10); }
  /* 一点读这一题的分是怎么来的。平均得几分是照满分 10 分写的，这里也照 10 分写；综合里一题算 1 分，另外说一句 */
  function workOf(answer, right) {
    var hit = C.hits(answer, right), wrong = answer.length - hit, all = hit === right.length && !wrong;
    return "满分 10 分，铳牌 " + right.length + " 张：" + (all ? "全部选中，没有多选，得 10 分" : (hit ? "选中 " + hit + " 张得 " + C.fillScore(hit, hit, right.length) + " 分" : "一张都没选中") + (wrong ? "，选错 " + wrong + " 张扣 " + C.WRONG * wrong + " 分" : "") + "，最少 0 分") + (round.mode === "multi" ? "" : "。这一轮每题满分 1 分，照十分之一记");
  }
  /* quiet：打的时候写机器队，只说中没中，不写它得了几分 */
  function verdictEl(name, q, a, points, answer, passed, quiet) {
    var filled = isGrid(q.mode), scored = q.mode === "multi";
    return h("div", { class: passed ? "off" : !points ? "bad" : scored && points < C.FULL ? "part" : "" }, h("span", {}, name), h("b", {}, passed ? "pass" : scored && quiet ? (points === C.FULL ? "全中了" : points ? "中了一部分" : "没中") : scored ? score(points) + " 分" : points ? "对了" : "错了"),
      filled && !passed ? h("div", { class: "minis" }, [].concat(answer).map(function (code) { return tile(code, a.right.indexOf(code) >= 0 ? "ok" : "no", cn(code)); })) : null);
  }
  /* 场上看得见的每一张：自己的手牌、指示牌、牌河、副露 */
  function openOf(q) {
    var s = tableAt(q, q.ev.length), open = s.hand.concat(s.drawn || [], s.dora);
    s.river.forEach(function (row) { row.forEach(function (d) { if (!d.called) open.push(d.t); }); });
    s.melds.forEach(function (list) { list.forEach(function (m) { open = open.concat(m.used, m.tile); }); });
    return open;
  }
  function same(code) { return code[0] === "0" ? "5" + code[1] : code; }
  function countIn(list, code) { return list.filter(function (x) { return same(x) === code; }).length; }
  function unseenOf(q, code) { return 4 - countIn(openOf(q), code); }
  /* 听着却不算铳牌的，说清楚为什么。一张都荣和不了：听的牌自己打过是振听，他上次切牌以后别家刚打过是同巡振听，都不是就是没有役。
     只有一部分荣和不了：四枚都看得见的、四枚都在他自己手里的打不出来，别的是那张荣和没有役 */
  function whyNoRon(q, seat, waits, ron, hand) {
    var five = function (code) { return code[0] === "0" ? "5" + code[1] : code; }, waited = function (e) { return e[0] === "d" && waits.indexOf(five(e[2])) >= 0; }, last = -1, s = tableAt(q, q.ev.length);
    var out = waits.filter(function (code) { return ron.indexOf(code) < 0; });
    if (!out.length) return "";
    q.ev.forEach(function (e, i) { if (e[0] === "d" && e[1] === seat) last = i; });
    if (!ron.length) return (q.ev.some(function (e) { return waited(e) && e[1] === seat; }) ? "振听，荣和不了" : q.ev.slice(last + 1).some(waited) ? "同巡振听，荣和不了" : "没有役，和不了");
    var open = openOf(q);
    var own = s.melds[seat].reduce(function (list, m) { return list.concat(m.used, m.tile); }, hand);
    function many(list, code) { return list.filter(function (x) { return five(x) === code; }).length; }
    /* 场上打出来的、副露的、指示牌，加上他手里的，一共四枚：剩下的都在他自己手里，谁也打不出来。观察者自己手里的不算在内 */
    function usedUp(code) { var mine = many(s.hand.concat(s.drawn || []), code); return many(open, code) - mine + many(hand, code) >= 4; }
    return out.map(function (code) { return cn(code) + (many(own, code) === 4 ? "四枚都在他自己手里" : many(open, code) - many(s.hand.concat(s.drawn || []), code) === 4 ? "四枚都在桌面上了" : usedUp(code) ? "剩下的都在他自己手里" : "荣和没有役"); }).join("，");
  }
  function openedEl(q, a, seat) {
    var key = String(seat), waits = a.waits[key], why = whyNoRon(q, seat, waits, a.ron[key], a.hands[key]), s = tableAt(q, q.ev.length);
    return h("div", { class: "opened" },
      h("div", { class: "head" }, relName(q, seat), waits.length ? ["听", waits.map(function (code) { return tile(code, a.ron[key].indexOf(code) < 0 ? "off" : "", cn(code) + (a.ron[key].indexOf(code) < 0 ? "，不算铳牌" : "")); }), why ? h("small", {}, "（" + why + "）") : null] : "没听牌，" + (FAR[a.far[key]] || "差得远")),
      h("div", { class: "tiles" }, a.hands[key].map(function (code) { return tile(code, (q.mode === "held" || q.mode === "wall") && (q.mode === "held" ? same(code) === a.right : q.options.indexOf(same(code)) >= 0) ? "hit" : ""); }), meldsEl(q, s.melds[seat])));
  }
  /* 答完以后说机会：榜的题目；选项多的，上面两条写的是什么的机会；对的那一行挂什么牌子；一个选项叫什么。差几步听牌的旧题只问听没听，榜的题目另写 */
  var CHANCE = {
    four: ["四张牌各是铳牌的机会", "", "铳牌", "张"], single: ["每张牌是铳牌的机会", "是铳牌的机会", "铳牌", "张"], multi: ["每张牌是铳牌的机会", "", "铳牌", "张"], who: ["两家各自听牌的机会", "", "听牌的", "家"], ready: ["差几步，各有多大机会", "", "答案", "个答案"],
    yaku: ["每个役的机会", "他这一手听牌带这个役的机会", "答案", "个役"], flush: ["真的假的，各有多大机会", "", "答案", "个答案"], held: ["四种牌各自在他手里的机会", "", "他有", "种"], heldfill: ["每种牌在他手里的机会", "他手里有这种牌的机会", "他有", "种"],
    wall: ["哪一种剩得最多，各有多大机会", "", "剩最多", "种"], value: ["四个金额各有多大机会", "", "答案", "个金额"], valuefill: ["每个点数的机会", "正好付这么多的机会", "答案", "个点数"],
  };
  /* 选项多的：先写您选的、最好的两条，全部的排在他的手牌下面，只列前十名 */
  function isLong(q) { return C.openOf(q).length > 4; }
  function isWaits(q) { return C.cellOf(q.mode).theme === "waits"; }
  /* 开牌以后，把答案是怎么来的说清楚 */
  function factEl(q, a, item) {
    var seat = q.target[0], hand = seat === undefined ? [] : a.hands[String(seat)], s = tableAt(q, q.ev.length), suit, off, n;
    if (q.mode === "heldfill") { off = [item.mine, a.machine].filter(function (code, i, list) { return code && list.indexOf(code) === i && countIn(hand, code); }); return off.length ? h("div", { class: "facts-of" }, off.map(function (code) { return h("p", {}, tile(code, "", cn(code)), "他有 " + countIn(hand, code) + " 张。"); })) : null; } /* 没有的，上面已经打了叉 */
    if (q.mode === "yaku" && !a.win.length) return h("div", { class: "facts-of" }, h("p", {}, "上面的役他一个都没有，只是形式听牌，算“其他”。"));
    if (q.mode === "yaku" || q.mode === "value" || q.mode === "valuefill") return h("div", { class: "facts-of" }, a.win.map(function (x) { return h("p", {}, "荣和", tile(x[0], "", cn(x[0])), x[1].join("、") + "，" + x[2] + " 翻" + (x[2] < 5 ? " " + x[3] + " 符" : "") + "，", h("b", {}, x[4] + " 点")); }), C.onDial(q.mode) && item.mine && C.PRICES.indexOf(item.mine) < 0 ? h("p", {}, "点数表里没有 " + item.mine + " 点。") : null);
    if (q.mode === "held") { n = countIn(hand, a.right); return h("div", { class: "facts-of" }, h("p", {}, tile(a.right, "", cn(a.right)), "他有 " + n + " 张，另外三种一张都没有。")); }
    if (q.mode === "flush") {
      suit = s.melds[seat].reduce(function (x, m) { return m.tile[1] === "z" ? x : m.tile[1]; }, ""); off = hand.filter(function (x) { return x[1] !== "z" && x[1] !== suit; }); suit = { m: "万子", p: "筒子", s: "索子" }[suit] || "副露那一门";
      return h("div", { class: "facts-of" }, h("p", {}, "他暗手里" + suit + "以外的数牌" + (!off.length ? "一张都没有，是真的。" : "有 " + off.length + " 张：" + off.map(cn).join("、") + "。" + (a.right === "yes" ? "全扔掉，离听牌也不会变远，是真的。" : a.waits[String(seat)].length ? "听牌要用到，全扔掉就不听了；和出来也不是染手，是假的。" : "全扔掉，离听牌就更远了，是假的。"))));
    }
    /* 最后一打：河底也算役。不写明，看的人见他别的役都没有，会以为答案错了 */
    if (isWaits(q) && q.sit !== "riichi" && !s.left && a.ron[String(seat)].length) return h("div", { class: "facts-of" }, h("p", {}, "牌山摸完了，您打的是最后一张：河底也算役，他别的役都没有也和得了。"));
    if (q.mode === "wall") return h("table", { class: "facts-of" }, h("thead", {}, h("tr", {}, ["", "牌山（连王牌）", "下家", "对家", "上家"].map(function (word) { return h("th", { scope: "col" }, word); }))), h("tbody", {}, q.options.map(function (code) {
      var held = [1, 2, 3].map(function (rel) { return countIn(a.hands[String((q.me + rel) % 4)], code); });
      return h("tr", { class: code === a.right ? "most" : "" }, h("th", { scope: "row" }, tile(code, "", cn(code))), [unseenOf(q, code) - held[0] - held[1] - held[2]].concat(held).map(function (x, i) { return h("td", {}, i ? (x || "·") : x + " 枚"); }));
    })));
    return null;
  }
  function sayOf(q, value) { return q.mode === "who" ? relName(q, value) : q.mode === "ready" && !isSteps(q) ? (value === "yes" ? "听了" : "没听") : [].concat(value).map(function (x) { return textOf(q, x)[0]; }).join("、"); }
  /* 这一题动了几分、现在多少分、名次升降，答完当场给看 */
  /* 机会写成百分数。真的是 0 才写 0 */
  function odd(x) { return x <= 0 ? "0%" : x < 0.01 ? "不到 1%" : percent(x); }
  /* 榜上的一行是 [选项, 机会, 第几名, 百分之几]。上面的摘要、为什么扣分、下面的榜，写的都是这同一个数；百分之几由服务器算好，恰好一个是对的几种玩法，加起来正好 100 */
  function saidOf(x) { return x[3] === null ? "不到 1%" : x[3] + "%"; }
  function rowOf(item, code) { return item.chances.list.filter(function (x) { return x[0] === code; })[0]; }
  /* 一点读说的是这样选平均能得几分，和单张牌的机会是两回事，所以写分，不写百分数。一组一组算，太少见的组没有存，合起来正好是 0；只要不全是现物，就不能说一分都没有 */
  function tenths(x) { return Math.round(100 * x) / 10; }
  function getsOf(x, some) { return x <= 0 && !some ? "0 分" : tenths(x) < 0.1 ? "不到 0.1 分" : tenths(x).toFixed(1) + " 分"; }
  function getsMine(item) { return getsOf(item.odds.mine, item.odds.none === false || (!item.odds.whole && item.dead.length < [].concat(item.mine).length)); }
  /* 选得是不是最好的：和机器队一样，或者平均一样高。照没有四舍五入的数判，服务器给的 */
  function isBest(item) { return Boolean(item.odds && item.odds.top) || JSON.stringify(item.mine) === JSON.stringify(item.a.machine); }
  /* ---------- 两个数怎么比 ----------
     说哪边高、差多少、差不多，全页都只拿写出来的那两个数比：玩家看得到的就是这两个数。写着 29% 和 24%，不能这一题说偏向、那一题说差不多；写成一样的，不能说谁高。
     没有取整的数只用来判一件事：是不是真的一样大（服务器给的 top）。差 3 个百分点以内的叫差不多：换一个读法，同一个数本来就会差两三个百分点。一点读比的是平均得分，差 0.3 分以内叫差不多。
     “不到 1%”当 0.5 算。它和别的数差多少写不出整数：差得近的说“不到”，差得远的说“将近” */
  var NEAR = 3;
  function sizeOf(words) { return /不到/.test(words) ? parseFloat(words.replace(/^\D+/, "")) / 2 : parseFloat(words); }
  function round1(x) { return Math.round(10 * x) / 10; }
  /* x、y 是写出来的两个数（“29%”“不到 1%”，或者“1.2 分”“不到 0.1 分”）。d 是头一个比后一个大多少，near 是差不多，say 是差多少 */
  function versus(x, y) {
    var pts = /分/.test(x + y), step = pts ? 0.1 : 1, unit = pts ? " 分" : " 个百分点", a = sizeOf(x), b = sizeOf(y), low = Math.min(a, b), high = Math.max(a, b), near = round1(high - low) <= (pts ? NEAR / 10 : NEAR), show = function (n) { return pts ? n.toFixed(1) : String(n); };
    return { d: a - b, near: near, say: high - low < step - 1e-9 ? "不到 " + step + unit : low > 0 && low < step ? (near ? "不到 " : "将近 ") + show(high) + unit : show(round1(high - low)) + unit };
  }
  /* “只差 3 个”“只差不到 1 个”：数字前面空一格，字前面不空，引号两边也不空 */
  function tight(words) { return words.replace(/ (?=不到|将近)/g, "").replace(/ ?(“[^”]*”) ?/g, "$1"); }
  /* 您选的写出来不到 3%：直接说机器队估了几成 */
  function barely(item) { var said = mineSaid(item); return said === "0%" ? "机器队估的是 0" : /不到/.test(said) ? "机器队估" + said : "机器队只估 " + said; }
  /* 您选的和最好的，写出来各是多少 */
  function mineSaid(item) { return item.q.mode === "multi" ? getsMine(item) : saidOf(rowOf(item, item.mine)); }
  function bestSaid(item) { return item.q.mode === "multi" ? getsOf(item.odds.best) : saidOf(rowOf(item, item.a.machine)); }
  function shortfall(item) { return versus(mineSaid(item), bestSaid(item)); }
  /* 真的一样大：没有取整以前就一样（even 由服务器比）。旧题里有几道，机器队选的不是它自己估得最大的，您选的比它还大一点，那不叫一样大 */
  function tied(item) { return Boolean(item.odds.even) && mineSaid(item) === bestSaid(item); }
  /* 旧题里有几道，机器队给不可能的选项留了机会 */
  function unseen(item) { return (item.team < C.TEAM ? "旧版" : "") + "机器队没有看出来"; }
  /* 几乎没有机会：写出来不到 3% */
  function hardly(item) { return item.q.mode !== "multi" && sizeOf(mineSaid(item)) < 3; }
  /* 您选的有几成机会，最好的有几成：分跟着这两个数的差走，所以摆在加减分下面。机器队选的就是机会最大的 */
  function oddsEl(q, item) {
    if (!item.odds || !item.chances) return null;
    if (!isLong(q)) return ranksEl(q, item); /* 选项少，直接全排出来 */
    var multi = q.mode === "multi", words = !isTiles(q.mode), own = JSON.stringify(item.mine) === JSON.stringify(item.a.machine), same = own || tied(item);
    function row(name, answer, x, cls, say) {
      return h("div", { class: "odd " + cls }, h("span", {}, name), h("span", { class: "face" }, multi ? [].concat(answer).length + " 张" : words ? textOf(q, answer)[0] : tile(answer, "", cn(answer))), h("div", { class: "bar" }, h("i", { style: "width:" + Math.max(x > 0 ? 2 : 0, Math.round(100 * x / item.odds.best)) + "%" })), h("b", {}, say));
    }
    return h("div", { class: "odds" + (multi ? " words" : words ? " words wide" : "") }, h("small", {}, multi ? "机器队照场上的线索估：这样选平均得几分（满分 " + C.FULL + "）" : "机器队照场上的线索估：" + CHANCE[q.mode][1], h("button", { type: "button", class: "all", on: { click: showRanks } }, isWaits(q) ? "看每张牌的机会 ↓" : "看全部的机会 ↓")),
      row("您选的", item.mine, item.odds.mine, "mine", multi ? getsMine(item) : saidOf(rowOf(item, item.mine))), same ? null : row(isBest(item) ? "机器队" : multi ? "最好的" : "最大的", item.a.machine, item.odds.best, "best", multi ? getsOf(item.odds.best) : saidOf(rowOf(item, item.a.machine))));
  }
  /* 每个选项各有几成机会，从高到低排成榜。四选一、谁听牌了、听没听牌选项少，全排出来，摆在加减分下面；填空排前十名，摆在他的手牌下面，免得把手牌挤下去。
     每一行就是一条横条，底色有多长，机会就是第一名的几成。您选的、机器队选的、真正的铳牌掉在十名以外，补在后面，写明第几名 */
  /* 这个百分比怎么读，准不准。玩家天然会当成铳率：立直的填空可以，别的不行。下面的数是从真实局面里量出来的：
     立直家一张能荣和的牌都没有的不到 1%，所以可以当铳率。副露的题写明已经听牌，牌桌上不知道，要照他自然的听牌率打折。听牌率看三样：副露几次、打过几张、最后一次手切以后又摸切了几张。
     只看前两样会差很远：副露 1 次、打过 17 张以上的，上一张是手切的四成多听牌，又摸切 5 张以上的八成多。这是同样情形的人平均几成，不是眼前这一家几成：
     平均写 29% 的那些题，我们的读牌模型照整条牌河估出来，从 13% 到 70% 都有。所以只写平均，不替这一题算出一个牌桌上的铳率。副露四组的只剩一张暗牌，一定听着。
     HEARD 三层依次是副露 1 次、2 次、3 次以上；打过 8 和 9 张、10 到 12 张、13 到 16 张、17 张以上；又摸切了 0 到 4 张、5 张以上。和线索表是同一份数（arena-clues.json 的 tenpai.both），测试逐格对着。
     四选一知道恰好有一张，标的数是牌桌上的两倍多：38285 道候选题，每一档平均都是四成到四成八 */
  var HEARD = [[[25, 28, 30, 31, 32, 29], [34, 40, 44, 46, 47, 49], [42, 52, 57, 62, 65, 68], [43, 63, 71, 78, 80, 84]],
    [[47, 50, 51, 52, 50, 48], [56, 60, 62, 63, 64, 68], [59, 68, 73, 75, 77, 79], [56, 71, 79, 80, 84, 87]],
    [[80, 81, 80, 82, 78, 80], [84, 86, 87, 87, 86, 87], [84, 88, 91, 91, 91, 92], [76, 89, 92, 88, 93, 94]]];
  function meldsOf(q) { return q.ev.filter(function (e) { return (e[0] === "c" || e[0] === "p") && e[1] === q.target[0]; }).length; }
  function heardOf(q) {
    var s = tableAt(q, q.ev.length), seat = q.target[0], calls = s.melds[seat].length, cuts = s.river[seat].length, run = 0, at = cuts < 10 ? 0 : cuts < 13 ? 1 : cuts < 17 ? 2 : 3;
    if (calls > 3) return { sure: true, words: "他副露了四组，手里只剩一张，一定听着" };
    while (run < cuts && s.river[seat][cuts - 1 - run].cut) run += 1;
    return { words: "和他一样副露 " + (calls < 3 ? calls + " 次" : "3 次以上") + "、打过 " + ["8、9 张", "10 到 12 张", "13 到 16 张", "17 张以上"][at] + "、" + (!run ? "最近一张就是手切的" : "最后一次手切以后又摸切了 " + (run < 5 ? run + " 张的" : "5 张以上的")) + "，平均 " + HEARD[Math.max(1, calls) - 1][at][Math.min(run, 5)] + "% 真的听牌" };
  }
  /* 规则页和“这个数怎么读”里引用的数，都是照上场的题数出来的，由题库带着；页面上一个都不写死。题库没有带的，那一句就不写数 */
  function fact(name) { return status && status.facts ? status.facts[name] : null; }
  function pct1(x) { return (100 * x).toFixed(1) + "%"; }
  /* 标的和真中的，三档各是多少 */
  function checked(mode, sit) { var rows = (fact("fill") || {})[mode + "|" + sit]; return rows ? rows.map(function (x, i) { return (i ? "估成 " : "平均估成 ") + pct1(x[0]) + " 的" + (i ? "" : "那些牌") + "，真的中 " + pct1(x[1]); }).join("；") : ""; }
  /* 差几步：这种题里各占几成，和牌桌上不一样，往哪边差、差多少照数说 */
  function stepsRead(item, like) {
    var mix = Y.mixOf(item.team), here = percent(mix[0]), there = like.sure ? "100%" : /平均 (\d+%)/.exec(like.words)[1], far = versus(there, here), late = versus(percent(Y.NATURE[3]), percent(mix[3]));
    return "这种题里真听牌的占 " + here + "。牌桌上，" + like.words + (far.near ? "，和这种题差不多" : "。这说的是平均，不是他这一手" + (far.d > 0 ? "：放回牌桌，“听牌”这一行要往上调一些" : "")) + "。" + (Y.cannot(item.q, "3") ? "" : "三向听以上在这种题里占 " + percent(mix[3]) + "，牌桌上不分副露几次，平均只有 " + pct1(Y.NATURE[3]) + (late.near ? "" : "，放回牌桌要往下调得多") + "。");
  }
  function readEl(q, item) {
    var riichi = q.sit === "riichi", fills = isFill(q.mode), like = riichi || q.mode === "who" || !(isWaits(q) || q.mode === "ready") ? null : heardOf(q), words, close = "换一套读牌程序来估，同一个数常会差两三个百分点；和真实对局里数出来的比，有时差得多，看“依据”。前后两名只差一点的，当成一样就行。", solo = Boolean(like && like.sure) || ((q.mode === "held" || q.mode === "heldfill") && meldsOf(q) > 3), many = solo ? "他只剩一张牌，只会听一种。" : "他可能同时听好几种，每种各看各的，加起来可以超过 100%。", proof = fills && checked(q.mode, q.sit);
    proof = proof && "准不准，拿题库里这种题的真结果查过：" + proof + "。";
    /* 四种里恰好一种：放回牌桌单看每一种，数出来的是多少。依据收着的时候不写。四张里几张单看都不低的，折成“恰好一张”以后反而变小，所以不说一定往哪边；这一题自己的数写得出来，就不拿平均来说 */
    var raw = (q.mode === "held" || q.mode === "four") && item.why && !shutWords(item) ? optionsOf(q).map(function (code) { var list = cluesOf(item, code); return list.length ? nameIn(q, code) + " " + odd(list[list.length - 1].p) : ""; }).filter(Boolean).join("、") : ""; if (raw) raw = "放回牌桌，单看每一" + (q.mode === "four" ? "张" : "种") + "，数出来的是 " + raw + (q.mode === "four" && !riichi ? "（他真听牌的时候）" : "") + "。";
    var about = {
      yaku: ["题目告诉了您他已经听牌。牌桌上他要是还没听，手牌还会变，带不带这个役就说不准。", "听好几种牌的，荣和其中一种时带这个役，就算有。一手牌可以有好几个役，每个役各看各的，加起来可以超过 100%。“其他”是这些役一个都没有，只是形式听牌。"], flush: ["题目问的就是真还是假，两个数加起来是 100%。"],
      held: ["题目告诉了您四种里恰好一种在他手里，四个数加起来就是 100%。牌桌上没有这个前提：" + (solo ? "他只剩一张牌，也可能四种都不是。" : "他可以同时有好几种，也可以一种都没有。"), raw], heldfill: ["这一刻他暗手里有这种牌的机会，拿到牌桌上一样看。", solo ? "他手里只有一张牌。" : "他手里可以有好几种牌，每种各看各的，加起来可以超过 100%。"],
      wall: ["说的是哪一种剩得最多，不是剩几枚。四个数加起来是 100%。"], value: ["题目告诉了您正好是四个金额里的一个，四个数加起来就是 100%。牌桌上没有这个前提。"], valuefill: ["他听牌、这张又打给他荣和了，正好收这么多的机会。所有点数加起来是 100%。"],
    }[q.mode];
    if (about) return h("details", { class: "read" }, h("summary", {}, "这个数怎么读？"), about.concat(close).filter(Boolean).map(function (x) { return h("p", {}, x); }));
    if (fills && riichi) words = ["估的就是铳率：这一刻把这张打出去，被他荣和的机会。只算他一家，别家另算。", many, proof];
    else if (fills) words = [like.sure ? "题目告诉了您他已经听牌。" + like.words + "，所以拿到牌桌上也一样看。" : "题目告诉了您他已经听牌，牌桌上不知道，所以牌桌上的铳率比这里低。" + like.words + "；眼前这一家像不像听牌，还要看他打的是什么牌。", many, proof];
    else if (q.mode === "four") words = ["不能当铳率看。题目告诉了您四张里恰好一张是铳牌，四个数加起来就是 100%。牌桌上没有这个前提：" + (solo ? "他只剩一张牌，也可能四张都不是。" : "可能几张都是铳牌，也可能一张都不是。"), raw || "放回牌桌，这种题平均只有这个数的四五成，具体到一张，有高有低：写着 50% 的，平均是 20% 到 25%。", riichi ? "" : solo ? like.words + "，不用再打折。" : "牌桌上您也不知道他听没听：" + like.words + "，所以还要再打折。"];
    else if (q.mode === "who") words = ["题目告诉了您两家里恰好一家听牌，两个数加起来就是 100%。牌桌上没有这个前提，也可能两家都听了，或者都没听。"];
    else if (isSteps(q) && Y) words = [stepsRead(item, like)];
    else words = ["这些题里听和没听大约各一半，牌桌上不是：" + like.words + "。拿到牌桌上，要把这一点算进去。"];
    if (fills || q.mode === "four") words.push(close);
    return h("details", { class: "read" }, h("summary", {}, fills && riichi ? "可以当铳率看吗？可以" : fills ? "这是他听牌时的铳率，怎么读？" : q.mode === "four" ? "不能当铳率看，怎么读？" : "这个数怎么读？"), words.filter(Boolean).map(function (x) { return h("p", {}, x); }));
  }
  function showRanks() { roll(document.querySelector("#ask .ranks.alone"), "center"); }
  function ranksEl(q, item) {
    if (!item.chances || !item.a) return null;
    var list = item.chances.list, more = item.chances.more, fills = isLong(q), words = !isTiles(q.mode), name = CHANCE[q.mode], top = list[0][1], mine = item.passed ? [] : [].concat(item.mine), theirs = [].concat(item.a.machine), right = [].concat(item.a.right), told = {}, asks = Boolean(Y && item.why) && list.some(function (x) { return cluesOf(item, x[0]).length; }); /* 有依据可看的，才能点 */
    function gap(rank, i) { var say = !fills ? "" : !rank ? "没有机会的" : i < C.TOP ? "" : rank <= C.TOP ? "并列第 " + rank + " 的" : "排在后面的"; if (!say || told[say]) return null; told[say] = true; return h("li", { class: "gap" }, say); }
    function row(x, i) {
      var code = x[0], rank = x[2], yours = mine.indexOf(code) >= 0, hit = right.indexOf(code) >= 0;
      return [gap(rank, i), h("li", { class: "rank" + (yours ? " mine" : "") + (hit ? " hit" : "") + (asks ? " ask-why" : ""), on: asks ? { click: function () { showWhy(q, item, code); } } : null }, h("i", { style: "width:" + (top ? Math.round(1000 * x[1] / top) / 10 : 0) + "%" }), words && !fills ? null : h("small", {}, rank ? String(rank) : "–"),
        words ? h("span", { class: "face" }, q.mode === "who" ? relName(q, code) : textOf(q, code)[0]) : tile(code, "", cn(code)),
        h("span", { class: "tags" }, hit ? h("span", { class: "tag hit" }, name[2]) : null, yours ? h("span", { class: "tag" }, "您") : null, theirs.indexOf(code) >= 0 ? h("span", { class: "tag machine" }, "机器队") : null), h("b", {}, saidOf(x)))];
    }
    return h("div", { class: "ranks" + (fills || item.passed ? " alone" : " odds") }, fills ? h("h4", {}, name[0], h("small", {}, "机器队估的，从高到低" + (more || list.length > C.TOP ? "，前 " + C.TOP + " 个" : ""))) : h("small", {}, "机器队照场上的线索估：" + (q.mode === "ready" && !isSteps(q) ? "听了没有，各有多大机会" : name[0])),
      h("ol", {}, list.map(row)), asks && !shutWords(item) ? h("small", { class: "rest" }, "点一行，看它的依据。") : null, readEl(q, item), more ? h("small", { class: "rest" }, "另有 " + more + " " + (isTiles(q.mode) ? "种牌" : name[3]) + "也有机会，" + (more > 1 ? "都" : "") + "不比前 " + C.TOP + " 个大，没有列出来" + (optionsOf(q).length > more + list.filter(function (x) { return optionsOf(q).indexOf(x[0]) >= 0; }).length ? "；别的机会都是 0" : "") + "。") : null,
      q.mode === "multi" ? h("small", { class: "rest" }, "机器队挑的是平均得分最高的搭配：选中了得几分、选错了扣几分，合在一起算，不一定是最靠前的几张。") : null);
  }
  /* ---------- 依据 ---------- */
  /* 每个选项的百分比从哪来：先看它是哪一类，再一条一条加线索，每加一条都写真实对局里一模一样的出现过几次、中了几次。数由服务器给（答完才给），话由 arena-why.js 照题面说，这里只摆出来。
     最后一行是机器队。数出来的和机器队说的不是一回事：一个是数的，一个是它把整条牌河连起来读的，差得远的地方照实写 */
  /* 一类线索叫什么：一轮打完，数一数拉开差距的是哪几类 */
  var CLUES = { yaku: "这个役平常有多少", cls: "筋和牌的种类", kind: "牌的种类", left: "还剩几枚没见到", comb: "壁和剩余枚数", kan: "壁和剩余枚数", around: "壁和剩余枚数", broke: "旁边的牌他自己打过没有", broke2: "旁边的牌他自己打过没有", behind: "旁边的牌他自己打过没有", beside: "旁边的牌他自己打过没有", beyond: "旁边的牌他自己打过没有", same: "他自己打过它没有", decl: "宣言牌", cut1: "最后几张手切", cut2: "最后几张手切", kind1: "最后几张手切", kind2: "最后几张手切", suji: "筋是谁打出来的", suit: "这门花色他打过几张", lines: "没排除的筋还剩几条", good: "没排除的筋还剩几条", dora: "宝牌", shown: "宝牌", dleft: "宝牌", rleft: "宝牌", threw: "宝牌", turn: "他打了多少张", hons: "字牌他打过几张", honlast: "字牌他打过几张", span: "间四间", calls: "副露了几次、碰还是吃", pons: "副露了几次、碰还是吃", since: "什么时候副露的", begin: "什么时候副露的", hcut: "吃碰以后手切过几次", fan: "役从哪来", fit: "役从哪来", yk: "役从哪来", tri: "役从哪来", run: "役从哪来", base: "看得见的翻数", flush: "染手的迹象", incut: "染手的迹象", offlast: "染手的迹象", offmid: "染手的迹象", inlast: "染手的迹象", nsuit: "染手的迹象", honp: "染手的迹象", tsuit: "染手的迹象", col: "染手的迹象", pass: "他没和、没吃、没碰的牌", pass3: "他没和、没吃、没碰的牌", meld: "副露里用掉的牌", use: "副露里用掉的牌", after: "吃碰以后马上打的牌", still: "手切以后摸切了几张", mid: "三到七他打过几张", deal: "亲家还是子家", tile: "打的是什么牌", by: "几家打过它", early: "几家打过它", side: "几家打过它旁边的", two: "几家打过它旁边的", reach: "几家立直", mine: "您自己手里有几张" };
  function manyOf(n) { return n >= 100000 ? Math.round(n / 1000) / 10 + " 万次" : n + " 次"; }
  /* 出现几次、中了几次，写成几万的取过整。拿写出来的两个数一除，要和旁边的百分比对得上；对不上的就写全，不取整 */
  function countsOf(n, got, shown) {
    function kept(x) { return x >= 100000 ? 1000 * Math.round(x / 1000) : x; }
    return odd(kept(got) / kept(n)) === shown ? [manyOf(n), manyOf(got)] : [n + " 次", got + " 次"];
  }
  /* 数的是哪样的局面 */
  var WHERE = { ron_riichi: "对着立直家，这一类牌", ron_open: "对着听牌的副露家，这一类牌", hold_riichi: "看立直家的手牌，这一类牌", hold_open: "看副露家的手牌，这一类牌", ready: "打过八张以上的副露家，这一类", flush: "看着像染手的副露家，这一类", yaku: "这一类", price: "副露家荣和的时候，这一类", wall_riichi: "有一家立直的时候，这一类牌", wall_open: "没有人立直的时候，这一类牌" };
  function optionsOf(q) { return C.openOf(q); }
  /* 一步的 [线索, 出现几次, 各样结果几次…]，对这个选项来说中了几次。山存量看的是平均还有几枚在山里 */
  function gotIn(q, code, x) { return q.mode === "ready" ? x[2 + q.options.indexOf(code)] || 0 : q.mode === "flush" ? (code === "yes" ? x[3] || 0 : x[2]) : q.mode === "value" || q.mode === "valuefill" ? x[2 + Y.cellOf(q, code)] || 0 : q.mode === "who" ? x[2] : x[3] || 0; }
  function meanIn(x) { return x.slice(2).reduce(function (sum, n, i) { return sum + i * n; }, 0) / x[1]; }
  /* 打点数的是十四种常见的点数，别的（点数表里没有的、少见的，早先分四档的旧题）没有数过，就没有依据 */
  function uncounted(q, code) { return (q.mode === "value" || C.onDial(q.mode)) && Y.cellOf(q, code) < 0; }
  function factsOf(item, code) { var q = item.q, box = item.known = item.known || {}, key = Y.oneRow(q) ? "" : code; return box[key] || (box[key] = Y.facts(q, code)); }
  function cluesOf(item, code) {
    var q = item.q; if (uncounted(q, code)) return [];
    var list = item.why && item.why.steps[Y.oneRow(q) ? "" : code], order = Y.ORDER[Y.poolOf(q)], facts, wind = q.mode === "yaku" && code === "seat";
    if (!list) return [];
    facts = factsOf(item, code);
    function rate(x) { return q.mode === "wall" ? meanIn(x) : gotIn(q, code, x) / x[1]; }
    var few = Y.poolOf(q) === "hold_open" && meldsOf(q) > 2 && !list.some(function (x) { return order[x[0]] === "calls" || order[x[0]] === "pons"; });
    return list.map(function (x, i) {
      var name = order[x[0]], f = facts[name], first = !i && q.mode === "yaku", note = f.note;
      /* 前面已经说定那一张是吃碰以后马上打的，就不会再有平常的手切 */
      var fixed = list.slice(0, i).some(function (y) { var n = order[y[0]], l = facts[n].l; return (n === "since" && l === 0 && name !== "kind2") || (n === "hcut" && l === (name === "kind2" ? 1 : 0)); });
      if (fixed) note = note.replace("；平常的手切同样在这一档里", "");
      if (i === list.length - 1 && few) note += "这几条里没有数到他副露了 " + meldsOf(q) + " 次、手里只剩 " + (13 - 3 * meldsOf(q)) + " 张：真有的机会，平均比数出来的低得多。";
      /* 字牌：条数越少，听字牌的越多。多还是少，是和前面几条都一样的局面比，四条也可能算多的；这一步往哪边走，就照实说是算多还是算少 */
      if (name === "lines" && i) note = note.replace("数牌上能听的越少，听字牌的就越多。", rateSay(q, rate(x)) === rateSay(q, rate(list[i - 1])) ? "" : "和前面几条都一样的局面比，剩得算" + (rate(x) > rate(list[i - 1]) ? "少，听字牌的就多。" : "多，听字牌的就少。"));
      /* 两头他都和不了的筋（没有役，或者没有第二枚能打给他）：数的时候只看过没过、凑不凑得出来，照样算在里面 */
      var idle = isWaits(q) && f.list ? f.list.filter(function (t) { return ruled(item, C.TILES[t]) && ruled(item, C.TILES[t + 3]); }) : []; if (idle.length) note += idle.map(function (t) { return C.TILES[t][0] + "-" + cn(C.TILES[t + 3]); }).join("、") + " 两头他都和不了，数的时候照样算在里面。";
      return { name: name, say: first ? "没碰役牌的副露家听牌的时候，" + (code === "none" ? "一个役都没有、只是形式听牌的" : "带" + (wind ? "自风" : textOf(q, code)[0]) + "的") : f.say, on: f.on, note: note + (name === "cls" ? letPass(q, item, code, f.say) : ""), band: first && wind ? "连风也算自风" : f.band, x: x, n: x[1], got: gotIn(q, code, x), p: rate(x) };
    });
  }
  /* 筋是别家打过、他没和来的，开牌一看他真的听着那一张：没有役，或者他放过了 */
  function letPass(q, item, code, say) {
    var ron = item.a && isWaits(q) ? item.a.ron[String(q.target[0])] || [] : [], far = [-3, 3].map(function (d) { return Number(code[0]) + d + code[1]; }).filter(function (c) { return ron.indexOf(c) >= 0 && say.indexOf(cn(c) + " ") >= 0 && /他没和|立直以后/.test(say); });
    return far.length ? "开牌看得到：他听着 " + far.map(cn).join("、") + "，那时候没有和。" : "";
  }
  /* 几个里恰好一个是对的，怎么从单看每一个的数，算到写着的占几成。铳牌、手里有没有、听没听牌，几样可以同时有，所以不是加起来再除，比的是“只有这一个，别的都没有”；四个金额只会有一个，加起来除就行 */
  function onlyOne(q) { return { four: "照“只有这张是铳牌、另外三张都不是”来比", held: "照“他只有这一种、另外三种都没有”来比", who: "照“这一家听了、另一家没听”来比" }[q.mode] || "折成合起来 100%"; }
  function rateSay(q, p) { return q.mode === "wall" ? p.toFixed(1) + " 枚" : odd(p); }
  /* 中了，在这种题里怎么说 */
  function hitSay(q, code) { return { four: "打出去会铳的", single: "打出去会铳的", multi: "打出去会铳的", held: "他真有的", heldfill: "他真有的", yaku: "真有这个役的", who: "真的听牌的", ready: "真的是" + (q.mode === "ready" ? textOf(q, code)[0] : ""), flush: "是" + (code === "yes" ? "真的" : "假的"), value: "正好 " + code + " 点", valuefill: "正好 " + code + " 点" }[q.mode]; }
  function faceOf(q, code) { return q.mode === "who" ? h("span", {}, relName(q, code)) : isTiles(q.mode) ? tile(code, "", cn(code)) : h("span", {}, textOf(q, code)[0]); }
  function nameIn(q, code) { return q.mode === "who" ? relName(q, code) : isTiles(q.mode) ? (code === "7z" ? "红中" : cn(code)) : textOf(q, code)[0]; } /* 夹在话里的“中”会看成“中了” */
  /* 真假染手的两个选项叫“真的”“假的”，夹在话里要加引号，不然会当成平常说的“真的” */
  function quoted(q, code) { return q.mode === "flush" ? "“" + nameIn(q, code) + "”" : nameIn(q, code); }
  /* 说的是桌上哪几张牌，就把它们点亮 */
  function glow(list) { Array.prototype.forEach.call(document.querySelectorAll(".scene [data-ev]"), function (el) { el.classList.toggle("is-key", list.indexOf(Number(el.getAttribute("data-ev"))) >= 0); }); }
  /* 指着就亮，移开就回到点过的那条；点了的一直亮着，点别的才换。鼠标和手指一样 */
  function gleam(on) {
    function out() { glow(lit); }
    return { mouseenter: function () { glow(on); }, mouseleave: out, focus: function () { glow(on); }, blur: out, click: function (event) { if (event.target.closest(".to-table")) return; lit = on; told = { on: on, li: event.target.closest("li") }; glow(lit); lead(); } };
  }
  /* 说到的牌还没打出来：牌桌正停在前面某一步 */
  function early() { return told.on.some(function (ev) { return ev >= cursor; }); }
  /* 亮了也看不见：手机上牌桌在上面老远 */
  function away() { var scene = document.querySelector(".scene"), box = scene && scene.getBoundingClientRect ? scene.getBoundingClientRect() : null; return told.on.length > 0 && Boolean(box) && (box.bottom < 120 || box.top > window.innerHeight - 120); }
  /* 正看着的那条线索下面的按钮。照眼下的样子画：牌桌动了一步，写的步数跟着变；说到的牌已经在桌上了，就不用跳 */
  function lead() {
    Array.prototype.forEach.call(document.querySelectorAll("#ask .to-table"), function (el) { el.remove(); });
    if (!told) return;
    function button(words, click, cls) { told.li.append(h("button", { type: "button", class: "to-table" + (cls || ""), on: { click: click } }, words)); }
    if (early()) { button("牌桌停在第 " + cursor + " 步，后面的还没打出来。回到最后一步看", toTable); return; }
    if (away()) button("去上面的牌桌看 ↑", toTable);
    if (paused !== null) button("看完了，牌桌回到第 " + paused + " 步", resumeStep, " back");
  }
  /* 带到牌桌那里。真的跳了才记下原来停在第几步 */
  function toTable() {
    var li = told.li, far = away();
    if (early()) { paused = cursor; cursor = round.items[at].q.ev.length; }
    lit = told.on; drawTable(); lead();
    if (far) { roll(document.querySelector(".scene"), "start"); wayBack(li); }
  }
  /* 系统里关了动画的，直接到，不滚 */
  function calm() { return Boolean(window.matchMedia) && window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
  function roll(el, block) { if (el && el.scrollIntoView) el.scrollIntoView({ block: block, behavior: calm() ? "auto" : "smooth" }); }
  /* 从牌桌回到刚才点的那一条，一直浮在屏幕底下。自己翻回去了，或者放下了那条线索，就收起来 */
  function wayBack(li) {
    var old = $("wayBack"), button = h("button", { type: "button", id: "wayBack", class: "way-back", on: { click: function () { button.remove(); roll(li, "center"); } } }, "↓ 回到刚才那一条"), left = false;
    if (old) old.remove();
    $("play").append(button);
    button.check = function (settled) { var r = li.getBoundingClientRect(), seen = r.bottom > 0 && r.top < window.innerHeight; if (!seen) left = true; else if (left || settled) button.remove(); };
    setTimeout(function () { if ($("wayBack") === button) button.check(true); }, 1200); /* 滚完了，那一条还在屏幕上：用不着回去 */
  }
  window.addEventListener("scroll", function () { var button = $("wayBack"); if (button && button.check) button.check(); }, { passive: true });
  /* 他打过的第 j 张，是第几件事 */
  function cutAt(q, seat, j) { var n = -1, i; for (i = 0; i < q.ev.length; i += 1) if (q.ev[i][0] === "d" && q.ev[i][1] === seat) { n += 1; if (n === j) return i; } return -1; }
  /* 影响最大的几张：把他打过的一张换成没用的字牌（或者把手切当成摸切），让机器队里的一个读牌模型重读一遍，这个选项是几成。
     同一张牌写一行，照差多少排。只写换了会是多少，不写“推高”“压低”：换法不一样，同一张牌会一个高一个低，看着像打架 */
  function keysEl(q, item, code) {
    var seat = q.mode === "who" ? Number(code) : q.target[0], now = rowOf(item, code), by = {}, list;
    if (!now) return null;
    (item.why.keys[code] || []).forEach(function (x) { var to = odd(x[2]), gap = versus(to, saidOf(now)); if (to === saidOf(now)) return; /* 换掉以后写出来还是同一个数的，不列 */ (by[x[0]] = by[x[0]] || { cut: x[0], most: 0, ways: [] }).ways.push({ drawn: x[1], to: to, gap: gap }); by[x[0]].most = Math.max(by[x[0]].most, Math.abs(gap.d)); if (pullOf([[saidOf(now), to]]).side && Math.abs(gap.d) >= 1) by[x[0]].told = true; });
    list = Object.keys(by).map(function (k) { return by[k]; }).filter(function (x) { return x.told; }).sort(function (x, y) { return y.most - x.most; }); /* 差不到 3 个百分点、也不到一半的，等于没有影响，不列 */
    if (!list.length) return null;
    return h("div", { class: "keys" }, h("p", {}, (q.mode === "who" ? relName(q, code) : "他") + "打过的牌里，影响最大的" + (list.length > 1 ? "几张" : "一张"), h("small", {}, (list.length > 1 ? "一张一张换掉" : "换掉它") + "，让机器队里的一个读牌模型重读，看" + nameIn(q, code) + (q.mode === "who" ? "听牌" : "") + "的机会变成多少。现在是 " + saidOf(now))), h("ul", {}, list.map(function (x) {
      var at = cutAt(q, seat, x.cut), e = q.ev[at];
      return h("li", { tabindex: "0", on: gleam([at]) }, tile(e[2], e[3] ? "tsumogiri" : "", cn(e[2])), h("span", {}, "第 " + (x.cut + 1) + " 张，" + (e[3] ? "摸切" : "手切") + "。" + x.ways.sort(function (y, z) { return y.drawn - z.drawn; }).map(function (y) { return (y.drawn ? "牌不换，只当它是摸切" : "换成一张没用的字牌") + "，大约 " + y.to + tight("（" + (y.gap.d > 0 ? "高 " : "低 ") + y.gap.say + "）"); }).join("；") + "。"));
    })));
  }
  /* 您选的和机器队选的，差在哪。先摆两边各自的数：数出来的、机器队说的；再写两边数出来的各是怎么来的，两边一样地写。
     只写机器队那边升的、您那边降的，等于替机器队说话：数出来明明偏向您选的，也写不出来 */
  function countedOf(q, item) { return Y.shares(q, optionsOf(q), function (i) { var list = item.why.steps[Y.oneRow(q) ? "" : optionsOf(q)[i]]; return list && list[list.length - 1]; }, item.team, function (code) { return ruled(item, code); }); }
  function logit(p) { p = Math.min(0.999, Math.max(0.0005, p)); return Math.log(p / (1 - p)); }
  /* 一步把数往哪边拉，只照写出来的前后两个数看。list 是 [前, 后]，一对或者两对；side：1 是头一个，-1 是后一个，0 是看不出；d 是拉开了几个百分点；alike 是差得不少、可是分不出谁占便宜。
     两边一起涨、一起跌的，涨几个百分点、涨几倍，两样都要是它多：6% → 9% 和 19% → 29%，两边都涨了一半，谁也没有多占便宜。
     拉开不到 3 个百分点、也不到一半的，太小，不算 */
  function pullOf(list) {
    var n = list.map(function (x) { var from = sizeOf(x[0]), to = sizeOf(x[1]); return [to - from, Math.log((to + 0.5) / (from + 0.5))]; }), two = n.length > 1, d = round1(n[0][0] - (two ? n[1][0] : 0)), r = n[0][1] - (two ? n[1][1] : 0), alike = two && n[0][0] * n[1][0] > 0;
    var even = alike && (d * r <= 0 || Math.abs(r) < 0.1), small = Math.abs(d) <= NEAR && Math.abs(r) < 0.4;
    return { d: Math.abs(d), alike: even && Math.abs(d) > NEAR, side: !d || even || small ? 0 : d > 0 ? 1 : -1 };
  }
  /* 话说得比数的那一档窄的，把那一档也写出来：涨跌是那一档的，不只是这一句的 */
  function full(c) { return c.say + (c.band ? "（同一档：" + c.band + "）" : ""); }
  /* 数出来的数是怎么来的：从几成起步，涨跌最大的两条是什么。两个选项各挑各的线索来数，一条接一条加，用到的不一定是同几条，所以不拿来一条对一条地比，也不说哪一条对谁有利：
     两边一样的事，一边数了、一边没有数；同一件事，一边在前面那条里已经涨过一回。照实写各自怎么来的就够了 */
  function pathOf(item, code) {
    var list = cluesOf(item, code), moves = list.map(function (c, i) { var z = i ? [odd(list[i - 1].p), odd(c.p)] : null; return { at: i, z: z, d: z ? Math.abs(sizeOf(z[1]) - sizeOf(z[0])) : 0, say: full(c) }; }).filter(function (x) { return x.d > 0; });
    return { start: odd(list[0].p) + "：" + (isTiles(item.q.mode) ? list[0].band || list[0].say : full(list[0])), more: moves.length > 2, top: moves.sort(function (x, y) { return y.d - x.d || x.at - y.at; }).slice(0, 2).sort(function (x, y) { return x.at - y.at; }) };
  }
  /* 两个选项数出来各是多少，差多少。main 是一轮打完归类用的：哪一条把数往机器队那边拉得最多。两边归在同一档的不算，那是两边一样的事；整手牌只数一次的几种、读手役，同一件事落在不同的答案上，算 */
  function gapOf(item, a, b) {
    var q = item.q, x = cluesOf(item, a), y = cluesOf(item, b), all, open = optionsOf(q), ra, rb, far, one = Y.oneRow(q), met = {}, main = null;
    if (!x.length || !y.length) return null;
    all = countedOf(q, item); ra = all[open.indexOf(a)] || 0; rb = all[open.indexOf(b)] || 0; far = versus(odd(ra), odd(rb));
    function pair(list, i) { return [odd(list[i - 1].p), odd(list[i].p)]; }
    function level(code, c) { var f = factsOf(item, code)[c.name]; return f ? f.l : -1; }
    function pull(list, c, flip) { var p = pullOf(list); if ((flip ? -p.side : p.side) > 0 && (one || q.mode === "yaku" || level(a, c) !== level(b, c)) && (!main || p.d > main.d)) main = { d: p.d, name: c.name }; }
    if (q.mode !== "wall") { /* 山存量的每一步是还剩几枚，不是几成，只比最后的数 */
      pull([[odd(y[0].p), odd(x[0].p)]], x[0]);
      x.forEach(function (c, i) { var j; if (!i) return; j = one ? i : y.findIndex(function (z, n) { return n && z.name === c.name; }); if (j > 0) met[j] = true; pull(j > 0 ? [pair(x, i), pair(y, j)] : [pair(x, i)], c); });
      if (!one) y.forEach(function (c, i) { if (i && !met[i]) pull([pair(y, i)], c, true); });
    }
    return { a: ra, b: rb, ends: [x, y].map(function (list) { var p = list[list.length - 1].p; return q.mode === "wall" ? p.toFixed(2) + " 枚" : odd(p); }), all: all, lean: far.near ? 0 : far.d > 0 ? 1 : -1, apart: far, main: main };
  }
  /* 表里两行，各写一句，各照自己那一行的两个数说。只比了这两个，写明；几个选项里数出来最大的是别的，也写出来 */
  function gapEl(q, item) {
    var mine = item.passed || q.mode === "multi" ? null : item.mine, theirs = item.a.machine, open = optionsOf(q), g, far, third, most, how = { single: "", heldfill: "", yaku: "", ready: "照这种题调过", flush: "照这种题调过", who: "两个合起来 100%", valuefill: "所有点数合起来 100%" }[q.mode]; if (how === undefined) how = "四个合起来 100%";
    if (!mine || mine === theirs || item.dead.length || whyNot(q, item, mine) || !cluesOf(item, mine).length || !cluesOf(item, theirs).length) return null;
    g = gapOf(item, theirs, mine); if (!g) return null;
    far = shortfall(item);
    /* 另外的选项里，数出来最大的。单项填空的榜没有列全，只说列出来的里 */
    third = open.length < 3 ? null : open.filter(function (code, i) { return code !== mine && code !== theirs && cluesOf(item, code).length && !whyNot(q, item, code) && sizeOf(odd(g.all[i])) >= Math.max(sizeOf(odd(g.a)), sizeOf(odd(g.b))); }).sort(function (x, y) { return g.all[open.indexOf(y)] - g.all[open.indexOf(x)]; })[0];
    if (third) { most = odd(g.all[open.indexOf(third)]); third = (["single", "heldfill", "yaku"].indexOf(q.mode) >= 0 ? "列出来的里，" : "") + (sizeOf(most) > Math.max(sizeOf(odd(g.a)), sizeOf(odd(g.b))) ? "数出来最大的是另外的 " + nameIn(q, third) + "，" + most : "另外的 " + nameIn(q, third) + " 数出来一样大，也是 " + most) + "。"; }
    var paths = (q.mode === "wall" ? [] : q.mode === "flush" ? ["yes"] : [mine, theirs]).map(function (code) { return [code, pathOf(item, code)]; }); /* 真的、假的加起来总是 100%，写一边就够了 */
    var counted = !g.lean ? "数出来的差不多，只差 " + g.apart.say : "数出来的偏向" + (g.lean > 0 ? " " + quoted(q, theirs) : "您选的 " + quoted(q, mine)) + "，高 " + g.apart.say, also = g.lean ? "" : "也";
    var team = tied(item) ? "机器队觉得一样大，选哪一个都是最好的" : item.odds.top ? "机器队" + also + "觉得差不多，您选的还高 " + far.say : far.near ? "机器队" + also + "觉得差不多，" + quoted(q, theirs) + " 只高 " + far.say : "机器队" + (g.lean > 0 ? "也" : "") + "偏向 " + quoted(q, theirs) + "，高 " + far.say + (g.lean < 0 ? "，和数出来的相反" : "");
    return h("div", { class: "gap-of" }, h("b", {}, "您选的 " + nameIn(q, mine) + "，机器队选的 " + nameIn(q, theirs)),
      h("table", { class: "versus" }, h("thead", {}, h("tr", {}, ["", nameIn(q, mine), nameIn(q, theirs)].map(function (x) { return h("th", { scope: "col" }, x); }))), h("tbody", {}, [["数出来的" + (how ? "（" + how + "）" : ""), odd(g.b), odd(g.a)], ["机器队估的", mineSaid(item), bestSaid(item)]].map(function (x) { return h("tr", {}, h("th", { scope: "row" }, x[0]), h("td", {}, x[1]), h("td", {}, x[2])); }))),
      h("p", {}, tight((open.length > 2 ? "只比这两个，" : "") + counted + "；" + team + "。") + (third || "")),
      paths.map(function (x) { return h("div", { class: "pull" }, h("b", {}, tight(quoted(q, x[0]) + " 是怎么数出来的")), h("ul", {}, h("li", {}, "起步 " + x[1].start), x[1].top.map(function (y) { return h("li", {}, y.z.join(" → ") + "：" + y.say); }))); }),
      h("small", {}, endsSay(q, g, theirs, mine, how, paths.some(function (x) { return x[1].more; }))));
  }
  /* 线索是怎么数的，列了哪几条，全部加完是多少。写着的数不是表里那个数的，说清楚怎么变过去的 */
  function endsSay(q, g, theirs, mine, how, more) {
    var ends = quoted(q, mine) + " " + g.ends[1] + "，" + quoted(q, theirs) + " " + g.ends[0];
    if (q.mode === "wall") return "数到最后，平均还有几枚在山里（连王牌）：" + ends + "。上面的机会，是照剩几枚各有几次算的，不只看平均。";
    return (q.mode === "flush" ? "线索" : Y.oneRow(q) ? "两边数的是同几条线索，各看各的结果，" : "两个选项各挑各的线索来数，用到的不一定是同几条，") + "一条接一条加" + (more ? "；这里" + (q.mode === "flush" ? "只" : "各") + "列涨跌最大的两条，全的在下面，点选项看" : "") + "。全部加完，" + (g.ends[0] === odd(g.a) && g.ends[1] === odd(g.b) ? "就是上面的数。" : ends + "；" + (/调过/.test(how) ? "再照这种题调一调" : "再" + onlyOne(q)) + "，就是上面的数。");
  }
  /* 一点读：为什么选这几张。每一张值多少分：去掉它，平均少得几分；再多选一张，反而少得几分 */
  function pickedEl(q, item) {
    var worth = item.why && item.why.worth;
    if (q.mode !== "multi" || !worth) return null;
    var all = item.odds ? item.odds.best : worth.all;
    function lose(x) { return Math.round(10 * (tenths(all) - tenths(x[2]))) / 10; } /* x[2] 是去掉它、或者加上它以后平均得几分：两边都取整了再减，和“您这样选少了几分”是同一个数 */
    function less(d) { return d < 0.1 ? "只少不到 0.1 分" : "少 " + d.toFixed(1) + " 分"; }
    var next = worth.next, list = [].concat(item.a.machine);
    return h("div", { class: "gap-of" }, h("b", {}, "机器队为什么选这 " + list.length + " 张"), h("p", {}, (list.length > 1 ? list.map(cn).join("、") + " 合起来" : "只选 " + cn(list[0])) + "，平均得 " + getsOf(all, true) + "。"), worth.each.length < 2 ? null : h("ul", { class: "worth" }, worth.each.map(function (x) { return h("li", {}, tile(x[0], "", cn(x[0])), "去掉它，平均" + less(lose(x))); })),
      next ? h("p", { class: "next" }, "再加一张，最好的是 ", tile(next[0], "", cn(next[0])), next[1] < 0 ? "，平均差不多一样，还能多不到 0.1 分。" : lose(next) < 0.1 ? "，平均差不多一样，" + less(0) + "，所以停在这里。" : "，平均也要" + less(lose(next)) + "，所以停在这里。") : null);
  }
  function showWhy(q, item, code, stay) { var el; if (!$("groundsBox")) return; item.look = code; letDown(); el = groundsEl(q, item); fill("groundsBox", [el]); if (!stay) roll(el, "start"); }
  /* 答题的时候不许查表。依据跟着答案来，看完去答下一题，前面几题的依据就收起来：桌上还有一题没答，翻回去只看得到题和答案。
     刷新以后服务器也不再给（later），打完这一轮才给。别的网页里正打着一轮的，这边翻旧题也一样 */
  function shutWords(item) {
    var top = round.items[round.top];
    if (!item.chances || !(item.why || item.later)) return "";
    if (elsewhere || (round.over && item.later)) return "您有一轮正在打，依据先收起来，打完那一轮再看。";
    if (round.over) return "";
    return top && !top.done && round.items[at] === item ? "桌上还有一题没答，依据先收起来。答完那一题，或者打完这一轮再看。" : item.later ? "打完这一轮再看依据。" : "";
  }
  function groundsEl(q, item) {
    var shut = shutWords(item);
    if (Y && shut) return h("section", { class: "grounds shut" }, h("h4", {}, "依据"), h("p", { class: "muted-line" }, shut));
    if (!Y || !item.why || !item.chances) return null;
    var mine = item.passed ? [] : [].concat(item.mine), theirs = [].concat(item.a.machine), right = [].concat(item.a.right), rows = item.chances.list.map(function (x) { return x[0]; }).filter(function (code) { return cluesOf(item, code).length; });
    if (!rows.length) return null;
    /* 先摆机器队选的、您选的、真正的答案，再摆别的，照机会从高到低 */
    var first = theirs.concat(mine, right).filter(function (code, i, list) { return rows.indexOf(code) >= 0 && list.indexOf(code) === i; }), codes = first.concat(rows.filter(function (code) { return first.indexOf(code) < 0; })), look = codes.indexOf(item.look) >= 0 ? item.look : codes[0], clues = cluesOf(item, look), now = rowOf(item, look), wall = q.mode === "wall";
    var top = Math.max.apply(null, clues.map(function (c) { return c.p; }).concat(wall || !now || C.openOf(q).length === 4 && q.mode !== "ready" && q.mode !== "value" ? [] : now[1])), said = countedOf(q, item), counted = said[optionsOf(q).indexOf(look)], folded = ["four", "held", "who", "wall", "value"].indexOf(q.mode) >= 0;
    function row(c, i) {
      var before = i ? clues[i - 1].p : null, up = before !== null && c.p > before, same = before !== null && rateSay(q, c.p) === rateSay(q, before), times = wall ? [manyOf(c.n)] : countsOf(c.n, c.got, rateSay(q, c.p));
      return h("li", { class: "clue", tabindex: "0", on: gleam(c.on) }, h("span", { class: "say" }, c.say), h("b", {}, before === null || same ? null : [h("small", {}, wall ? before.toFixed(1) : rateSay(q, before)), h("em", { class: up ? "up" : "down" }, "→")], rateSay(q, c.p)), h("div", { class: "bar" }, h("i", { style: "width:" + Math.max(1, Math.round(100 * c.p / (top || 1))) + "%" })),
        h("small", {}, (i ? "加上这一条，同一档" : "真实对局里，" + WHERE[Y.poolOf(q)]) + (c.band ? "（" + c.band + "）" : "") + (i ? "的有 " : "一共 ") + times[0] + "，" + (wall ? "平均还有 " + c.p.toFixed(2) + " 枚在山里（连王牌）" : hitSay(q, look) + " " + times[1])), c.note ? h("small", { class: "but" }, c.note) : null);
    }
    var last = clues[clues.length - 1], p = now ? now[1] : 0, perhaps = "它可能看出了别的，也可能看走了眼。", no = whyNot(q, item, look), lost = q.mode === "valuefill" ? 1 - Y.cellsOf(q).reduce(function (sum, x, i) { return sum + (ruled(item, String(x)) ? 0 : last.x[2 + i] || 0); }, 0) / last.n : 0, team = "机器队" + (item.team < C.TEAM ? "（旧版）" : "");
    /* 高、低、差不多，拿机器队说的和“占几成”比；没有写“占几成”的，和最后一条线索那个数比 */
    var refolded = folded || q.mode === "ready" || q.mode === "flush" || (lost > 0.005 && !no), gap = now ? versus(saidOf(now), refolded || !last ? odd(counted) : odd(last.p)) : null, keys = keysEl(q, item, look);
    return h("section", { class: "grounds" }, h("h4", {}, "依据", h("small", {}, "一步一步，到真实对局里去数")), ruledEl(q, item), gapEl(q, item), pickedEl(q, item),
      mine.filter(function (code) { return uncounted(q, code); }).map(function (code) { return h("p", { class: "uncounted" }, "数的是十四种常见的点数，您填的 " + code + " 点，" + (C.PRICES.indexOf(code) < 0 ? "点数表里没有" : !Y.legal(q, code) ? "那是" + (q.target[0] === q.oya ? "子家" : "亲家") + "的点数，他是" + (q.target[0] === q.oya ? "亲家" : "子家") : Number(code) >= (q.target[0] === q.oya ? 48000 : 32000) ? "那是役满，役满的不出题" : "太少见，不在里面") + "，所以没有它的依据。"); }),
      h("div", { class: "looks", role: "group", "aria-label": "看哪个选项的依据" }, codes.map(function (code) {
        var tags = [theirs.indexOf(code) >= 0 ? "机器队" : "", mine.indexOf(code) >= 0 ? "您" : "", right.indexOf(code) >= 0 ? CHANCE[q.mode][2] : ""].filter(Boolean);
        return h("button", { type: "button", class: "look" + (code === look ? " is-on" : ""), "aria-pressed": String(code === look), on: { click: function () { showWhy(q, item, code, true); } } }, faceOf(q, code), h("b", {}, saidOf(rowOf(item, code))), tags.length ? h("small", {}, tags.join("·")) : null);
      })),
      h("ol", { class: "clues" }, clues.map(row)),
      h("div", { class: "team-says" }, folded ? h("p", {}, q.mode === "wall" ? "四种里剩得最多的只有一种。照数出来的枚数，算每一种剩得最多的机会，折成 100%，" + nameIn(q, look) + "占 " + odd(counted) + "。" : (q.mode === "who" ? "两家里恰好一家听牌" : q.mode === "value" ? "四个金额里恰好一个是对的" : q.mode === "held" ? "四种里恰好一种在他手里" : "四张里恰好一张是铳牌") + "：数出来的，" + onlyOne(q) + "，" + nameIn(q, look) + "占 " + odd(counted) + "。") : q.mode === "ready" ? h("p", {}, "这种题里，听牌、一向听、两向听、三向听以上各占 " + Y.mixOf(item.team).map(percent).join("、") + "；牌桌上打过八张以上的副露家，不分副露几次、打到第几张，平均是 " + Y.NATURE.map(pct1).join("、") + "。照这个调过来，" + nameIn(q, look) + "占 " + odd(counted) + "。") : q.mode === "flush" ? h("p", {}, "真实对局里数出来，" + quoted(q, look) + "是 " + odd(last.p) + "。这种题专挑真假难分的，要照这种题的真结果调一调，调完" + quoted(q, look) + "占 " + odd(counted) + "。") : lost > 0.005 && !no ? h("p", {}, "去掉照牌理不可能的点数，剩下的折成 100%，" + nameIn(q, look) + "占 " + odd(counted) + "。") : null,
        h("p", { class: "final" }, h("span", {}, team + "把整条牌河连起来看"), h("b", {}, now ? saidOf(now) : "")), h("small", {}, !now ? "" : no ? "照牌理就不可能：" + no + "。" + (p > 0 ? unseen(item) + "。" : last && last.got ? "上面数到的，是同一档的别的手牌，他这一手配不出来。" : "") : gap.near ? "和数出来的差不多。" : counted <= 0 ? "数到最后的 " + manyOf(last.n) + "里一次都没有，机器队却说有 " + saidOf(now) + "：" + perhaps : p <= 0 ? "机器队说不可能。" : tight("比数出来的" + (gap.d > 0 ? "高 " : "低 ") + gap.say + "：") + perhaps)),
      keys, howRead(q, q.mode === "who" ? Number(look) : q.target[0], Boolean(keys)));
  }
  /* 这张表怎么看：这一题用不上的不写 */
  function howRead(q, seat, keys) {
    var wall = q.mode === "wall", waits = isWaits(q), taken = !wall && q.ev.some(function (e) { return (e[0] === "c" || e[0] === "p") && (q.mode === "who" ? q.target.indexOf(e[4]) >= 0 : e[4] === seat); });
    return h("details", { class: "read" }, h("summary", {}, "这张表怎么看？"), [
      "先看您点的这个选项属于哪一类，再一条一条加线索。每加一条，就去真实对局里数：到这一步为止，每条线索都和这一题在同一档的，出现过几次，" + (wall ? "平均还有几枚在山里" : "中了几次") + "。右边是从几" + (wall ? "枚变到几枚" : "成变到几成") + "。点一条线索，桌上和它有关的牌会亮起来" + (taken ? "；他被别家吃碰走的，亮的是副露里横着的那张，数他打过几张、是第几张的时候也算" : "") + "。" + (q.sit === "riichi" && !wall ? "立直家打过什么，只看到宣言牌：以后是摸到什么打什么，看不出手牌，" + (waits ? "只拿来算现物、筋和没见到的枚数，不当别的线索。" : "只拿来数没见到的枚数，不当别的线索。") : ""),
      "“同一档”是归了类的，不是样样都和眼前一样。括号里写的，就是这一档收了哪些，比如“6 张以上”；换一门花色的、左右对称的都算一样，比如 3万 和 3索、7万" + "。" + (waits ? "“打出去会铳”，说的是假如这时候把它打给他。" : ""),
      "先加平均下来最分得出高下的；剩下的分不出多少，或者次数太少数不准，就不加了。每一步涨跌多少，看的是前面几条都定了以后，不是这条线索单独值多少。",
      "两个选项谁高谁低，比的都是写出来的数：差 3 个百分点以内，叫差不多。",
      waits ? "筋过没过这样算：" + (q.sit === "riichi" ? "他自己打过的、立直以后别家打过他没和的，都算过了；别家在他立直以前打过的不算，那时候他的手牌还在变。" : "他自己打过的、他最后一次手切或者吃碰以后别家打过他没和的，都算过了；在那以前别家打过的不算，那时候他的手牌还在变。" + ["", "", "别家打过、他没和的，只是大体上算：他要是只靠断幺，别家打出一、九，他就和不了。", "别家打过、他没和的，只是大体上算：他没碰役牌，断幺也做不成，那时候不一定有役，没有役就和不了。"][Y.standing(q)]) + "没排除的筋，数的是一共有几条，不看问的这张在不在上面。" : "",
      Y.poolOf(q) === "hold_open" ? "他手里还剩几张牌，要看副露了几次。有的选项数到了这一条，有的没有：没有数到的，他副露得越多，真有的机会就比数出来的越低。" : "",
      "数的都是别的对局，不是这一题，也不看机器队怎么说。所以机器队那一行和上面可以对不上：对得上，说明机器队看重的大概也就是这几条；差得远，可能是机器队还看出了别的，也可能是它看走了眼。",
      keys ? "换掉一张牌会变成多少，是估的：只动他打过的那一张，别的不动，让一个读牌模型重读一遍，看机会差多少，再折到机器队的数上。它和上面数出来的是两回事，看法可以不一样。" : "",
    ].filter(Boolean).map(function (words) { return h("p", {}, words); }));
  }
  /* 几成：一到九 */
  function share(n) { return "一两三四五六七八九"[n - 1]; }
  /* 为什么加分、扣分：拿这一题的数字说。两份叫什么，和上面写着的“选得好不好”“真中没中”一样 */
  function whyEl(q, item) {
    if (!item.odds || !item.chances || item.counted === false) return null;
    var multi = q.mode === "multi", full = item.points >= C.fullOf(q.mode), hit = item.points > 0, best = isBest(item), n = item.ladder ? item.ladder.ledger.n : 0, tiles = isWaits(q), lines = [], low = "“选得好不好”这一份看的就是差多少，差得越多越低", split = item.ladder && item.ladder.split, nil = split && !split[0] ? "“选得好不好”这一份加了不到 1 分，写成 ±0。" : "", what = multi ? "选了平均得分最高的搭配" : "选了机会最大的", mine, top, far;
    var part = "“真中没中”那一份" + (multi && hit ? "按" + share(item.points) + "成算" : "照没中算") + "。";
    if (!split) lines.push("一题的分有两份：选得好不好，真中没中。"); /* 翻旧战绩的时候，上面没有写着两份各几分 */
    if (best && full) lines.push(what + "，又" + (multi ? "全" : "") + "中了，两份都拿满。" + nil);
    else if (full) lines.push((multi ? "全中了" : "中了") + "，就按选得最好算，两份都拿满。" + nil);
    else if (best) lines.push(what + "，“选得好不好”这一份拿满；" + (hit ? "10 分里得了 " + item.points + " 分，" : "没中，") + part);
    else {
      mine = mineSaid(item); top = bestSaid(item); far = shortfall(item);
      lines.push(tight(multi ? "机器队估的，最好的搭配平均能得 " + top + "，您这样选平均 " + mine + "，差 " + far.say : mine === top ? "机器队估的，最大的和您选的都写着 " + top + "，差 " + far.say : "机器队估的，最大的有 " + top + "，您选的 " + mine + "，差 " + far.say) + "。" + low + (multi && hit ? "；这次 10 分里得了 " + item.points + " 分，差的这些只扣" + share(10 - item.points) + "成" : "") + "。");
      lines.push((multi && hit ? "10 分里得了 " + item.points + " 分，" : "没中，") + part + (item.gain < 0 && split && split[0] >= 0 ? "扣的分都在这一份上。" : ""));
      if (tiles && !multi && item.dead.length) lines.push("现物、同巡刚过的、四枚都在桌面上的、怎么配都和不了的牌，机会都是 0，选哪一张都一样。");
      else if (tiles && !hit && hardly(item)) lines.push("能选，不等于有机会：他没打过的牌，机器队也可能估得很低，扣的分就和选现物差不多。");
    }
    lines.push("同一种题里，最大的那个机会越高，选得好和选得不好，分就差得越多。");
    if (n && n < 100) lines.push("您才答了 " + n + " 题，一题动得还多；答得越多，一题动得越少。");
    return h("div", { class: "why" }, h("h5", {}, item.gain < 0 ? "为什么扣分" : item.gain > 0 ? "为什么加分" : "为什么没有动分"), h("ul", {}, lines.map(function (words) { return h("li", {}, words); })), h("small", {}, "更多例子在大厅的“规则”里。"));
  }
  function ladderEl(q, item) {
    var hit = item.points > 0, theirs = item.machine > 0;
    if (!C.scored(q.mode)) return h("div", { class: "ladder plain" + (hit && !theirs ? " beat" : "") }, h("span", {}, item.passed ? "这题 pass 了" : (hit ? (theirs ? "两边都对了" : "您对了，机器队没对") : theirs ? "机器队对了，您没对" : "两边都没对") + (streak() > 2 ? "　连对 " + streak() + " 题" : ""), round.passes && !round.over && item.counted !== undefined && hit ? h("em", { class: "earn" }, "多 1 次 pass") : null), h("small", {}, "新玩法先不计积分，只算这一轮的胜负。"));
    if (item.passed) return h("div", { class: "ladder still" }, h("b", {}, signed(item.gain)), h("span", {}, "pass 的题，按您自己的水平打折算"));
    return h("div", { class: "ladder " + (item.gain > 0 ? "up" : item.gain < 0 ? "down" : "still") + (item.points > item.machine ? " beat" : "") }, h("b", {}, signed(item.gain)),
      h("span", {}, shortOf(q, item) + (item.counted !== false ? "" : item.out ? "。这题已经停用，不动分" : "。这题别人见过，不动分") + (streak() > 2 ? "　连对 " + streak() + " 题" : ""), round.passes && !round.over && item.counted !== undefined && C.earnsPass(q.mode, item.points) ? h("em", { class: "earn" }, "多 1 次 pass") : null));
  }
  /* 解释的头一段，这一题的分是怎么来的：您选的和最好的各有多大机会，两份各动几分，为什么，两张榜上现在多少分 */
  function scoreEl(q, item) {
    if (!C.scored(q.mode) || item.passed || !item.odds || !item.chances) return null;
    var now = item.ladder, gap = (item.points - item.machine) / (q.mode === "multi" ? C.FULL : 1), lead = now && now.ledger.lead;
    function part(name, x) { return h("span", {}, name, h("b", { class: x > 0 ? "up" : x < 0 ? "down" : "" }, signed(x))); }
    return h("section", { class: "score-of" }, h("h4", {}, "这一题的分", labelMark()), h("p", { class: "judge" }, judgeOf(q, item) + "。"), q.mode === "multi" ? h("p", { class: "work" }, workOf(item.mine, item.a.right) + "。") : null,
      oddsEl(q, item),
      now && now.split && item.counted !== false ? h("div", { class: "split2" }, part("选得好不好 ", now.split[0]), part("真中没中 ", now.split[1])) : null,
      whyEl(q, item),
      now ? h("div", { class: "notes" }, now.own ? h("small", { class: "solo" }, "单项榜 · " + kindName(q.mode), now.own.need.n ? "：" + needWords(now.own.need) + "上榜" : [" " + points(now.own.points) + " 分", h("em", { class: now.own.gain > 0 ? "up" : now.own.gain < 0 ? "down" : "" }, signed(now.own.gain))]) : null, /* 单项分只算这一种题，和总榜的是两个数。没上榜的先不写分：题太少，一题能动两三百 */
        h("small", {}, "总榜 " + points(now.points) + " 分", item.counted === false ? null : h("em", { class: item.gain > 0 ? "up" : item.gain < 0 ? "down" : "" }, signed(item.gain)), "　" + placeOf(now) + (round.over ? behind(now) : ""), now.moved ? h("em", { class: now.moved > 0 ? "up" : "down" }, (now.moved > 0 ? "↑" : "↓") + Math.abs(now.moved)) : null),
        !round.over || item.counted === false ? null : h("small", {}, "总账：这题" + (Math.abs(gap) < 0.05 ? "和机器队打平" : (gap > 0 ? "您赢" : "机器队赢") + (Math.abs(gap) > 0.95 ? "" : " " + Math.round(10 * Math.abs(gap)) / 10 + " 题")) + "，现在" + (Math.abs(lead) < 0.05 ? "不分上下" : (lead > 0 ? "您领先 " : "机器队领先 ") + Math.abs(lead) + " 题"))) : null);
  }
  /* 照牌理不可能的（item.chances.none）：出题的时候把他的手牌一副一副配过，怎么配都配不出来。说得出是哪一条道理的，说那一条 */
  function ruled(item, code) { return Boolean(item.chances && item.chances.none && item.chances.none.indexOf(code) >= 0); }
  function rangeOf(q, item) { return Y.cellsOf(q).map(String).filter(function (x) { return !ruled(item, x) && !Y.cannot(q, x); }).map(Number); }
  function whyNot(q, item, code) {
    var say = Y ? Y.cannot(q, code) : "", live, money = q.mode === "value" || q.mode === "valuefill", how = "照他的副露和看得见的牌，怎么配手牌";
    if (say || !Y || !ruled(item, code) || (money && Y.cellOf(q, code) < 0)) return say;
    if (money) { live = rangeOf(q, item); return Number(code) > live[live.length - 1] ? how + "，最多也只到 " + live[live.length - 1] + " 点" : Number(code) < live[0] ? how + "，最少也要 " + live[0] + " 点" : how + "，翻数和符都凑不出正好 " + code + " 点"; }
    return isWaits(q) ? deadWhy(q, code) : isTiles(q.mode) ? allSeen(q, code) : how + "都做不成";
  }
  /* 他手里有没有这种牌，和他打没打过没有关系：打过的照样可能还有。不可能，只因为四枚都看得见了，说清楚各在哪里 */
  function allSeen(q, code) {
    var s = tableAt(q, q.ev.length), mine = countIn(s.hand.concat(s.drawn || []), code), river = countIn(s.river.reduce(function (list, row) { return list.concat(row.filter(function (d) { return !d.called; }).map(function (d) { return d.t; })); }, []), code), calls = countIn(s.melds.reduce(function (list, row) { return row.reduce(function (all, m) { return all.concat(m.used, m.tile); }, list); }, []), code), sign = countIn(s.dora, code);
    return "四枚都看得见了：" + [["牌河里", river], ["副露里", calls], ["您手里", mine], ["指示牌", sign]].filter(function (x) { return x[1]; }).map(function (x) { return x[0] + " " + x[1] + " 枚"; }).join("、") + "，他手里不可能有";
  }
  /* 依据的最前面：先照牌理排除，排除掉的是算得死的，不用读；剩下的才要读 */
  function ruledEl(q, item) {
    var none = item.chances.none, live, gaps, list, say, by, full;
    if (!Y || !none || !none.length) return null;
    if (q.mode === "valuefill") {
      live = rangeOf(q, item); gaps = Y.cellsOf(q).filter(function (x) { return x > live[0] && x < live[live.length - 1] && live.indexOf(x) < 0; });
      say = "把他可能拿着的手牌全部列出来，这张打给他，最少 " + live[0] + " 点，最多 " + live[live.length - 1] + " 点" + (gaps.length ? "；常见的点数里，中间凑不出 " + gaps.join("、") + " 点" : "") + "。役满的不出题，没有算。";
    } else if (q.mode === "yaku") { list = none.map(function (code) { return textOf(q, code)[0]; }); say = "摆出来的役里，怎么配手牌都做不成的有 " + list.length + " 种：" + list.join("、") + "。役满的不出题，没有算。"; }
    else if (q.mode === "ready") say = "他副露了三组，手里只剩四张，最多差两步，不会是三向听以上。";
    else if (isWaits(q)) {
      list = none.filter(function (code) { return deadWhy(q, code).indexOf("怎么配") === 0; }); if (!list.length) return null;
      gaps = none.filter(function (code) { return deadWhy(q, code).indexOf("这一巡") === 0; }); full = none.some(function (code) { return deadWhy(q, code).indexOf("四枚") === 0; }); by = {}; list.forEach(function (code) { var why = Y.deadSay(q, code); (by[why] = by[why] || []).push(code); });
      say = "现物，" + (gaps.length ? "同巡刚过的（" + gaps.map(cn).join("、") + "），" : "") + (full ? "四枚都在桌面上的，" : "") + "这些以外还有 " + list.length + " 种牌他怎么配手牌都和不了：" + Object.keys(by).map(function (why) { return by[why].map(cn).join("、") + "（" + (by[why].length > 1 && why.indexOf("只剩") === 0 ? "各" : "") + why + "）"; }).join("；") + "。";
    }
    else return null;
    return h("p", { class: "ruled" }, h("b", {}, "先照牌理排除"), say + "这些是算得死的，剩下的才要读。");
  }
  /* 选到了不可能铳的牌：开牌以后说清楚为什么不可能 */
  function deadWhy(q, code) {
    var seat = q.target[0], same = function (t) { return (t[0] === "0" ? "5" + t[1] : t) === code; }, cutFrom = function (from) { return from >= 0 && q.ev.slice(from).some(function (e) { return e[0] === "d" && same(e[2]); }); }, reach = -1, last = -1;
    q.ev.forEach(function (e, i) { if (e[1] === seat && e[0] === "r") reach = i; if (e[1] === seat && e[0] === "d") last = i; });
    return q.ev.some(function (e) { return e[0] === "d" && e[1] === seat && same(e[2]); }) ? "他自己打过，是现物" : cutFrom(reach) ? "立直以后有人打过，是现物" : cutFrom(last) ? "这一巡刚有人打过，他没荣和" : unseenOf(q, code) < 1 && (!Y || Y.board(q).own[Y.k34(code)] < 1) ? "四枚都在桌面上了" : "怎么配手牌他都和不了这张：" + (Y ? Y.deadSay(q, code) : "听它的搭子凑不出来");
  }
  /* 两件事分开说，各说一句：照机器队估的，这一选比最好的差多少，照写出来的数说，不说“不小”“小得多”；这一次谁中了。机器队估得小的，也只说是它估的：真中了的时候，不能还说几乎没有机会 */
  function resultSay(q, item) {
    var me = C.earnsPass(q.mode, item.points), it = C.earnsPass(q.mode, item.machine);
    return me && it ? "您和机器队都中了" : me ? "您中了，机器队没中" : it ? "机器队中了，您没中" : "您和机器队都没中";
  }
  function judgeOf(q, item) {
    var multi = q.mode === "multi", hit = C.earnsPass(q.mode, item.points), far, yours, got = item.points === C.FULL ? "全中了" : item.points > 0 ? "这次 10 分里得了 " + item.points + " 分" : "这次没得分", end = "。" + resultSay(q, item); /* 平均得几分是照满分 10 分写的，这次得的也照 10 分写：综合里一题算 1 分，混着写就看不懂 */
    if (!item.grade) return hit ? "答对了" : "答错了";
    if (Y && !multi && !hit && !item.dead.length && whyNot(q, item, item.mine)) return whyNot(q, item, item.mine) + (item.odds && !item.odds.none ? "。照牌理就不可能，" + unseen(item) : "，照牌理就不可能，机会是 0") + end;
    if (item.dead.length) return (multi ? "白选了 " + item.dead.length + " 张：" : "") + item.dead.slice(0, 3).map(function (code) { return cn(code) + "：" + deadWhy(q, code); }).join("。") + (item.dead.length > 3 ? "……" : "") + (multi ? "。" + got : "，机会是 0" + end);
    if (JSON.stringify(item.mine) === JSON.stringify(item.a.machine)) return multi ? "和机器队选得一样，平均得分最高。" + got : "和机器队选得一样，机会最大。" + (hit ? "都中了" : "都没中");
    if (multi && item.odds.none) return (item.odds.whole ? "选得太多：不管他听什么，选错的扣完都不剩分" : "这样选能中的听法太少见，机器队没有单独估，只知道机会很小") + "。" + got;
    far = shortfall(item);
    if (multi) return tight("照机器队估的，" + (tied(item) ? "和它的选法平均得分一样高" : item.odds.top ? "平均比它的选法还多 " + far.say : far.near ? "和最好的选法差不多，平均只少 " + far.say : "平均比最好的选法少 " + far.say)) + "。" + got + (!round.over ? "" : item.points > item.machine ? "，比机器队多" : item.points < item.machine ? "，比机器队少" : "，和机器队一样");
    yours = "您选的 " + quoted(q, item.mine);
    if (item.odds.top) return tight("照机器队估的，" + yours + (tied(item) ? " 和它选的机会一样大" : " 比它选的机会还大 " + far.say)) + end;
    if (hardly(item) && !far.near) return tight(yours + "，" + barely(item)) + end;
    return tight("照机器队估的，" + yours + (far.near ? " 和机会最大的差不多，只低 " : " 比机会最大的低 ") + far.say) + end;
  }
  /* 答完马上看到的那一句，越短越好。最后总说一声这次中没中 */
  function shortOf(q, item) {
    var hit = C.earnsPass(q.mode, item.points), dead = item.dead.length, why, far, end = q.mode === "multi" ? (item.points === C.FULL ? "，全中了" : item.points ? "，10 分里得 " + item.points + " 分" : "，没中") : hit ? "，中了" : "，没中";
    if (!item.grade) return hit ? "答对了" : "答错了";
    if (dead && q.mode !== "multi") { why = deadWhy(q, item.dead[0]); return /现物/.test(why) ? "您选的是现物" : /^四枚/.test(why) ? "四枚都在桌面上了" : "这张他和不了"; }
    if (dead) return "白选了 " + dead + " 张和不了的牌" + end;
    if (Y && !hit && whyNot(q, item, item.mine)) return "照牌理就不可能";
    far = isBest(item) ? null : shortfall(item);
    if (q.mode === "multi") return (!far ? "选得最好" : far.near ? "和最好的选法差不多" : tight("平均比最好的选法少 " + far.say)) + end;
    return (!far ? "选了机会最大的" : far.near ? "和机会最大的差不多" : hardly(item) ? "您选的，" + barely(item) : tight("您选的比机会最大的低 " + far.say)) + end;
  }
  /* 从这一题往回数，连着答对几题（pass 掉的跳过） */
  function streak() { var n = 0, i; for (i = at; i >= 0; i -= 1) { if (round.items[i].passed) continue; if (!C.earnsPass(round.items[i].q.mode, round.items[i].points)) break; n += 1; } return n; }
  /* 名次只在人里面排，机器队不参加。不满 FEW 题的照样上榜，先不排名次，写还差几题（more） */
  function placeOf(x) { return x.rank ? "人类队第 " + x.rank + " 名" : x.more ? "再答 " + x.more + " 题就排名次" : ""; }
  /* 分只和人比：离榜首差多少。第 1 名自己就是榜首，不用再说 */
  function behind(x) { return !x.rank || x.best === null || x.best === undefined ? "" : "，离榜首 " + points(Math.max(1, x.best - x.points)) + " 分"; }
  /* 总账：从第一题起和机器队一题一题比。绳子上的结在中间是还看不出，拉到头才算分出来 */
  function ledgerEl(x) {
    var words = !x.n ? "还没有开始比。" : x.better === "you" ? "到现在，是您读得更准。" : x.better === "machine" ? "到现在，是机器队读得更准。" : "还分不出谁更准。";
    var lead = "两边都答了的有 " + points(x.n) + " 题，" + (Math.abs(x.lead) < 0.05 ? "不分上下。" : "您" + (x.lead > 0 ? "领先 " : "落后 ") + Math.abs(x.lead) + " 题。") + (x.passed ? "您没有作答的 " + points(x.passed) + " 题另外记：按您的水平打折，比机器队平均该得的" + (Math.abs(x.paid) < 0.05 ? "少不到 0.1 题。" : "少 " + Math.abs(x.paid) + " 题。") : "");
    var why = x.better === "you" ? "要是两边其实一样准，碰巧领先到这个地步的机会不到 1%。后来要是被追平，牌子会摘下来。" : x.better === "machine" ? "要是两边其实一样准，碰巧落后到这个地步的机会不到 1%。后面打得好，还能翻过来。" : (Math.abs(x.lead) < 1.5 * Math.sqrt(0.4 * x.n) ? "这点差距，碰运气也常有" : "苗头偏向" + (x.lead > 0 ? "您" : "机器队") + "，还不能排除是运气") + (x.n < 100 ? "；至少比满 100 题才判。" : "。") + (x.beaten ? "比到第 " + x.beaten + " 题的时候判过您更准，后来被追上，牌子先摘下来了。" : "");
    return h("section", { class: "panel ledger " + (x.better || "open") }, h("h3", {}, "总账", h("small", {}, "从第一题起，一题一题和机器队比，不能重来")),
      h("div", { class: "rope" }, h("b", {}, "机器队更准"), h("div", { class: "track" }, h("i", { style: "left:" + (50 + 50 * x.pull) + "%" })), h("b", {}, "您更准")),
      h("p", {}, h("strong", {}, words), x.n ? lead + why : ""));
  }
  /* 答完以后先只给答案：对没对，他听什么、手里是什么，动几分，旁边就是“下一题”。为什么、依据、每个选项的机会，全在“看解释”里：想看的点开，不想看的直接下一题。
     点开还是收着，记在这台设备上 */
  var MORE = "arena-more", moreOpen = load(MORE, false) === true;
  function toggleMore() {
    var box = $("more"), button = $("moreBtn"); moreOpen = !moreOpen; keep(MORE, moreOpen);
    if (box) box.hidden = !moreOpen;
    if (button) { button.textContent = moreOpen ? "收起解释" : "看解释"; button.setAttribute("aria-expanded", String(moreOpen)); }
    if (!moreOpen) { letDown(); bring(); } else if (box && box.getBoundingClientRect && box.getBoundingClientRect().top > window.innerHeight - 230) slide(box.getBoundingClientRect().top - 12); /* 解释露不出几行的（手机），滚到它的开头 */
  }
  function slide(top) { if (window.scrollBy && Math.abs(top) > 4) window.scrollBy({ top: top, behavior: calm() ? "auto" : "smooth" }); }
  /* 手机上牌桌占了一屏，答案在下面：答完自己滚到刚好看全答案和“下一题”的地方，牌桌能留多少留多少 */
  function bring() {
    var box = $("ask"), more = $("more"), bar = document.querySelector("#ask .actions.after"), all, end;
    if (!box || !bar || !box.getBoundingClientRect || !window.innerHeight) return;
    all = box.getBoundingClientRect(); end = moreOpen && more && !more.hidden ? more.getBoundingClientRect().top + bar.getBoundingClientRect().height : all.bottom;
    if (end + 8 > window.innerHeight) slide(Math.min(end + 8 - window.innerHeight, all.top - 8)); else if (all.top < 0) slide(all.top - 8);
  }
  function drawAsk() {
    letDown();
    var item = round.items[at], q = item.q, a = item.a, words = headline(q), seats, brief, more = [];
    var list = [h("div", { class: "marks" }, h("span", { class: "mark room" }, roomName(q.room)), labelMark(), h("span", { class: "mark" }, THEMES[C.cellOf(q.mode).theme].name), h("span", { class: "mark" }, FORMS[C.cellOf(q.mode).form][0]), !C.scored(q.mode) ? h("span", { class: "mark old", title: "新玩法还没有评分，先只算这一轮的胜负" }, "先不计积分") : item.old ? h("span", { class: "mark old", title: item.out ? "这题已经停用。这一轮的比分照算，只是不动分" : "这一种的新题出完了。别人见过的题照样能打，只是不动分" }, item.out ? "停用的题，不动分" : "旧题，不动分") : null,
      LOOK && item.done && round.asked[at] ? h("span", { class: "mark" }, "用时 " + round.asked[at].seconds + " 秒") : null, LOOK && item.done && round.asked[at] ? h("span", { class: "mark code" }, round.asked[at].id) : null), h("h2", {}, words[0])];
    if (!item.done && words[1]) list.push(h("p", { class: "hint" }, words[1]));
    if (LOOK && !item.done) { list.push(h("div", { inert: true, class: "his" }, answerArea(q, a, item)), h("p", { class: "held" }, "您还没有答这一题。", h("span", { id: "thinking" }))); fill("ask", list).classList.toggle("answered", false); LOOK.think(round.issuedAt); return; }
    if (item.done && !a) list.push(h("p", { class: "held" }, "这一题您 pass 了。没作答的题，打完这一轮再给看答案。"));
    else list = list.concat(answerArea(q, a, item) || []);
    if (a) {
      list.push(h("div", { class: "verdict" }, verdictEl("您", q, a, item.points, item.mine, item.passed), verdictEl("机器队" + (item.team < C.TEAM ? "（旧版）" : ""), q, a, item.machine, a.machine, isDropped(at), !round.over)), ladderEl(q, item));
      /* 他的手牌也是答案：读山存量要看三家，谁听牌要看两家，没说到的那几家放在解释里 */
      seats = q.mode === "wall" ? [1, 2, 3].map(function (rel) { return (q.me + rel) % 4; }) : q.target; brief = seats.filter(function (seat) { return q.mode !== "wall" && (q.mode !== "who" || String(seat) === String(a.right)); });
      list = list.concat(factEl(q, a, item), brief.map(function (seat) { return openedEl(q, a, seat); }));
      more = [scoreEl(q, item), seats.filter(function (seat) { return brief.indexOf(seat) < 0; }).map(function (seat) { return openedEl(q, a, seat); }), groundsEl(q, item), isLong(q) || item.passed ? ranksEl(q, item) : null];
      if (more.some(function (x) { return Array.isArray(x) ? x.length : x; })) list.push(h("div", { class: "more", id: "more", hidden: !moreOpen }, more[0], more[1], h("div", { id: "groundsBox" }, more[2]), more[3])); else more = [];
    }
    if (item.done) {
      list.push(h("div", { class: "actions after" + (more.length ? "" : " only") }, more.length ? h("button", { type: "button", class: "ghost-btn more-btn", id: "moreBtn", "aria-expanded": String(moreOpen), "aria-controls": "more", on: { click: toggleMore } }, moreOpen ? "收起解释" : "看解释") : null,
        LOOK && !round.over && at === round.items.length - 1 ? h("p", { class: "held" }, "您还没有翻开下一题。") : h("button", { type: "button", class: "primary-btn go", disabled: dealing, on: { click: next } }, dealing ? "正在发牌…" : at < round.items.length - 1 || !round.over ? "下一题 →" : "看结果 →")));
    } else {
      list.push(h("div", { class: "actions" + (round.passes ? "" : " only") },
        h("button", { type: "button", class: "primary-btn go", disabled: !chosen || busy, on: { click: submit } }, goText()),
        round.passes ? h("button", { type: "button", class: "ghost-btn pass-btn", disabled: !round.passesLeft || busy, on: { click: pass } }, "pass", h("small", {}, "剩 " + round.passesLeft + " 次")) : null));
    }
    list.push(h("p", { class: "message", id: "askMessage" }, note));
    fill("ask", list).classList.toggle("answered", Boolean(item.done)); gate();
  }
  function view(i) {
    at = i; round.top = Math.max(round.top || 0, i); blank(); paused = null; lit = []; cursor = round.items[i].q.ev.length;
    screen("play"); drawDuel(); drawTable(); drawAsk();
  }
  function itemOf(x) { return { q: x.question, a: x.truth, mine: x.answer, points: x.points, machine: x.machinePoints, passed: x.passed, gain: x.gain, counted: x.counted, out: x.out, expected: x.expected, grade: x.grade, odds: x.odds, chances: x.chances, why: x.why, later: x.later, team: x.team || 1, dead: x.dead || [], done: true }; }
  /* 服务器说这一轮现在是什么样，页面就照着摆 */
  function adopt(r) {
    return { roundId: r.roundId, mode: r.mode, modes: r.modes, sits: r.sits, rooms: r.rooms, passes: r.passes, total: r.total, seal: r.seal, passesLeft: r.passesLeft, standing: r.standing, gain: r.gain, fair: r.fair, forfeit: r.forfeit, over: Boolean(r.opened), opened: r.opened, result: r.result, late: Boolean(r.late), endedAt: r.endedAt,
      items: r.closed.map(itemOf).concat(r.question ? [{ q: r.question, old: !r.counts, out: r.out }] : []) }; /* 没有下一题的，是他看完解释还没往下翻 */
  }
  /* 答完一题，服务器只给这一题的答案。下一题要等他点“下一题”才发：看解释的时候走开的，后面那一题他没有见过，不该算他答错。
     pass 的没有东西要看，下一题跟着来 */
  function settle(r, seq) {
    if (r.over) { keep("arena-busy", { id: round.roundId, on: false }); var shown = round.items.map(function (item) { return JSON.stringify(item.q); }); round = adopt(r.over); round.after = r; round.shown = shown; badge(r.player); if (round.items[seq]) round.items[seq].ladder = r.ladder; return; }
    round.items[seq] = itemOf(Object.assign({}, r, { question: round.items[seq].q, out: r.faulty }));
    round.items[seq].ladder = r.ladder; round.gain += r.gain;
    round.standing = r.standing; round.passesLeft = r.passesLeft; if (r.question) add(r);
  }
  function add(r) { round.items.push({ q: r.question, old: !r.counts, out: r.out }); }
  function send(call, body) {
    var seq = at; /* 回话来的时候，按发出去的那一题记，不管眼前看的是哪一题 */
    busy = true; drawAsk();
    return call(Object.assign({ roundId: round.roundId, seq: seq }, body)).then(function (r) { busy = false; settle(r, seq); return r; }, function (error) { busy = false; if (!ranOut(error)) { note = error.message; drawAsk(); } throw error; });
  }
  /* 时间到了：直接摆出这一轮的结果，不让他对着一道已经不算的题 */
  function ranOut(error) {
    if (!error.late) return false;
    keep("arena-busy", { id: error.late, on: false }); keep("arena-late", error.late);
    reopen(error.late, "lobby", lobby); return true;
  }
  /* 翻开打完的一轮。from：从哪儿来的，看完回哪儿去 */
  function reopen(id, from, lost) { return api.round(id).then(function (r) { round = adopt(r.over); cameFrom = from; finish(); }, lost); }
  function submit() {
    if (!chosen || busy || lostNow().length) return;
    send(api.answer, { answer: chosen, hold: true }).then(function () { blank(); note = ""; paused = null; cursor = round.items[at].q.ev.length; drawDuel(); drawTable(); drawAsk(); bring(); }, function () { /* 已经写在页面上 */ });
  }
  function pass() {
    if (!round.passesLeft || busy || round.items[at].done || lostNow().length) return;
    var before = round.standing.dropped;
    send(api.pass, {}).then(function () {
      var gone = round.standing.dropped.filter(function (seq) { return before.indexOf(seq) < 0; })[0];
      note = "已 pass" + (C.scored(round.items[at].q.mode) ? "（" + signed(round.items[at].gain) + " 分）" : "") + "。机器队也 pass 掉了它最没把握的第 " + (gone + 1) + " 题。pass 掉的题打完可以回去看。";
      view(at + 1);
    }, function () { /* 已经写在页面上 */ });
  }
  function next() {
    note = "";
    if (at < round.items.length - 1) view(at + 1); else if (round.over) finish(); else if (!LOOK) deal();
  }
  var dealing = false;
  function deal() {
    if (busy) return;
    busy = dealing = true; drawAsk();
    api.next({ roundId: round.roundId, seq: round.items.length }).then(function (r) { busy = dealing = false; add(r); view(round.items.length - 1); }, function (error) { busy = dealing = false; if (!ranOut(error)) { note = error.message; drawAsk(); } });
  }
  /* 从大厅接着打：重新问服务器要这一轮。别的网页、别的设备也许已经往下打了，时间也许已经到了；看完解释没有往下翻的，这时候才发下一题 */
  function takeUp(left) {
    if (busy) return;
    if (!api.next || (left.waiting === undefined && left.question)) { resume(left); return; }
    busy = true;
    api.next({ roundId: left.roundId, whole: true }).then(function (r) { busy = false; resume(r); }, function (error) { busy = false; if (!ranOut(error)) lobby().then(function () { drawLive(status.unfinished, false, error.message); }); });
  }
  function resume(r, words) {
    note = words || ""; round = adopt(r); cameFrom = "lobby"; keep("arena-busy", { id: r.roundId, on: true });
    var kept = load("arena-seal", null); if (!kept || kept.id !== r.roundId) keep("arena-seal", { id: r.roundId, seal: r.seal }); /* 开擂时收到的封条，打完拿它来比 */
    view(round.items.length - 1);
  }
  /* 开擂前先问一句：开始以后换不了题，也换不了玩法 */
  var pending = null;
  function askReady(what) {
    if (busy) return;
    pending = Object.assign({}, what); drawReady(); pad();
    $("ready").hidden = false; if ($("readyYes").focus) $("readyYes").focus();
    api.status().then(function (r) { status.unused = r.unused; if (pending) drawReady(); }, function () { /* 用上次的数 */ });
  }
  /* 综合的一轮里大约有几题算积分：照一圈的配比算 */
  function paidIn(what) {
    var all = 0, paid = 0;
    C.turnsOf(modesOf(what), what.sits).forEach(function (x) { all += x.times; if (C.scored(x.kinds[0].split("|")[0])) paid += x.times; });
    return Math.round(what.size * paid / all);
  }
  /* 放着不打也算输：放多久就判负，由服务器说。答一题、pass 一题、翻开下一题，都从头再算 */
  function idleWords() { return status.idleHours ? "一轮放着 " + status.idleHours + " 小时不动，算超时，自动判负。" : ""; }
  var LEFT_OPEN = "认输、超时的时候，桌上没答的那一题按答错扣分。";
  /* 到点的时刻写出来，不写“还剩几小时”：页面开着不动，“还剩”就不准了 */
  function clockOf(iso) { var d = new Date(iso); return d.getMonth() + 1 + " 月 " + d.getDate() + " 日 " + d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0"); }
  function drawReady() {
    $("readyIdle").textContent = idleWords() + LEFT_OPEN;
    var what = pending, modes = modesOf(what), plain = isPlain(what), mixed = !plain && modes.some(function (mode) { return !C.scored(mode) && stocked(mode); }), fresh = freshOf(what), every = fresh >= what.size + (what.passes ? C.sparesFor(what.size) : 0), counts = every ? "每题都算分" : fresh >= what.size ? "新题只剩 " + points(fresh) + " 道，pass 用多了会轮到旧题，旧题不动分" : "只剩 " + points(fresh) + " 道新题算分，其余是旧题：照样能打，不动分";
    var forms = C.FORMS.filter(function (form) { return modes.some(function (mode) { return stocked(mode) && C.cellOf(mode).form === form; }); });
    $("readyList").replaceChildren.apply($("readyList"), [["玩法", THEMES[C.themeOf(modes)].name + "，" + what.size + " 题"], ["题型", forms.map(function (form) { return FORMS[form][0]; }).join("、")], ["对手", what.sits.map(function (sit) { return SITS[sit]; }).join("、")], ["牌桌", what.rooms.map(roomName).join("、")], ["pass", what.passes ? "先送 " + C.passesFor(what.size) + " 次，每答对一题多 1 次" : "每题必答"], ["算分", plain ? "先不计积分，只算这一轮的胜负。作答都留着，评分做好以后再算" : (mixed ? "约 " + paidIn(what) + " 题算积分，其余是新玩法，先只算胜负" + (every ? "" : "。" + counts) : counts) + "。看机会，不只看对错：选得离最好的越近，扣得越少"]].reduce(function (list, x) { return list.concat(h("dt", {}, x[0]), h("dd", {}, x[1])); }, []));
  }
  function closeReady(go) { var what = pending; pending = null; $("ready").hidden = true; if (go && what) start(what); else pad(); }
  function start(what) {
    if (busy) return;
    busy = true; $("lobbyMessage").textContent = "";
    api.start({ all: true, knows: C.KNOWS, mode: modesOf(what).length === 1 ? modesOf(what)[0] : "mix", modes: modesOf(what), sits: what.sits, rooms: what.rooms, size: what.size, passes: what.passes }).then( /* knows：这个页面画得出第几版的题；all、mode 是给旧服务器看的 */function (r) { busy = false; resume(r, r.resumed ? "您有一轮没打完，先把它打完。" : ""); }, function (error) { busy = false; var words = error.message; lobby().then(function () { $("lobbyMessage").textContent = words; }); });
  }

  /* ---------- 结果 ---------- */
  /* 封条：用答题时页面上摆出来的那些题面，自己重算一遍 */
  function sealHolds() {
    var used = round.opened.filter(Array.isArray), kept = load("arena-seal", null);
    if (kept && kept.id === round.roundId && kept.seal !== round.seal) return false; /* 和开擂时收到的不是同一串 */
    return C.sealOf(C.sha256, round.opened.map(function (x) { return Array.isArray(x) ? C.leaf(C.sha256, x[0], x[1], x[2], x[3]) : x; })) === round.seal
      && used.length === round.items.length && used.every(function (x, i) { var item = round.items[i]; return x[0] === C.sha256(round.shown ? round.shown[i] : JSON.stringify(item.q)) && JSON.stringify(x[1]) === JSON.stringify(C.machineAnswer(item)); });
  }
  function kindsOf(what) { return C.kindsOf(modesOf(what), what.sits); }
  /* 没人见过的新题还有几道 */
  function freshOf(what) { var n = 0; kindsOf(what).forEach(function (kind) { what.rooms.forEach(function (room) { n += status.unused[kind + "|" + room] || 0; }); }); return n; }
  /* 一点读说平均每题几分，综合说得分率（一点读得几成算几成），别的玩法说答对几成 */
  function show(mode, value) { return mode === "multi" ? value.toFixed(1) + " 分" : Math.round(100 * value) + "%"; }
  function did(mode, value) { return (mode === "multi" ? "平均每题 " : mode === "mix" ? "得分率 " : "答对 ") + show(mode, value); }
  function nameOf(what) { return labelled(what.rooms.map(roomName).join("、") + " · " + what.sits.map(function (sit) { return SITS[sit]; }).join("、") + " · " + roundName(what)); }
  function points(n) { return String(n); } /* 中文不加千位分隔符 */
  function percent(x) { return Math.round(100 * x) + "%"; }
  /* 这一轮一共动了几分，现在是多少 */
  function scoreLine() {
    var after = round.after, me = after && after.player, x = after && after.fight;
    if (isPlain(round)) return h("p", { class: "gain" }, h("b", {}, "先不计积分，只算胜负"), x ? "　" + THEMES[C.themeOf(modesOf(round))].name + "您打了 " + x.rounds + " 轮：" + x.won + " 胜 " + x.drawn + " 平 " + x.lost + " 负" : "");
    return h("p", { class: "gain" }, h("b", { class: round.gain > 0 ? "up" : round.gain < 0 ? "down" : "" }, "总榜这一轮 " + signed(round.gain) + " 分"),
      me ? "　现在 " + points(me.points) + " 分（上下 " + points(me.spread) + "）" + (me.rank ? "，" + placeOf(me) + "（共 " + points(after.placed) + " 人）" + behind(me) : me.more ? "，" + placeOf(me) : "") : null, modeLine(after));
  }
  /* 单打一个玩法的一轮，打完再写它的几种题在单项榜上第几 */
  function modeLine(after) {
    var modes = modesOf(round), list = !after || !after.modes || C.themeOf(modes) === "mix" ? [] : after.modes.filter(function (x) { return modes.indexOf(x.mode) >= 0 && (x.listed || x.need.n); });
    return list.map(function (x) { return h("small", { class: "in-mode" }, "单项榜 · " + kindName(x.mode) + "：" + (x.rank ? points(x.alone) + " 分，第 " + x.rank + " 名（共 " + points(x.placed) + " 人）" : x.need.n ? untilWords(x.need, "就上榜") : points(x.alone) + " 分，" + untilWords(x.due, "就排名次"))); });
  }
  /* 离上单项榜、离排名次还差几题。分立直、副露的，两样都要答 */
  function needWords(need) {
    var a = need.sides[0], b = need.sides[1], sum = need.sides.reduce(function (n, x) { return n + x[1]; }, 0), each = b && a[1] === b[1] ? "立直、副露各" : "", list = need.sides.map(function (x) { return SITS[x[0]] + " " + x[1] + " 题"; }).join("、");
    return !a ? "再答 " + need.n + " 题" : sum < need.n ? "再答 " + need.n + " 题，其中" + (each ? each + "至少 " + a[1] + " 题" : need.sides.map(function (x) { return SITS[x[0]] + "至少 " + x[1] + " 题"; }).join("、")) : "再答" + (each ? each + " " + a[1] + " 题" : list);
  }
  function untilWords(need, what) { var words = needWords(need); return words + (words.indexOf("其中") >= 0 ? "，" : "") + what; }
  /* 只打过立直或者只打过副露的，写明是哪一样 */
  function onlyOf(sides) { var has = Object.keys(sides).filter(function (sit) { return sides[sit]; }); return Object.keys(sides).length > 1 && has.length === 1 ? SITS[has[0]] : ""; }
  /* 新玩法没有评分，只说真的对了几题：两边都答了的，一题一题比 */
  function bothLine() {
    var list = round.items.filter(function (item, i) { return !item.passed && !isDropped(i); });
    function n(mine, theirs) { return list.filter(function (item) { return Boolean(item.points) === mine && Boolean(item.machine) === theirs; }).length; }
    return h("p", { class: "muted-line" }, list.length ? "两边都答了的 " + list.length + " 题：都对 " + n(true, true) + "，只有您对 " + n(true, false) + "，只有机器队对 " + n(false, true) + "，都没对 " + n(false, false) + "。" : "没有两边都答了的题。");
  }
  /* ---------- 线索表 ---------- */
  /* 有一轮没打完就不给看：靠查表才会的不算会。给不给由服务器说了算，这里不存 */
  function clues() {
    screen("clues"); $("clues").replaceChildren(h("p", { class: "empty" }, "正在载入…"));
    return api.clues().then(function (r) { if ($("clues").classList.contains("is-active")) (r.locked ? shutClues : drawClues)(r.locked || r.table); }, failed("clues"));
  }
  function shutClues(who) {
    if (who === "new") { $("clues").replaceChildren(h("section", { class: "panel shut-clues" }, h("h3", {}, "过一分钟再看线索表"), h("p", {}, "这个网络上有人正在打一轮，稍等一下就能看。"), h("button", { type: "button", class: "primary-btn", on: { click: clues } }, "再试一次"))); return; }
    $("clues").replaceChildren(h("section", { class: "panel shut-clues" }, h("h3", {}, "打完这一轮再看线索表"),
      h("p", {}, who === "you" ? "您有一轮没打完，打完就能看。" : "这台设备上有一轮没打完，打完就能看。"),
      who === "you" ? h("button", { type: "button", class: "primary-btn", on: { click: lobby } }, "回去接着打 →") : null));
  }
  /* 每条线索平均值多少：数是从真实局面里数出来的，由服务器给，这里只摆出来，一个数都不写死 */
  function drawClues(K) {
    function pc(x) { return x.toFixed(1) + "%"; }
    function group(where) { return where === "数牌" ? "数牌" : where === "一、九" || where === "四、六" || where === "役牌" ? where : where + "的牌".slice(where === "筋牌" ? 2 : 0); }
    function strength(x) { return Math.abs(Math.log((x.on + 0.1) / (100.1 - x.on)) - Math.log((x.off + 0.1) / (100.1 - x.off))); }
    function row(x) {
      var top = Math.max(x.on, x.off), up = x.on > x.off;
      function bar(word, value, cls) { return h("div", { class: "pair " + cls }, h("span", {}, word), h("div", { class: "bar" }, h("i", { style: "width:" + Math.max(1, Math.round(100 * value / top)) + "%" })), h("b", {}, pc(value))); }
      return h("li", {}, h("p", {}, h("small", {}, group(x.where)), x.name, h("em", { class: up ? "up" : "down" }, (up ? "高 " : "低 ") + Math.abs(x.on - x.off).toFixed(1) + " 个百分点"), x.than ? h("small", { class: "than" }, "和" + x.than.replace(/的$/, "") + "的比") : null), bar("有", x.on, up ? "up" : "down"), bar("没有", x.off, ""));
    }
    /* 三档各自一框，一眼分得开。头一档要记，第二档有空再记，第三档影响较小，收起来放在最后；影响小，不是没有用。
       档按对数几率差多少分：0.4 以上，大约是少四成、多一半起；0.12 以下，差不到一成 */
    var TIERS = [["big", "差别大，先记这几条", 0.4], ["mid", "差别小一些，有空再记", 0.12], ["none", "影响较小，先看别的线索", 0]];
    function side(key, title) {
      var all = K[key].clues.slice().sort(function (a, b) { return strength(b) - strength(a); }), parts = TIERS.map(function (t, i) { return all.filter(function (x) { return strength(x) >= t[2] && (!i || strength(x) < TIERS[i - 1][2]); }); });
      return h("section", { class: "panel tiers" }, h("h3", {}, title, h("small", {}, "一共 " + all.length + " 条，先记头 " + parts[0].length + " 条就行")), TIERS.map(function (t, i) {
        var list = parts[i], head = [h("b", {}, t[1]), h("em", {}, list.length + " 条")], body = h("ol", { class: "clue-list" }, list.map(row));
        return !list.length ? null : i < 2 ? h("div", { class: "tier " + t[0] }, h("h4", {}, head), body) : h("details", { class: "tier " + t[0] }, h("summary", {}, head, h("u", {}, "点开看")), h("p", { class: "muted-line" }, "影响小，不是没有用：别的线索分不出高下的时候，再拿它们来比。"), body);
      }));
    }
    function table(head, rows, cls) { return h("div", { class: "table-box" }, h("table", { class: "clue-table " + (cls || "") }, h("thead", {}, h("tr", {}, head.map(function (word) { return h("th", { scope: "col" }, word); }))), h("tbody", {}, rows.map(function (cells) { return h("tr", {}, cells.map(function (x, i) { return i ? h("td", {}, x) : h("th", { scope: "row" }, x); })); })))); }
    var T = K.tenpai, calls = ["副露 1 次", "副露 2 次", "副露 3 次以上"];
    $("clues").replaceChildren(
      h("section", { class: "panel" }, h("h3", {}, "一张牌怎么读", h("small", {}, "答完一题点“看解释”，“依据”里写的就是这几步")), h("ol", { class: "steps-list" }, [
        ["先看它是哪一类。", "无筋、半筋还是筋牌，靠中间还是靠边。这是起步的数。"],
        ["再数没排除的筋还剩几条。", "以 1、4 万为例：两头都没有过，2、3 万也都还有没见到的，就是一条没排除的筋。大体上，没排除的越少，剩下的越危险。"],
        ["“过了”从什么时候算起。", "他自己打过的，都算过了。别家打过、他没和的：立直家从立直以后算，立直以前别家打过的不算，和没打过的差不多一样危险；副露家从他最后一次手切或者吃碰以后算。副露全是二到八的多半做断幺，一、九打出来他多半没有役、和不了，所以一、九过了，不等于他不听那条筋。"],
        ["然后看他早先打过什么。", "早先打过 5，后来又手切过的，4、6 被嵌张听到的就很少了，两面平均变化不大；隔四格的 1、9 反而更危险。"],
        ["最后看宣言牌、宝牌、副露。", "这几样有的管用，有的没有传说的那么灵，下面都有数。"],
      ].map(function (x) { return h("li", {}, h("b", {}, x[0]), x[1]); })),
        h("p", { class: "muted-line" }, "下面的数，全是从真实对局里数出来的，数的是出题以外的对局：立直家数了 " + Math.round(K.riichi.n / 10000) + " 万张牌，听了牌的副露家数了 " + Math.round(K.open.n / 10000) + " 万张牌。局面和出的题一样：立直家连宣言牌在内手切满五张，副露家打过满八张、没有人立直。立直家打过什么，只数到宣言牌为止，以后是摸到什么打什么，看不出手牌。数的都是打给这一家的铳率，现物不算在内。这里只说会不会铳；该不该打，还要看他的打点、场况和您自己的手牌。")),
      h("section", { class: "panel" }, h("h3", {}, "第一步：它是哪一类"), table(["", "立直家", "听了牌的副露家"], K.riichi.base.map(function (x, i) { return [x.group === "字牌" ? x.name : x.group + "的" + x.name, pc(x.rate), pc(K.open.base[i].rate)]; }).map(function (x) { x[0] = x[0].replace("筋牌的", "筋牌"); return x; }))),
      h("section", { class: "panel" }, h("h3", {}, "第二步：没排除的筋还剩几条", h("small", {}, "只看无筋的数牌，自己那条筋也还没排除的；四、五、六要两边都没排除")), [["riichi", "立直家"], ["open", "听了牌的副露家"]].map(function (side) { return [h("h4", {}, side[1]), table(["没排除的筋", "四、五、六", "三、七", "二、八", "一、九"], K[side[0]].live.map(function (x) { return [x.name].concat(x.rates.map(pc)); }), "wide")]; })),
      h("section", { class: "panel" }, h("h3", {}, "第三步、第四步：各条线索值多少"), h("p", { class: "tier-key" }, h("span", { class: "big" }, "差别大，先记"), h("span", { class: "mid" }, "差别小一些，有空再记"), h("span", { class: "none" }, "影响较小，先看别的"), h("i", { class: "up" }, "橙色：更危险"), h("i", { class: "down" }, "绿色：更安全")), h("p", { class: "muted-line" }, "“有”是有这条线索的铳率，“没有”是拿来比的那一组，是哪一组写在每条旁边。比的是同一类牌、剩的枚数一样、没排除的筋也差不多多的，所以差出来的，大体就是这条线索的份量；换一组来比，会有出入。有的线索单看吓人，这样一比就小了：间四间，副露家单看要危险一些，和条件一样的牌比，就看不出稳定的差别。")),
      side("riichi", "立直家"), side("open", "听了牌的副露家"),
      h("section", { class: "panel" }, h("h3", {}, "副露家听牌了没有", h("small", {}, "没有人立直、他打过八张以上的时候。按牌型算，没有役、振听的也算听牌")), h("h4", {}, "看最后一次手切以后，他又摸切了几张", h("small", {}, "吃碰以后打的那张算手切")), table(["", "最近一张就是手切", "1 张", "2 张", "3 张", "4 张", "5 张以上"], T.still.map(function (list, i) { return [calls[i]].concat(list.map(function (x) { return Math.round(x[0]) + "%"; })); }), "wide"),
        h("h4", {}, "看他一共打了几张"), table(["", "8、9 张", "10 到 12 张", "13 到 16 张", "17 张以上"], T.turn.map(function (list, i) { return [calls[i]].concat(list.map(function (x) { return Math.round(x[0]) + "%"; })); }), "wide"),
        h("p", { class: "muted-line" }, "两样一起看，差得更多：副露 1 次、打过 17 张以上的，最近一张就是手切的 " + Math.round(T.both[0][3][0]) + "% 听牌，又摸切 5 张以上的 " + Math.round(T.both[0][3][5]) + "%。")));
  }
  /* 一轮打完：和机器队选得不一样、机会又差 3 个百分点以上的，最要紧的那条线索是哪一类，归到一起数一数，点得回那一题 */
  function lessonsEl() {
    var by = {}, n = 0, apart = [];
    if (!Y) return null;
    /* 只数您没中、而且数出来的也站在机器队那一边的。数出来偏向您选的，是两边看法不同，不能算您的短处 */
    round.items.forEach(function (item, i) {
      var q = item.q, gap, name;
      if (item.passed || !item.a || !item.why || q.mode === "multi" || !item.odds || item.points >= C.fullOf(q.mode) || item.mine === item.a.machine || item.odds.top || shortfall(item).near) return;
      if (item.dead.length) name = "选了现物、和不了的牌"; else if (whyNot(q, item, item.mine)) name = "照牌理就不可能的";
      else { gap = gapOf(item, item.a.machine, item.mine); if (!gap) return; if (gap.lean < 0) { apart.push(i); return; } if (!gap.lean) return; name = q.mode === "wall" ? "山里还剩几枚" : gap.main ? CLUES[gap.main.name] : "几条合起来的，没有哪一条特别突出"; }
      if (!name) return; n += 1; (by[name] = by[name] || []).push(i);
    });
    var kinds = Object.keys(by).length, list = Object.keys(by).sort(function (a, b) { return by[b].length - by[a].length; }).slice(0, 5);
    if (!list.length) return null;
    return h("section", { class: "panel lessons" }, h("h3", {}, "这一轮，差在哪几类线索", h("small", {}, "没中，数出来的和机器队又都偏向另一个的，" + n + " 题" + (kinds > list.length ? "；题数最多的 " + list.length + " 类" : ""))), h("ol", {}, list.map(function (name) { return h("li", {}, h("b", {}, name), h("span", {}, by[name].map(function (i) { return h("button", { type: "button", class: "to-item", on: { click: function () { note = ""; view(i); } } }, "第 " + (i + 1) + " 题"); }))); })), apart.length ? h("p", { class: "muted-line" }, "第 " + apart.map(function (i) { return i + 1; }).join("、") + " 题，数出来的偏向您选的，和机器队相反，没有算进来。") : null, h("p", { class: "muted-line" }, "点一题回去，“依据”里写着两边的数各是怎么来的。每条线索平均值多少，看大厅的“线索表”。"));
  }
  function finish() {
    var s = round.standing, mode = round.mode, gaveUp = round.result === "resigned", passed = round.items.filter(function (item) { return item.passed; }).length;
    var beat = round.items.map(function (item, i) { return !item.passed && !isDropped(i) && item.points > item.machine ? i + 1 : 0; }).filter(Boolean);
    var nothing = !round.items.length /* 一题没答、也没有 pass 过：没有东西可以翻看 */, fair = round.fair, part = fair && fair.n < s.answered, tenths = modesOf(round).indexOf("multi") >= 0 /* 有一点读，比分才有零点几 */, unit = tenths ? " 分" : " 题", me = round.after && round.after.totals[mode], one = function (x) { return (Math.round(10 * x) / 10).toFixed(1); };
    /* 真得了几分、照机会该得几分、差多少。只写您的：机会是机器队估的，拿来量它自己没有意思 */
    function fairRow(key, name, got, due) { var luck = round1(got) - Number(one(due)); return h("tr", { class: key }, h("th", { scope: "row" }, name), h("td", {}, String(Math.round(10 * got) / 10)), h("td", { class: "due" }, one(due)), h("td", { class: luck > .05 ? "up" : luck < -.05 ? "down" : "" }, Math.abs(luck) < .05 ? "±0" : (luck > 0 ? "+" : "−") + one(Math.abs(luck)))); }
    function fairWords() {
      var gap = fair.best - fair.mine, close = gap < .04 * fair.best || one(fair.best) === one(fair.mine);
      return (close ? "您几乎每题都选了机会最大的答案，和机器队一样好。" : "您选的这些，照机会平均该得 " + one(fair.mine) + unit + "，每题都选机会最大的该得 " + one(fair.best) + unit + "。") + "多得少得，一轮里多半是手气；要是一直比该得的多，就是您看出了机器队没看出来的东西，题数越多，积分里算得越多。";
    }
    $("result").replaceChildren(h("div", { class: "final" },
      h("div", { class: "final-head" }, h("h2", {}, round.late ? "这一轮超时，判负" : gaveUp ? "这一轮认输了" : round.result === "win" ? "这一轮您赢了" : round.result === "draw" ? "这一轮打平" : "这一轮机器队赢了"),
        nothing ? null : h("div", { class: "big" }, String(s.mine), h("i", {}, "比"), String(s.machine)),
        h("p", {}, nameOf(round) + "，" + (nothing ? "一共 " + round.total + " 题，一题都没有答" : gaveUp ? "答了 " + s.answered + " / " + round.total + " 题" : round.total + " 题") + (mode === "multi" ? "，满分 " + round.total * C.FULL + " 分" : tenths ? "，满分 " + round.total + " 分" : "")),
        passed ? h("p", {}, "您 pass 了 " + passed + " 题，机器队也 pass 了 " + passed + " 题") : null,
        scoreLine(), round.forfeit ? h("p", {}, "其中桌上没答的那一题按答错扣，" + signed(round.forfeit) + " 分") : null),
      round.after && !isPlain(round) ? ledgerEl(round.after.player.ledger) : null,
      nothing ? null : h("section", { class: "panel" }, isPlain(round) ? [h("h3", {}, "这一轮答得怎么样"), bothLine()] : h("h3", {}, "不看中没中，选得怎么样", part ? h("small", {}, "只看算积分的 " + fair.n + " 题，新玩法还没有评分") : null),
        isPlain(round) ? null : fair && fair.n ? [h("table", { class: "fair" }, h("thead", {}, h("tr", {}, h("td", {}), h("th", { scope: "col" }, "真得了"), h("th", { scope: "col" }, "照机会该得"), h("th", { scope: "col" }, "多得少得"))), h("tbody", {}, fairRow("you", "您", fair.got, fair.mine))), h("p", { class: "muted-line" }, fairWords()),
          h("h4", {}, "各种题选得怎么样", h("small", {}, "每题都选机会最大的是 100%")), h("div", { class: "parts" }, fair.parts.map(function (x) { return h("div", {}, h("b", {}, kindName(x.mode), h("small", {}, x.n + " 题")), h("div", { class: "bar" }, h("i", { style: "width:" + x.share + "%" })), h("strong", {}, x.share + "%")); }))] : h("p", { class: "muted-line" }, "没有答完的题。"),
        me && me.answered ? h("p", { class: "muted-line" }, "这个玩法您一共答了 " + me.answered + " 题：您" + did(mode, me.points / me.answered) + "，机器队 " + show(mode, me.machine / me.answered) + "。") : null),
      lessonsEl(),
      nothing ? null : h("section", { class: "panel" }, h("h3", {}, "点一题，回去看牌"),
        beat.length ? h("p", { class: "beat-line" }, h("i", {}), "您赢了机器队的：第 " + beat.join("、") + " 题") : null,
        h("div", { class: "review" }, round.items.map(function (item, i) {
          var q = item.q, right = [].concat(item.a.right), face = isTiles(q.mode) ? h("span", { class: "faces" + (right.length > 1 ? " many" : "") }, right.slice(0, 3).map(function (code) { return tile(code); }), right.length > 3 ? h("small", {}, "还有 " + (right.length - 3) + " 种") : null) : h("span", { class: "txt" }, sayOf(q, item.a.right));
          return h("button", { type: "button", class: beat.indexOf(i + 1) >= 0 ? "beat" : "", title: "第 " + (i + 1) + " 题", on: { click: function () { note = ""; view(i); } } }, face, h("small", {}, roomName(q.room)), h("span", { class: "marks" }, mark(item, "points", item.passed, false, "您"), mark(item, "machine", isDropped(i), false, "机器队")), h("em", { class: item.gain > 0 ? "up" : item.gain < 0 ? "down" : "" }, C.scored(q.mode) ? signed(item.gain) : "·"));
        })),
        h("p", { class: "seal-check" }, (sealHolds() ? "封条核对一致：机器队的答案，在您开始作答以前就定好了。" : "封条核对不一致。") + "封条 " + round.seal.slice(0, 16))),
      h("div", { class: "cta-row" }, round.after ? [
        h("button", { type: "button", class: "primary-btn big-btn", on: { click: function () { askReady({ mode: round.mode, modes: round.modes, sits: round.sits, rooms: round.rooms, size: round.total, passes: round.passes }); } } }, "再来一轮"),
        h("button", { type: "button", class: "ghost-btn big-btn", on: { click: lobby } }, "← 回大厅看排名")] : h("button", { type: "button", class: "primary-btn big-btn", on: { click: goUp } }, LOOK ? "← 回后台" : cameFrom === "record" ? "← 回到战绩" : "← 回大厅"),
        nothing ? null : h("button", { type: "button", class: "ghost-btn big-btn", id: "copy", on: { click: copy } }, "复制战绩"))));
    screen("result");
  }
  /* 一轮的比分说明不了谁更准，复制出去的时候把总账一起带上 */
  function brag(x) { return "总账 " + x.n + " 题：" + (x.better === "you" ? "到现在是我读得更准" : x.better === "machine" ? "机器队更准" : "还分不出谁更准"); }
  function copy() {
    var row = function (key, out) { return round.items.map(function (item, i) { return out(item, i) ? "⏭️" : !item[key] ? "⬜" : item[key] < C.fullOf(item.q.mode) ? "🟨" : "🟩"; }).join(""); };
    var gaveUp = round.result === "resigned", old = round.items.filter(function (item) { return item.counted === false; }).length, when = round.endedAt ? new Date(round.endedAt).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" }) + " " : "";
    var text = "读牌擂台 · " + when + nameOf(round) + "（" + (gaveUp ? "答了 " + round.standing.answered + " / " + round.total + " 题，" + (round.late ? "超时判负" : "认输") : round.total + " 题") + (old ? "，其中 " + old + " 道不动分" : "") + "）\n我 " + round.standing.mine + " 比 " + round.standing.machine + " 机器队\n我　" + row("points", function (item) { return item.passed; }) + "\n机　" + row("machine", function (item, i) { return isDropped(i); }) + (round.after ? "\n" + brag(round.after.player.ledger) : "");
    var done = function () { $("copy").textContent = "已复制"; };
    var fallback = function () {
      var area = h("textarea", { style: "position:fixed;opacity:0" }); area.value = text; document.body.append(area); area.select();
      var ok = document.execCommand("copy"); area.remove(); if (ok) done(); else $("copy").textContent = "复制不了";
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }

  /* ---------- 大厅 ---------- */
  /* 多选是一个个带方框的牌子，勾上打勾；单选是连成一条的开关，只有一格亮 */
  function tick(label, on, click, room, words) { return h("button", { type: "button", role: "checkbox", "data-room": room, class: "tick" + (on ? " is-on" : "") + (words ? " two" : ""), "aria-checked": on ? "true" : "false", on: { click: click } }, h("i", {}, on ? "✓" : ""), words ? h("span", {}, h("span", { class: "name" }, label), h("small", {}, words)) : label); }
  function seg(label, on, click, off) { return h("button", { type: "button", role: "radio", class: on ? "is-on" : "", "aria-checked": on ? "true" : "false", disabled: off, on: { click: click } }, label); }
  function set(key, value) { setup[key] = value; keep(SETUP, { size: setup.size, passes: setup.passes }); drawSetup(); }
  /* 这个玩法有哪几种题型 */
  function formsIn(theme) { return C.FORMS.filter(function (form) { return C.modesIn(theme, [form]).some(stocked); }); }
  /* 现在勾着的：有的全勾上，只去掉他自己取消的。对手看勾着的题型里有没有 */
  function current() {
    var theme = setup.theme, off = setup.off[theme] || {}, forms, modes, sits;
    function left(all, gone) { var list = all.filter(function (x) { return (gone || []).indexOf(x) < 0; }); return list.length ? list : all; }
    forms = left(formsIn(theme), off.forms); modes = C.modesIn(theme, forms).filter(stocked);
    sits = Object.keys(SITS).filter(function (sit) { return C.kindsOf(modes, [sit]).length; });
    return { theme: theme, forms: forms, modes: modes, mode: modes.length === 1 ? modes[0] : "mix", every: sits, sits: left(sits, off.sits), rooms: left(Object.keys(status.rooms), setup.shut), size: setup.size, passes: setup.passes };
  }
  function flip(key, value) {
    var now = current()[key], off, gone;
    if (now.length === 1 && now[0] === value) { $("lobbyMessage").textContent = { forms: "题型", sits: "对手", rooms: "牌桌" }[key] + "至少留一样。"; return; }
    $("lobbyMessage").textContent = "";
    if (key === "rooms") off = setup, gone = "shut"; else off = setup.off[setup.theme] = setup.off[setup.theme] || {}, gone = key;
    set(gone === "shut" ? "shut" : "off", gone === "shut" ? turned(setup.shut) : (off[gone] = turned(off[gone]), setup.off));
    function turned(list) { list = list || []; return list.indexOf(value) >= 0 ? list.filter(function (x) { return x !== value; }) : list.concat(value); }
  }
  /* 上场的题一共几道，不管有没有人见过：连旧题算上都不够一轮的，开不了 */
  function stockOf(what) { var n = 0; if (!status.count) return Infinity; kindsOf(what).forEach(function (kind) { what.rooms.forEach(function (room) { n += status.count[kind + "|" + room] || 0; }); }); return n; }
  function drawSetup() {
    var now = current(), soon = themes().length > 3 ? Object.keys(SOON) : [], plain = isPlain(now), mixed = !plain && now.modes.some(function (mode) { return !C.scored(mode); }), forms = formsIn(now.theme);
    fill("modeRow", themes().map(function (key) {
      var on = !peek && now.theme === key, only = key !== "mix" && C.modesIn(key, C.FORMS).every(function (mode) { return !C.scored(mode); });
      return h("button", { type: "button", role: "radio", class: "play-card" + (key === "mix" ? " whole" : "") + (on ? " is-on" : ""), "aria-checked": on ? "true" : "false", on: { click: function () { peek = ""; if (key === "mix" && setup.theme !== "mix") setup.size = 20; set("theme", key); } } },
        h("div", { class: "play-name" }, h("b", {}, THEMES[key].name), only ? h("em", {}, "先不计积分") : null), h("span", {}, THEMES[key].text));
    }).concat(soon.map(function (key) { return h("button", { type: "button", role: "radio", class: "play-card soon" + (peek === key ? " is-on" : ""), "aria-checked": peek === key ? "true" : "false", on: { click: function () { peek = key; $("lobbyMessage").textContent = ""; drawSetup(); } } }, h("div", { class: "play-name" }, h("b", {}, SOON[key].name), h("em", {}, "筹划中")), h("span", {}, SOON[key].text)); })));
    $("modeRow").classList.toggle("eight", soon.length > 0); $("setupPanel").classList.toggle("peeking", Boolean(peek)); $("soon").hidden = !peek;
    if (peek) {
      fill("soon", [h("h3", {}, SOON[peek].name, h("em", {}, "筹划中")), h("dl", {}, SOON[peek].about.map(function (x) { return [h("dt", {}, x[0]), h("dd", {}, x[1])]; }))]);
      fill("outlook", [h("b", {}, SOON[peek].name), h("span", {}, "还在筹划，没有题。另外六种现在就能打。")]);
      $("startBtn").disabled = true; $("startBtn").textContent = "筹划中，还没有题"; return;
    }
    fill("formRow", forms.map(function (form) { return tick([h("b", {}, FORMS[form][0]), FORMS[form][1] === FORMS[form][0] ? null : h("em", {}, FORMS[form][1])], now.forms.indexOf(form) >= 0, function () { flip("forms", form); }, null, THEMES[now.theme].forms[form]); }));
    fill("sitRow", now.every.map(function (sit) { return tick(SITS[sit], now.sits.indexOf(sit) >= 0, function () { flip("sits", sit); }); }));
    fill("roomRow", Object.keys(status.rooms).map(function (room) { return tick(status.rooms[room], now.rooms.indexOf(room) >= 0, function () { flip("rooms", room); }, room); }));
    var rest = status.quota ? status.quota.left : Infinity;
    if (setup.size > rest && rest >= 10) setup.size = now.size = rest >= 20 ? 20 : 10;
    fill("sizeRow", [10, 20, 50].map(function (n) { return seg(n + " 题", setup.size === n, function () { set("size", n); }, n > rest); }));
    fill("swapRow", [[true, "可以 pass，先送 " + C.passesFor(setup.size) + " 次"], [false, "每题必答"]].map(function (x) { return seg(x[1], setup.passes === x[0], function () { set("passes", x[0]); }); }));
    $("passNote").hidden = !setup.passes;
    $("ruleSet").hidden = now.mode !== "multi";
    $("sitSet").hidden = now.every.length < 2;
    var fresh = freshOf(now), stock = stockOf(now), short = stock < setup.size, share = Object.keys(status.weights).reduce(function (sum, key) { return sum + (now.modes.indexOf(key) >= 0 ? status.weights[key] : 0); }, 0), two = now.modes.some(function (mode) { return C.scored(mode) && C.kindsOf(mode, Object.keys(SITS)).length > 1; });
    fill("outlook", [h("b", {}, nameOf(now)), h("span", short ? { class: "must" } : {}, short ? "这样选一共只有 " + points(stock) + " 道题，不够一轮。多勾一张牌桌，或者多选几样。" : "没人见过的新题还有 " + points(fresh) + " 题" + (fresh < setup.size ? "，不够的用旧题补，旧题不动分" : "")),
      two && now.theme !== "mix" && now.sits.length < 2 ? h("span", {}, "上单项榜，立直、副露都要答过，各至少 " + C.EACH_SIDE + " 题") : null,
      h("span", {}, (plain ? "先不计积分，只算胜负；作答都留着，评分做好以后再算" : mixed ? "算积分的题答一题当场加减分，新玩法的先只算胜负" : "这几类题占总分 " + Math.round(100 * share) + "%，每答一题当场加减分") + (status.quota ? "；今天还能打 " + points(rest) + " 题" : ""))]);
    $("startBtn").disabled = rest < 10 || short; $("startBtn").textContent = rest < 10 ? "今天的题打完了，明天再来" : short ? "题不够一轮" : "开擂";
  }
  function drawFront() {
    var me = status.player, top = status.top, guard = status.machine, boss = status.champion;
    function big(label, value) { return h("b", {}, h("small", {}, label), value); }
    /* 胜率：打完的轮次里赢了几成，平的不算赢。对手认输、超时的不算：没打完，说明不了谁读得准，算进去的话，谁进来看一眼就走，它的胜率就涨一点。一轮都还没打完就没有 */
    var gone = guard.walked || 0, beat = guard.won - gone, fought = beat + guard.drawn + guard.lost, wins = fought ? percent(beat / fought) : null;
    /* 三行：擂主，只写胜率；榜首，排了名次的人里分最高的，还没有人答满 FEW 题就空着；您。自己就是榜首，后两行并成一行。
       一眼要分得开，所以一人一个颜色，和排行榜、牌桌上的小牌子是同一套：机器队靛蓝，榜首金色，您是白底绿牌子 */
    var first = top.filter(function (x) { return x.rank; })[0], leads = first && first.you;
    function seat(cls, tags, name, value) { return h("div", { class: cls }, tags.filter(Boolean).map(function (word) { return h("em", { class: word === "您" ? "me" : "" }, word); }), h("span", {}, name), value); }
    fill("tallyAll", [boss.machine ? null : seat("guard", ["擂主", boss.you && "您"], boss.name, h("b", { class: "none" }, "总账判胜")),
      seat(boss.machine ? "guard" : "", [boss.machine ? "擂主" : "对手"], "机器队", wins ? big("按轮胜率", wins) : h("b", { class: "none" }, "等人来打擂")),
      first ? seat("lead" + (leads ? " both" : ""), ["榜首", leads && "您"], first.name, big("积分", points(first.points))) : top.length ? seat("lead", ["榜首"], "答满 " + FEW + " 题才排名次", h("b", { class: "none" }, "还空着")) : null,
      leads ? null : seat("mine", ["您"], me.name || "", me.answered ? big("积分", points(me.points)) : h("b", { class: "none" }, "还没上榜")),
      h("small", {}, (me.rank || me.more ? placeOf(me) + behind(me) : me.why === "fresh" ? "人人从 " + points(START) + " 分起步，" + (C.NEW.length && me.won + me.drawn + me.lost ? "新玩法先不计积分，答一题别的玩法就上榜" : "答一题就上榜") : "您" + WHY[me.why]) + "。", h("button", { type: "button", class: "how", on: { click: rules } }, "分是怎么算的"), status.naming && status.naming.canSet ? [" 名字可以在", h("a", { href: "/" }, "首页"), "改一次。"] : null),
      h("small", {}, "积分只给人排名，机器队不参加。和它打，一轮一轮分胜负：同样的题，谁答对得多谁赢。" + (status.beaten ? "总账上胜过它的有 " + points(status.beaten) + " 人" + (status.beaten > 1 ? "，积分最高的当擂主。" : "，擂主换人了。") : ""))]);
    /* 每个人的分凭什么来的，都写在旁边；点一个人，下面展开分玩法的明细 */
    function cell(label, value, cls) { return h("span", { class: "f" + (cls ? " " + cls : "") }, label ? h("small", {}, label) : null, value); }
    function rounds(x) { return cell("", x.won + " 胜 " + x.drawn + " 平 " + x.lost + " 负", "rounds"); }
    function facts(p, x) { return h("span", { class: "facts" }, cell("", points(p.n) + " 题"), cell("对", percent(p.got)), cell("机器队", percent(p.theirs), "theirs"), cell("判断", percent(p.chose)), rounds(x)); }
    function row(key, cls, parts, below) {
      var on = opened === key;
      return [h("button", { type: "button", class: "line" + cls + (on ? " is-on" : ""), "aria-expanded": on ? "true" : "false", on: { click: function () { opened = on ? null : key; drawFront(); } } }, parts), on ? h("div", { class: "line-more" }, below()) : null];
    }
    function modesTable(x, heads, cells) { return h("table", {}, h("thead", {}, h("tr", {}, heads.map(function (word) { return h("th", { scope: "col" }, word); }))), h("tbody", {}, x.proof.modes.map(function (m) { return h("tr", {}, h("th", { scope: "row" }, kindName(m.mode)), cells(m).map(function (value) { return h("td", {}, value); })); }))); }
    function line(x) {
      var holds = !boss.machine && Boolean(x.boss || (x.you && boss.you));
      return row(x.key || (x.name || "") + "|" + x.points + "|" + x.answered, (x.rank ? " top" + x.rank : " faint") + (x.you ? " you" : ""), [
        h("i", {}, x.rank ? String(x.rank) : "—"), h("b", {}, h("bdi", {}, x.name || "您"), numberOf(x), holds ? h("em", { class: "crown" }, "擂主") : null, x.you ? h("em", { class: "me" }, "您") : null, x.answered < FEW ? h("em", { class: "few", title: "不到 " + FEW + " 题，先不排名次" }, "题少") : null, !holds && x.ledger.better === "you" ? h("em", { class: "beat", title: "同样的题，他真的中得比机器队多，不像是碰运气" }, "总账判胜") : null), h("strong", {}, points(x.points)), facts(x.proof, x)], function () {
        return [modesTable(x, ["玩法", "答了", "正确率", "机器队同题", "判断"], function (m) { return [points(m.n) + " 题", percent(m.got), percent(m.theirs), percent(m.chose)]; }),
          h("p", {}, "答到现在，积分里真中没中占 " + percent(x.proof.real) + "，选得好不好占 " + percent(1 - x.proof.real) + "。" + (x.proof.out ? "答过的题里有 " + points(x.proof.out) + " 题后来停用了，不动分。" : ""), "总账比了 " + points(x.ledger.n) + " 题，" + (Math.abs(x.ledger.lead) < 0.05 ? "和机器队不分上下" : (x.ledger.lead > 0 ? "领先机器队 " : "落后机器队 ") + points(Math.abs(x.ledger.lead)) + " 题") + "。" + (x.resigned ? "输的里面有 " + x.resigned + " 轮是认输或者超时。" : ""))];
      });
    }
    /* 机器队单独一张，不在名次里。大字是胜率；正确率和积分在明细里，小字 */
    function guardLine() {
      return row("机器队", " boss", [h("i", {}, boss.machine ? "擂主" : "对手"), h("b", {}, h("bdi", {}, "机器队")), h("span", { class: "facts" }, cell("", points(guard.proof.n) + " 题"), rounds({ won: beat, drawn: guard.drawn, lost: guard.lost })), h("strong", wins ? { title: "打完的 " + points(fought) + " 轮里，它赢了 " + points(beat) + " 轮" } : {}, wins ? h("small", {}, "按轮胜率") : null, wins || "—")], function () {
        return [modesTable(guard, ["玩法", "答了", "正确率"], function (m) { return [points(m.n) + " 题", percent(m.got)]; }),
          h("p", { class: "fine" }, (gone ? "胜负和胜率只算打完的轮次，另有 " + points(gone) + " 轮对手没有打完。" : "") + "一共 " + points(guard.proof.n) + " 题，正确率 " + percent(guard.proof.got) + "。积分 " + points(guard.points) + "，只供参考，不参加排名。")];
      });
    }
    /* 先列前五名（frontOf），点一下再看后面几个；自己不在眼前这几个里，就单列在最后，写的是真名次 */
    var seen = longer ? top : frontOf(top), listed = seen.some(function (x) { return x.you; });
    /* 榜分两层：先选玩法；算积分的玩法，一种题一张榜（记题的代号），还没有评分的玩法一张战绩（记玩法的代号） */
    function scoredIn(theme) { return C.modesIn(theme, C.FORMS).filter(C.scored); }
    var tabs = themes().filter(function (key) { return key !== "mix"; });
    if (boardOf !== "all" && !C.scored(boardOf) && tabs.indexOf(boardOf) < 0) boardOf = C.ALL.indexOf(boardOf) >= 0 && stocked(boardOf) ? C.cellOf(boardOf).theme : "all";
    var here = C.scored(boardOf) ? C.cellOf(boardOf).theme : boardOf;
    function tab(label, on, key) { return h("button", { type: "button", class: on ? "is-on" : "", "aria-pressed": on ? "true" : "false", on: { click: function () { boardOf = key; keep(BOARD, key); drawFront(); refreshModes(); } } }, label); }
    var pickBoard = h("div", {}, h("div", { class: "board-tabs", role: "group", "aria-label": "看哪个玩法的榜" }, [tab("总榜", here === "all", "all")].concat(tabs.map(function (key) { return tab(THEMES[key].name, here === key, scoredIn(key)[0] || key); }))),
      here !== "all" && scoredIn(here).length > 1 ? h("div", { class: "board-tabs sub", role: "group", "aria-label": "看哪种题型的榜" }, scoredIn(here).map(function (mode) { return tab(SHORT[mode], boardOf === mode, mode); })) : null);
    if (boardOf !== "all") { (C.scored(boardOf) ? drawModeBoard : drawFightBoard)(pickBoard, me, cell); return; }
    fill("topBoard", [h("h3", {}, "排行榜", h("small", {}, "积分只给人排名" + (status.players ? headsOf(status) + "，点一个看明细" : ""))), pickBoard,
      guard.answered || top.length ? h("div", { class: "lines" }, guard.answered ? guardLine() : null, top.length ? [h("div", { class: "line head" }, ["", "选手", "积分", "答题", "正确率", "机器队同题", "判断", "各轮"].map(function (word) { return h("span", {}, word); })),
        seen.map(line), listed || !me.answered || !(me.rank || me.more) ? null : line(Object.assign({ you: true }, me)), moreOf(top)] : null) : null,
      top.length ? null : h("p", { class: "empty" }, "还没有人上榜。答完第一题就上榜，答满 " + FEW + " 题排名次。"),
      !me.answered || me.rank || me.more ? null : h("p", { class: "empty" }, "您" + WHY[me.why] + "。"),
      top.length ? h("p", { class: "empty note" }, "不满 " + FEW + " 题的照积分占个位置，颜色浅一些，不排名次。总榜的积分是十二种题合起来算的。每种题另外有一张单项榜，只算那一种题，分也另外算。正确率是真中了几成。“判断”不管中没中，看选的答案本来有多大机会，每题都选机会最大的是 100%。题少的时候正确率手气太重，积分主要看判断；题越多，正确率占得越重。旧题和 pass 的不算；一点读按得了几成算。") : null]);
  }
  /* 眼前先列的几行：前五名，还有照分夹在他们中间的题少的，最多五个，答得多的先列。排了名次的不到五个，就看到底 */
  function frontOf(top) {
    var five = top.filter(function (x) { return x.rank; }).slice(0, 5), near = five.length < 5 ? top : top.slice(0, top.indexOf(five[4]) + 1);
    function said(x) { return x.answered === undefined ? x.n : x.answered; }
    var faint = near.filter(function (x) { return !x.rank; }).sort(function (a, b) { return said(b) - said(a); }).slice(0, 5);
    return near.filter(function (x) { return x.rank || faint.indexOf(x) >= 0; });
  }
  function moreOf(top) { var rest = top.length - frontOf(top).length; return rest ? h("button", { type: "button", class: "ghost-btn more-btn", on: { click: function () { longer = !longer; drawFront(); } } }, longer ? "收起" : "再看 " + rest + " 个") : null; }
  /* 榜上几个人，几个排名次 */
  function headsOf(x) { return "，一共 " + points(x.players) + " 人" + (x.placed < x.players ? "，" + (x.placed ? "其中 " + points(x.placed) + " 人" : "都还没答够，先不") + "排名次" : ""); }
  /* 两个人起了一样的昵称，后面写上各自默认名字的编号 */
  function numberOf(x) { return x.tag ? h("small", { class: "twin", title: "有人和他同名，这是他的编号" }, x.tag) : null; }
  /* 单项榜：只看这一种玩法自己的题，综合里答到的也算。立直、副露各算各的，按固定的份量合起来；亲手答满 LISTED 题上榜，两样都有的各至少 EACH_SIDE 题，题少的标出来，照分占个位置，不排名次。
     TRUST：拿模拟的选手量过，打满 20 题、100 题，随便两个人有百分之几排得对先后 */
  var FEW = C.FEW, TRUST = { four: [78, 85], single: [80, 84], multi: [77, 82], who: [79, 88], ready: [75, 83], yaku: [81, 87], flush: [78, 87], held: [81, 87], heldfill: [79, 86], wall: [78, 84], value: [78, 83], valuefill: [77, 85] };
  function drawModeBoard(pickBoard, me, cell) {
    var mode = boardOf, name = kindName(mode), got = modeBoards[mode], two = C.kindsOf(mode, Object.keys(SITS)).length > 1, enough = "一共答满 " + C.LISTED + " 题" + (two ? "，立直、副露各至少 " + C.EACH_SIDE + " 题" : ""), own = got && got.own;
    /* 一点读一题能得几成，说“对几成”就错了：写得分率。别的都是一题对一个，写正确率 */
    var parts = C.fullOf(mode) > 1, rate = parts ? "得分率" : "正确率", did = parts ? "得分" : "对";
    function facts(x) { return [].concat(two ? [cell("立直", points(x.sides.riichi) + " 题"), cell("副露", points(x.sides.open) + " 题")] : cell("", points(x.n) + " 题"), cell(did, percent(x.got)), cell("机器队", percent(x.theirs), "theirs"), cell("判断", percent(x.chose))); }
    function line(x) {
      return h("div", { class: "line" + (x.rank ? " top" + x.rank : " faint") + (x.you ? " you" : "") }, h("i", {}, x.rank ? String(x.rank) : "—"), h("b", {}, h("bdi", {}, x.name || "您"), numberOf(x), x.boss ? h("em", { class: "crown" }, "擂主") : null, x.you ? h("em", { class: "me" }, "您") : null, x.few ? h("em", { class: "few", title: "不到 " + FEW + " 题" + (two ? "，或者立直、副露有一样不到 " + C.FEW_SIDE + " 题" : "") + "，先不排名次" }, "题少") : null), h("strong", {}, points(x.points)), h("span", { class: "facts" }, facts(x)));
    }
    /* 擂主也站在每张单项榜的最上面，和总榜一个样子。机器队不算积分，写胜率：同一道题，两边得的不一样的，它多得的占几成。
       擂主只有一个，照总账定；换成人当了，他在最上面单列一行，写他在这张榜上第几名、几分（服务器给的，排在第几名都列得出来），机器队写“对手” */
    var guard = got && got.guard, boss = got && got.champion;
    function headLines() {
      var split, apart;
      if (!guard) return null;
      split = guard.won + guard.lost; apart = parts ? "两边得分不一样" : "两边一对一错";
      return [!boss || boss.machine ? null : h("div", { class: "line boss" }, h("i", {}, "擂主"), h("b", {}, h("bdi", {}, boss.name), boss.you ? h("em", { class: "me" }, "您") : null), h("span", { class: "facts" }, boss.place ? [cell("", boss.place.rank ? "第 " + boss.place.rank + " 名" : "题少，不排名次")].concat(facts(boss.place)) : cell("", "这一种还没上榜")), h("strong", {}, boss.place ? [h("small", {}, "单项分"), points(boss.place.points)] : h("small", {}, "总账判胜"))),
        h("div", { class: "line boss" }, h("i", {}, !boss || boss.machine ? "擂主" : "对手"), h("b", {}, h("bdi", {}, "机器队")), h("span", { class: "facts" }, guard.n ? [cell("", points(guard.n) + " 题"), cell("它" + did, percent(guard.got)), cell("大家" + did, percent(guard.people))] : null),
          h("strong", split ? { title: "同一道题，" + apart + "的有 " + points(split) + " 题，它" + (parts ? "得分高" : "对") + "的 " + points(guard.won) + " 题" } : {}, split ? [h("small", {}, "按题胜率"), percent(guard.rate)] : h("small", {}, guard.n ? "还没分出高下" : "等人来打擂")))];
    }
    var seen = got ? longer ? got.top : frontOf(got.top) : [], listed = seen.some(function (x) { return x.you; });
    fill("topBoard", [h("h3", {}, "单项榜 · " + name, h("small", {}, "单项分，和总榜的积分是两个数：只算" + name + "的题，综合里答到的也算" + (got && got.players ? headsOf(got) : ""))), pickBoard,
      modeLost[mode] ? h("p", { class: "empty lost-board" }, got ? "没有更新成，列的还是刚才的。" : "这张榜没有载入成。", h("button", { type: "button", class: "ghost-btn", on: { click: function () { modeLost[mode] = false; drawFront(); refreshModes(); } } }, "再试一次")) : null,
      !got ? modeLost[mode] ? null : h("p", { class: "empty" }, "正在载入…") : !got.top.length ? h("div", { class: "lines mode" }, headLines(), h("p", { class: "empty" }, "还没有人上这张榜。" + enough + "就上榜，打一轮就够。")) : h("div", { class: "lines mode" + (two ? " two" : "") }, headLines(), h("div", { class: "line head" }, ["", "选手", "单项分"].concat(two ? ["立直", "副露"] : ["答题"], [rate, "机器队同题", "判断"]).map(function (word) { return h("span", {}, word); })),
        seen.map(line), listed || !got.me ? null : line(got.me), moreOf(got.top)),
      got && !got.me && (got.top.length || own.points !== null) ? h("p", { class: "empty" }, me.why === "review" || me.why === "other" ? "您" + WHY[me.why] + "。" : (own.points === null ? "您还没有答过" + name + "。" : "您现在 " + points(own.points) + " 分" + (onlyOf(own.sides) ? "，只打过" + onlyOf(own.sides) : "") + "。") + (own.need.n ? needWords(own.need) + "就上这张榜。" : "")) : null,
      got && (got.top.length || (guard && guard.n)) ? h("p", { class: "empty note" }, (guard && guard.n ? "机器队的按题胜率：同一道题，" + (parts ? "两边得分不一样的，它得分高的占几成。得分率：拿到的分占满分的几成。" : "两边一对一错的，它对的占几成。") : "") + (!got.top.length ? "" : enough + "就上榜；答满 " + FEW + " 题" + (two ? "，两样各至少 " + C.FEW_SIDE + " 题" : "") + "才排名次，在那以前照分占个位置，颜色浅一些。" + (two ? "两样各算各的，再按固定的份量合起来。" : "") + (TRUST[mode] ? "拿模拟的选手量过：打满 " + FEW + " 题，随便两个人有 " + TRUST[mode][0] + "% 排得对先后，100 题 " + TRUST[mode][1] + "%；" : "") + "水平很接近的，要几百题才慢慢分得开。")) : null]);
  }
  /* 新玩法的榜：还没有评分，只看和机器队打的轮次，按胜率排。一两轮说明不了什么，不满几轮的排在后面 */
  function drawFightBoard(pickBoard, me, cell) {
    var mode = boardOf, name = THEMES[mode].name, got = modeBoards[mode], few = 5, all = got && got.all, own = got && got.own, place = 0;
    function part(x) { return x === null ? "—" : percent(x); }
    function line(x) {
      if (!x.few) place += 1;
      return h("div", { class: "line" + (x.you ? " you" : "") }, h("i", {}, x.few || !place ? "—" : String(place)), h("b", {}, h("bdi", {}, x.name || "您"), x.you ? h("em", { class: "me" }, "您") : null, x.few ? h("em", { class: "few", title: "不到 " + got.fights + " 轮，胜率说明不了什么" }, "轮数少") : null), h("strong", {}, part(x.rate)),
        h("span", { class: "facts" }, cell("", x.won + " 胜 " + x.drawn + " 平 " + x.lost + " 负", "rounds"), cell("", points(x.n) + " 题"), cell("对", part(x.got)), cell("机器队", part(x.theirs), "theirs")));
    }
    var seen = got ? got.top.slice(0, longer ? got.top.length : few) : [], listed = seen.some(function (x) { return x.you; });
    fill("topBoard", [h("h3", {}, "战绩 · " + name, h("small", {}, "还没有评分，先只看和机器队打的胜率")), pickBoard,
      modeLost[mode] ? h("p", { class: "empty lost-board" }, got ? "没有更新成，列的还是刚才的。" : "这张榜没有载入成。", h("button", { type: "button", class: "ghost-btn", on: { click: function () { modeLost[mode] = false; drawFront(); refreshModes(); } } }, "再试一次")) : null,
      got || modeLost[mode] ? null : h("p", { class: "empty" }, "正在载入…")].concat(!got ? [] : [
        h("p", { class: "fight-all" }, all.rounds ? ["大家一共打了 " + points(all.rounds) + " 轮：", h("b", {}, "人类队赢 " + points(all.won)), "，平 " + points(all.drawn) + "，", h("b", { class: "theirs" }, "机器队赢 " + points(all.lost)), "。"] : "还没有人打完一轮" + name + "。", all.n ? "答了 " + points(all.n) + " 题（综合里碰到的也算），人对 " + percent(all.got) + "，机器队对 " + percent(all.theirs) + "。" : ""),
        got.top.length ? h("div", { class: "lines mode fight" }, h("div", { class: "line head" }, ["", "选手", "胜率", "各轮", "答题", "正确率", "机器队同题"].map(function (word) { return h("span", {}, word); })),
          seen.map(line), listed || !got.me ? null : line(Object.assign({}, got.me, { few: true })),
          got.top.length > few ? h("button", { type: "button", class: "ghost-btn more-btn", on: { click: function () { longer = !longer; drawFront(); } } }, longer ? "收起" : "再看 " + (got.top.length - few) + " 个") : null) : null,
        !got.me ? h("p", { class: "empty" }, me.why === "review" || me.why === "other" ? "您" + WHY[me.why] + "。" : own.n ? "您在综合里答过 " + points(own.n) + " 题，对 " + percent(own.got) + "，机器队同题 " + percent(own.theirs) + "。单打一轮就列上来。" : "您还没有打过，打完一轮就列上来。") : null,
        got.top.length ? h("p", { class: "empty note" }, "按胜率排，打满 " + got.fights + " 轮的在前面。一轮的胜负手气很重，评分做好以后换成积分榜，现在的作答都算进去。") : null]));
  }
  function refreshModes() {
    var mode = boardOf, turn;
    if (mode === "all" || !api.modes) return;
    turn = modeAsks[mode] = (modeAsks[mode] || 0) + 1; /* 连着问了几次的，只认最后一次的回话 */
    function told(r) {
      if (turn !== modeAsks[mode]) return;
      if (r) modeBoards[mode] = r;
      modeLost[mode] = !r;
      if (boardOf === mode && $("lobby").classList.contains("is-active")) drawFront();
    }
    api.modes(mode).then(told, function () { told(null); });
  }
  function refreshFront() {
    if (!status || busy || document.hidden || !$("lobby").classList.contains("is-active")) return;
    if (status.unfinished && status.unfinished.until && Date.now() + skew >= Date.parse(status.unfinished.until)) { recheck(); return; } /* 没打完的那一轮到点了 */
    api.board().then(function (r) { ["top", "players", "placed", "beaten", "machine", "champion", "player"].forEach(function (key) { status[key] = r[key]; }); drawFront(); }, function () { /* 下一次再试 */ });
    refreshModes();
  }
  /* 上一轮放着没打，超时判负了：回来的时候说一次，点了“知道了”就不再出来 */
  function drawLately(x) {
    var box = $("lately"); box.hidden = !x || load("arena-late", "") === x.roundId; if (box.hidden) return;
    function shut() { keep("arena-late", x.roundId); box.hidden = true; }
    box.replaceChildren(h("div", {}, h("b", {}, "您上一轮超时判负了"), h("p", {}, nameOf(x) + "，" + (x.answered ? "答了 " + x.answered + " / " : "一题都没有答，一共 ") + x.total + " 题。" + idleWords() + (x.forfeit ? "桌上没答的那一题按答错扣，" + signed(x.forfeit) + " 分。" : ""))),
      h("div", { class: "live-actions" }, x.closed ? h("button", { type: "button", class: "ghost-btn", on: { click: function () { shut(); reopen(x.roundId, "lobby", function (error) { $("lobbyMessage").textContent = error.message; }); } } }, "看这一轮") : null, h("button", { type: "button", class: "ghost-btn", on: { click: shut } }, "知道了")));
  }
  /* 没打完的那一轮：退出、刷新、换一台设备回来都还是它，题目不换。要开新的，先打完，或者认输 */
  function drawLive(left, asking, words) {
    var box = $("unfinished"); box.hidden = !left; $("setupPanel").hidden = Boolean(left); startBar();
    if (!left) return;
    var go = h("button", { type: "button", class: "primary-btn", on: { click: function () { takeUp(left); } } }, asking ? "不认输，接着打" : "接着打 →");
    box.replaceChildren(h("div", {}, h("b", {}, asking ? "确定认输？" : "您有一轮没打完"),
      h("p", {}, asking ? "认输算输一轮。" + (left.waiting ? "" : "桌上没答的那一题按答错扣分，也不给看答案。") + "这一轮的 " + left.total + " 题，开局那天已经算进题量，认输不退。" : nameOf(left) + "，答了 " + left.standing.answered + " / " + left.total + " 题。退出、刷新都还是这一轮，题目不会换；打完才能开新的。", !asking && left.until ? h("b", {}, "请在 " + clockOf(left.until) + " 以前接着打，过了算超时，自动判负。") : null), words ? h("p", { class: "message" }, words) : null),
      h("div", { class: "live-actions" }, go, h("button", { type: "button", class: "ghost-btn", on: { click: asking ? resign : function () { drawLive(left, true); } } }, asking ? "认输" : "认输…")));
    function resign() {
      if (busy) return;
      busy = true;
      api.resign({ roundId: left.roundId }).then(function (r) { busy = false; keep("arena-busy", { id: left.roundId, on: false }); round = adopt(r.over); round.after = r; cameFrom = "lobby"; badge(r.player); finish(); }, function (error) { busy = false; if (!ranOut(error)) lobby(); });
    }
  }
  /* 一点读怎么计分：他听 2 万和 5 万的时候，几种点法各得几分 */
  function drawRule() {
    var right = ["2m", "5m"];
    fill("ruleRow", [[["2m", "5m"], "全部选中"], [["2m", "5m", "9s"], "多选一张错的"], [["2m"], "只选中一半"], [["2m", "9s"], "一张对、一张错"], [["9s", "3p", "7z"], "一张没中"]].map(function (x) {
      return h("div", { class: "case" }, h("span", { class: "minis" }, x[0].map(function (code) { return tile(code, right.indexOf(code) >= 0 ? "ok" : "no", cn(code)); })), h("b", {}, C.fillScore(C.hits(x[0], right), x[0].length, right.length) + " 分"), h("small", {}, x[1]));
    }));
    $("ruleNote").textContent = "举个例子，上面是他听 2 万、5 万的时候。铳牌只有一张的时候：只选它 " + C.fillScore(1, 1, 1) + " 分，选两张里有它 " + C.fillScore(1, 2, 1) + " 分，选三张里有它 " + C.fillScore(1, 3, 1) + " 分。错的选得越多，扣得越多。";
  }
  function badge(player) { $("nickname").textContent = player.name || "选手"; }
  var skew = 0; /* 服务器的钟比这台设备快多少：只拿来看到没到点，写给人看的都是服务器给的时刻 */
  function took(r) {
    status = r; badge(r.player); if (r.now) skew = Date.parse(r.now) - Date.now();
    if (!r.unfinished) { elsewhere = false; var x = load("arena-busy", null); if (x && x.on) keep("arena-busy", { id: x.id, on: false }); } /* 那一轮到点判负了：别的网页还锁着的，跟着放开 */
  }
  /* 大厅开着没动过，回来看一眼：没打完的那一轮还在不在，哪儿也不跳 */
  function recheck() {
    if (busy || pending) return;
    api.status().then(function (r) { if (here !== "lobby" || busy || pending) return; took(r); drawFront(); drawSetup(); drawLive(r.unfinished); drawLately(r.lately); }, function () { /* 下一次再试 */ });
  }
  function lobby() {
    return api.status().then(function (r) {
      took(r);
      if (!THEMES[setup.theme] || themes().indexOf(setup.theme) < 0) setup.theme = "mix";
      if (!setup.off || typeof setup.off !== "object") setup.off = {}; if (!Array.isArray(setup.shut)) setup.shut = [];
      if (typeof setup.passes !== "boolean") setup.passes = true;
      drawFront(); drawSetup(); drawRule(); $("lobbyMessage").textContent = ""; drawLive(r.unfinished); drawLately(r.lately);
      screen("lobby"); refreshModes(); /* 选着单项榜的，刚打完的一轮马上算进去 */
    }, function (error) { $("lobbyMessage").textContent = error.message; });
  }

  /* ---------- 排行榜和战绩 ---------- */
  function tally(x) { return x.won + " 胜 " + x.drawn + " 平 " + x.lost + " 负"; }
  function failed(id) { return function (error) { $(id).replaceChildren(h("p", { class: "message" }, error.message)); screen(id); }; }
  /* 规则页的例子：一个已经答了 n - 1 题的人，在这一题上选了有 value 机会的答案，加减几分。level 是他的水平，0 正好 1500 分。
     用真的算分程序现算，公式改了例子跟着改 */
  function sample(n, kind, item, value, hit, level) {
    var L = C.makeLadder(), s = L.fresh(), at = level || 0, before;
    Object.keys(C.LADDER.SHARE).forEach(function (mode) { var k = C.LADDER.SHARE[mode] * (n - 1); s.by[mode] = Object.assign({}, s.by[mode], { n: k, full: k, judged: k * at, real: k * at }); });
    before = C.pointsOf(L.overall(s));
    return { from: before, gain: C.pointsOf(L.overall(L.rate(s, kind, item, { value: value, result: hit ? 1 : 0 }, 0))) - before };
  }
  function scoring() {
    var item = { low: 0.15, high: 0.33 }, kind = "single|open", at = 10;
    function lost(n, what, of) { return Math.abs(sample(n, of || kind, what || item, 0, false).gain); }
    function same(level) { var x = sample(20, kind, item, 0, false, level); return points(x.from) + " 分的人扣 " + Math.abs(x.gain); }
    /* 现在场上的单项填空：最好的那张有多大，十题里排第一、第五、第九的各是多少；同样那几题，只会基本功的人平均几成 */
    var top = fact("top"), best = fact("best") || { riichi: [0.16, 0.2, 0.31], open: [0.25, 0.31, 0.44] }, low = fact("plain") || { riichi: [0.13, 0.16, 0.24], open: [0.14, 0.15, 0.18] };
    function big(sit, i, words) { return words + percent(best[sit][i]) + "，扣 " + lost(at, { low: low[sit][i], high: best[sit][i] }, "single|" + sit); }
    function ask(q, a) { return [h("h4", {}, q)].concat(a.map(function (words) { return h("p", {}, words); })); }
    return h("section", { class: "panel how-points scoring" }, h("h3", {}, "分是怎么算的"),
      h("p", { class: "lead" }, "看机会，不只看对错。"),
      h("ol", {},
        h("li", {}, h("b", {}, "每个答案都有一个机会："), "机器队照场上的线索估，它是对的可能性有多大。拿铳牌来说，现物是 0；单项填空里最好的那一张，常常也只有两三成。"),
        h("li", {}, h("b", {}, "照牌理不可能的，一律是 0："), "把他的手牌照副露和看得见的牌一副一副配出来，配不出来的点数、做不成的役、和不了的牌，选了就和选现物一样扣，机器队也不会选。几个机会放在一起也要说得通：配得出一批真手牌，正好得出您看到的这几个数。"),
        h("li", {}, h("b", {}, "您选的比最好的差得越多，扣得越多。"), "选了最好的，没中也不扣这一份；答对了，不管机会大小，这一份都拿满。一点读只对了一部分的，得了几成分，就少扣几成。"),
        h("li", {}, h("b", {}, "再看一点真中没中。"), "这一份手气重，刚开始只占一成；答得越多占得越重，300 题占一半。")),
      h("table", {}, h("caption", {}, "同一道单项填空，最好的那张有 " + percent(item.high) + "。一个 1500 分的人答到第 " + at + " 题，没中："),
        h("thead", {}, h("tr", {}, ["您选的", "机会", "加减"].map(function (word) { return h("th", { scope: "col" }, word); }))),
        h("tbody", {}, [["最好的那张", 0.33], ["第二好的", 0.25], ["一般的", 0.12], ["能选，可是几乎没有机会", 0.02], ["现物", 0]].map(function (x) { var g = sample(at, kind, item, x[1], false).gain; return h("tr", {}, h("th", { scope: "row" }, x[0]), h("td", {}, odd(x[1])), h("td", { class: g > 0 ? "up" : g < 0 ? "down" : "" }, signed(g))); }))),
      h("p", { class: "under" }, "中了的话，不管选的是哪一张，都是 " + signed(sample(at, kind, item, item.high, true).gain) + "。每种玩法都这么算。答完以后点“看解释”，每个选项的机会从高到低都排在里面，选项多的排前 10 名。"),
      h("h3", {}, "大家常问的"),
      ask("机器队为什么不参加排名？", [
        "每个答案有几成机会，是机器队估的，对每个人用的是同一把尺子。尺子是它的，它就不拿积分和人比：积分只给人排名。",
        !top ? "现在这份题库没有写拿真牌查过的结果，几成只供参考。" : ("这把尺子拿真牌查过。副露的单项填空，它选的那张平均说 " + pct1(top.open[0]) + "，真的中 " + pct1(top.open[1]) + "；立直的说 " + pct1(top.riichi[0]) + "，真的中 " + pct1(top.riichi[1]) + "。"),
        "和机器队比，只看同样的题谁真的答对得多，真牌说了算。"]),
      ask("答完看到的百分比，就是铳率吗？", [
        "立直的单项填空、一点读：可以。估的就是这一刻把这张打出去，被他荣和的机会，只算他一家。",
        "副露的单项填空、一点读：是他听牌时的铳率。牌桌上不知道他听没听，要打折，看他副露几次、打过几张、最近又摸切了几张。副露 1 次、打过 10 到 12 张的，最近一张是手切的平均 " + HEARD[0][1][0] + "% 听牌，又摸切 5 张以上的 " + HEARD[0][1][5] + "%；打过 17 张以上的，是 " + HEARD[0][3][0] + "% 和 " + HEARD[0][3][5] + "%。副露 3 次以上的，平均 " + Math.min.apply(null, [].concat.apply([], HEARD[2])) + "% 到 " + Math.max.apply(null, [].concat.apply([], HEARD[2])) + "%；副露 4 次的只剩一张暗牌，一定听着。答完题点“看解释”，里面写着和那一家同样情形的人平均几成听牌。",
        "四选一：不能。题目告诉了您四张里恰好一张是铳牌，四个数加起来就是 100%，牌桌上没有这个前提。放回牌桌，平均只有这个数的四五成：写着 50% 的，平均是 20% 到 25%。具体到一张，有高有低，“看解释”里写着单看它数出来是多少。",
        "一点读的解释里，最上面写的是“这样选平均得几分”，看的是一组牌；再往下是每张牌单独的机会。两样出自同一份账：他可能听哪几张，一种一种全列出来，各给几成，加起来正好十成。",
        "别的玩法说的不是铳牌：读手役是他这一手听牌带这个役的机会，读手牌是他手里有这种牌的机会，读打点是正好付这么多的机会。四选一、判断题的几个数加起来是 100%。"]),
      ask("这些百分比准不准？", [
        !checked("multi", "riichi") ? "要看是哪一队机器估的。现在这份题库没有写拿真结果核对过的数。" : ("合起来很准。拿现在场上的一点读查，给哪一题定数，都没有用到那一题的答案。立直家：" + checked("multi", "riichi") + "。副露家：" + checked("multi", "open") + "。"),
        "单独一张没有那么细：换一套读牌程序来估，同一张牌差两三个百分点是常事。所以前后两名只差一点的，当成一样就行。",
        "立直的题本来就没有多少可读的" + (top ? "：单项填空里排第一的那张，真中的也只有 " + percent(top.riichi[1]) + "；副露的有 " + percent(top.open[1]) + "。" : "，副露的多一些。")]),
      ask("选了现物为什么扣这么多？换一张别的不可能的牌，也扣得差不多？", ["现物的机会是 0，和最好的差得最多。四枚都已经在桌面上的（打出来的、副露掉的、翻开的指示牌），怎么配手牌都和不了的，也是 0。有一枚在您手里的不算：您打出去，他照样可能和。都是 0，扣得就一样多。"]),
      ask("有的牌明明能选，怎么扣得和现物一样多？", ["能选，不等于有机会。照筋、壁、枚数和手切摸切看，有的牌几乎不可能是铳牌：单项填空" + (fact("rare") ? "每题平均有 " + fact("rare").toFixed(1) + " 种" : "每题都有几种") + "这样的牌，机会不到 2%。和 0 差不了多少，扣得也就差不多。"]),
      ask("都没中，为什么有时扣得多，有时扣得少？", [
        "一看差多少机会，就是上面那张表。",
        "二看这题最好的有多大。同样选现物：" + big("riichi", 1, "立直的题，最好的常常只有 ") + "；" + big("open", 1, "副露的题，最好的常常有 ") + "；" + big("open", 2, "读得出的多、最好的有 ") + "。能读出来的越多的题，分越重。",
        "三看答到第几题。还是这个现物，第 1 题扣 " + lost(1) + "，第 10 题扣 " + lost(10) + "，第 50 题扣 " + lost(50) + "，第 200 题扣 " + lost(200) + "。头几题动得多，是因为还不知道您是什么水平。",
        "四看您现在几分。都是第 20 题选了这个现物，" + [1, 0, -2].map(same).join("，") + "：分高的人平时选得好，选偏一次就差得多。"]),
      ask("没中怎么还加分？", ["因为您选的就是机会最大的那张，选得好不好这一份拿满了。头几十题里，它比没中扣的还多，所以会加几分；答得多了，真中没中占得重，就要扣几分。"]));
  }
  /* 玩法和题型：各问什么、怎么算对。只说怎么算，不说题是照什么挑的 */
  function kindsRule() {
    var all = stocked("yaku");
    return h("section", { class: "panel how-points new-kinds" }, h("h3", {}, "玩法和题型"),
      h("p", { class: "lead" }, "玩法是读什么，题型是怎么答，两样分开选。"),
      h("ul", {}, [
        ["读铳牌", "他荣和得了的牌。四选一：四张里有且仅有一张是铳牌。单项填空：选一张，是铳牌就算对，他听几张都一样。一点读：可以选几张，选中几成得几成，每选错一张扣三成，最少 0 分。"],
        ["读听牌", "都按牌型算，不管有没有役。四选一：听牌、一向听、两向听、三向听以上。判断题：两家里有且仅有一家听牌，是谁。"],
      ].concat(!all ? [] : [
        ["读手役", "他已经听牌。单项填空：选一个，他荣和时有这个役就算对；听几张的，随便哪张和出来有都算，有几个役的，选中一个就行。一个都没有的算“其他”，形式听牌也在里面。宝牌不算役，役满的手不出。判断题：把他暗手里别门的数牌全扔掉，离听牌也不会变远，染手就是真的；要靠别门的数牌凑搭子、做雀头，就是假的。"],
        ["读手牌", "他的暗手，副露不算。四选一：四种里有且仅有一种在他手里。单项填空：选一种，他有就算对。红 5 和普通的 5 算同一种。"],
        ["读山存量", "没露面的牌，减掉别家三家手里的，剩下的就在牌山里，王牌也算。"],
        ["读打点", "题里写明的那张打给他，他荣和正好收多少。宝牌、赤牌都算，本场不算；没有切上满贯，役满的手不出。单项填空：万、千、百三位自己填，填什么都收，不对就算错。"],
        ["筹划中", "读鸣牌，" + SOON.calls.text.replace(/。$/, "") + "；读攻防，" + SOON.stance.text.replace(/。$/, "") + "。位置先留着，还没有题，综合里也不出。"],
      ]).map(function (x) { return h("li", {}, h("b", {}, x[0] + "："), x[1]); }),
        !all ? null : [h("li", {}, h("b", {}, "算积分："), "六种玩法都算，算法一样。"),
          h("li", {}, h("b", {}, "综合："), "每 20 题里，读铳牌 10 题，读手役 3，读听牌、读手牌、读打点各 2，读山存量 1。在总分里占的份量也是这么分的。"),
          h("li", {}, h("b", {}, "抽题："), "不看机器队答对没有。")]));
  }
  function rules() {
    if (!status) return;
    $("rulesLists").replaceChildren(scoring(), kindsRule(),
      h("section", { class: "panel how-points" }, h("h3", {}, "总账：您和机器队，谁读得更准"), h("ul", {},
        h("li", {}, "和机器队比，只看真牌：同一道题两边都做，看谁真的答对得多。这本账叫总账，积分不算在里面。"),
        h("li", {}, "赢一轮说明不了谁更准。一轮的比分看真中了几题，手气很重：和机器队一样准的人，十轮里也能赢四轮。"),
        h("li", {}, "总账从您的第一题起，一题一题比真中没中，一直累计，不能重来。两边选得一样，就抵消了。没有作答的题另外记：pass 的，还有认输、超时的时候桌上那一题。按您自己的水平打折，再减去机器队平均该得的，只会少，不会多：要判您更准，得先把它赔出去；判机器队更准的时候不算它。所以没有作答的题，帮不了谁当擂主。"),
        h("li", {}, "要是两边其实一样准，碰巧领先到这个地步的机会不到 1%，才判您胜过机器队，擂主换成您。胜过它的不止一个人，就由积分最高的当擂主，别人的名字旁边挂“总账判胜”的牌子。不管什么时候看、什么时候停，这个 1% 都不变。"),
        h("li", {}, "不是一判到底：后来总账被追平，或者领先的那一点又说不准了，擂主和牌子都还回去，再打出来再算。"),
        h("li", {}, "至少要比满 100 题。比机器队准得越多，分出来得越快；差得不多的，要打上一两千题。"))),
      h("details", { class: "panel how-points more" }, h("summary", {}, "名次和积分的细则"), h("ul", {},
        h("li", {}, "答完第一题就上榜，答满 " + FEW + " 题才排名次。不满 " + FEW + " 题的照积分占个位置，颜色浅一些，不算第几名，也当不了榜首：题太少，分还说明不了什么。积分只给人排名，从第 1 名排起。机器队单独摆在榜的最上面，写的是按轮胜率：和所有人打完的轮次里，它赢了几成，平的不算赢，对手认输、超时的不算在里面。它的正确率和积分收在它那一行的明细里，积分只供参考。"),
        h("li", {}, "每题记两份。一份看选得好不好，算法见上面：答对的不扣，没中的多扣一点找回来，平均下来正好是少了的机会。所以平均得分越高的选法，平均记的分也越高；换算成榜上的分要取整，偶尔会差不到 1 分。扣得再多，也不超过这题满分的五倍。"),
        h("li", {}, "另一份看真中没中。这一份手气重，所以先占得少：20 题一成，100 题近三成，300 题一半，1000 题近八成。打得越多，越是真中了多少说了算，不管机会是谁估的。"),
        h("li", {}, "能读出来的东西越多的题，分越重；本来就没多少可读的，选错也扣不了几分。选了机会最大的却没中，也只在真中没中那一份里少一点。题打得越多，一题动得越少。"),
        h("li", {}, "20 题就能在一定程度上看出您的读牌水平。打得多不会多给分，只会量得更准。同样这些题、同样的答案，先答后答最后的分一样，只是当时一题动多少不一样。"),
        h("li", {}, "1500 分是正中间：题数多了，每题都选得最好、手气平平的到 2500 分上下，只会基本功的在 900 分上下。真的中得越多，分越高，上面不封顶。同分算同一名。认输、超时的时候桌上没答的那一题，分按答错扣；答题数、正确率里没有它，因为没有作答，看不出读得准不准。总账判您更准的时候，要先把它赔出去，见上面。"),
        h("li", {}, "一个答案有几成机会，是机器队事先算好的，" + (fact("level") ? "拿现在场上 " + points(fact("level").n) + " 道题的真实结果分题型核对过，平均说几成就中几成，最多的一种差 " + (100 * fact("level").whole).toFixed(1) + " 个百分点；每种再按把握大小分五档看，最多的一档差 " + (100 * fact("level").five).toFixed(1) + " 个，" : "") + "单独一题出入更大。它也有看不出来的东西，所以题多了以后主要看真中没中。"),
        h("li", {}, "什么算铳牌：他听着、荣和得了、而且还打得出来的牌，不一定是您手里有的。四枚都打出来、副露掉或者在他自己手里的，谁也打不出来，不算。"),
        h("li", {}, "单项填空和一点读 34 种牌都能选，选到现物也不提醒，照样算答错。"),
        h("li", {}, "每种题各算各的水平，按固定的份量合成总分：" + status.player.byMode.filter(function (x) { return stocked(x.mode); }).map(function (x) { return kindName(x.mode) + " " + Math.round(100 * x.weight) + "%"; }).join("，") + "。没打过的，照打过的水平打三折来估：只打一种，选得再好也只到 1900 分上下，几种都打才上得去。"),
        h("li", {}, "单项榜：每种题各有一张，分也另外算，和总榜的积分是两个数。最上面的机器队写的是按题胜率：同一道题两边得的不一样的，它多得的占几成；总榜上写的是按轮胜率。换了人当擂主，他在每张单项榜的最上面另有一行，写着他在这张榜上第几名。单项分只看这一种题，综合里答到的也算，别的题打得怎样不掺进来；每答一题，两个分各动了多少都写着。立直和副露各算各的水平，再按固定的份量合起来，和两样各打一半的人一样算。亲手答满 " + C.LISTED + " 题、两样各至少 " + C.EACH_SIDE + " 题就上榜；只有副露的几种，答满 " + C.LISTED + " 题就行。名次和总榜一个规矩：答满 " + FEW + " 题才排，分立直、副露的，两样还要各至少 " + C.FEW_SIDE + " 题。"),
        h("li", {}, "单项榜准不准，拿模拟的选手量过：打满 " + FEW + " 题，随便挑两个人，大约四回里有三回排得对先后；打满 100 题有八成多，和总榜差不多准。两个水平很接近的人，20 题分不出高下，300 题也只有六七成把握。不到 " + FEW + " 题，或者立直、副露有一样不到 " + C.FEW_SIDE + " 题的，标着“题少”，不排名次。答题数和正确率照当时打的写，后来停用的题也在里面，只是不动分。"),
        h("li", {}, "pass：开局每 10 题送 1 次，以后每答对一题多 1 次（一点读要得一半以上）。pass 掉的题按您自己的水平打折算，起先折掉三成；一种玩法 pass 得越多，折得越多。头一题就 pass 大约少十几分，答过十来题以后七八分，五十题以后一两分。"),
        status.idleHours ? h("li", {}, "时限：" + idleWords() + "答一题、pass 一题、翻开下一题，都从头再算 " + status.idleHours + " 小时。到了时间，桌上没答的那一题按答错扣分，还没翻开的不算。退出、关掉网页都不要紧，时间没到，回来接着打。") : null,
        h("li", {}, "一道题只给一个人算分：题目先出没人见过的，新题出完了才出旧题，旧题不动分。发给您的这一轮，别人这时候抽不到。做过的题不会再出。停用的题，答过它的人都不再动分，答题数和正确率里还留着；改过以后换个题号重出的，还算同一道题，做过、看过的人不会再碰到。" + (status.quota ? "每人每天最多打 " + status.quota.perDay + " 题。" : "")),
        h("li", {}, "榜上的名字就是首页的昵称。" + (status.naming && status.naming.open ? "想改在首页改，只能改一次。" : "")))));
    screen("rules");
  }
  /* 每打完一轮的分数连成一条线 */
  function curve(rounds, now) {
    /* 从现在的分往回减，这样只列得出最近一段的时候也对得上 */
    var list = rounds.slice().reverse(), sum = now - list.reduce(function (n, x) { return n + x.gain; }, 0), from = sum, dots = [from].concat(list.map(function (x) { sum += x.gain; return sum; })), low = Math.min.apply(null, dots.concat(START)), high = Math.max.apply(null, dots.concat(START)), pad = Math.max(40, (high - low) * .15), W = 1000, H = 170, NS = "http://www.w3.org/2000/svg";
    function X(i) { return 14 + (W - 28) * i / Math.max(1, dots.length - 1); }
    function Y(v) { return H - 12 - (H - 24) * (v - low + pad) / (high - low + 2 * pad); }
    function el(tag, attrs, text) { var e = document.createElementNS(NS, tag); Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); }); if (text) { var t = document.createElementNS(NS, "title"); t.textContent = text; e.append(t); } return e; }
    var svg = el("svg", { viewBox: "0 0 " + W + " " + H, class: "curve", role: "img", "aria-label": "分数走势，从 " + points(from) + " 分到 " + points(sum) + " 分" });
    svg.append(el("line", { x1: 14, x2: W - 14, y1: Y(START), y2: Y(START), class: "base" }), el("polyline", { points: dots.map(function (v, i) { return X(i) + "," + Y(v); }).join(" ") }));
    dots.forEach(function (v, i) { if (dots.length <= 60 || i === dots.length - 1) svg.append(el("circle", { cx: X(i), cy: Y(v), r: i === dots.length - 1 ? 7 : 4 }, (i ? "第 " + i + " 轮后 " : "开始 ") + points(v) + " 分")); });
    return h("div", { class: "trend" }, svg, h("p", {}, "虚线是起步的 " + START + " 分。每打完一轮一个点，最高 " + points(Math.max.apply(null, dots)) + "，最低 " + points(Math.min.apply(null, dots)) + "，最近一轮打完是 " + points(sum) + "。"));
  }
  function record() {
    return api.record().then(function (r) {
      var me = r.player, groups = {};
      r.places.forEach(function (x) { var key = x.mode + "|" + x.sit, g = groups[key] = groups[key] || { mode: x.mode, sit: x.sit, n: 0, better: 0, worse: 0 }; g.n += x.n; g.better += x.better; g.worse += x.worse; });
      var rows = Object.keys(groups).map(function (key) { return groups[key]; }).sort(function (a, b) { return (b.better - b.worse) / b.n - (a.better - a.worse) / a.n; });
      badge(me);
      $("record").replaceChildren.apply($("record"), [
        h("div", { class: "tiles3" }, [["积分", me.answered ? points(me.points) : "—", me.answered ? "上下 " + points(me.spread) : ""], ["名次", me.rank ? "第 " + me.rank + " 名" : "—", me.rank ? "只在人类队里排" : me.more ? "再答 " + me.more + " 题就排" : ""], ["正确率", me.answered ? percent(me.proof.got) : "—", me.answered ? "机器队同题 " + percent(me.proof.theirs) : ""], ["判断", me.answered ? percent(me.proof.chose) : "—", me.answered ? "每题都选最好的是 100%" : ""], ["各轮", tally(me)], ["答了", points(me.answered) + " 题"]].map(function (x) { return h("div", {}, h("span", {}, x[0]), h("b", {}, x[1], x[2] ? h("small", {}, x[2]) : null)); })),
        ledgerEl(me.ledger),
        r.rounds.length ? h("section", { class: "panel" }, h("h3", {}, "分数走势"), curve(r.rounds, me.points - r.pending)) : null,
        h("section", { class: "panel" }, h("h3", {}, "各种题的单项分", h("small", {}, "和单项榜上的是同一个数")),
          h("div", { class: "modes" }, me.byMode.filter(function (x) { return stocked(x.mode); }).map(function (x) {
            return h("div", {}, h("b", {}, kindName(x.mode), h("small", {}, "占 " + Math.round(100 * x.weight) + "%")), h("div", { class: x.answered ? "bar" : "bar blank" }, h("i", { style: "width:" + Math.min(100, (x.answered ? x.alone : x.points) / 25) + "%" })), h("strong", {}, x.answered ? points(x.alone) : "未测"), h("span", {}, x.answered ? (onlyOf(x.sides) ? "只打过" + onlyOf(x.sides) + "，" : "") + "答了 " + points(x.answered) + " 题" + (x.rank ? "，单项第 " + x.rank + " 名" : x.need.n ? "，" + needWords(x.need) + "上单项榜" : x.listed ? "，" + needWords(x.due) + "排单项名次" : "") : "先按 " + points(x.points) + " 分估"));
          })), h("p", { class: "empty" }, me.answered ? "您答了 " + points(me.proof.n) + " 题，积分里真中没中占 " + percent(me.proof.real) + "，选得好不好占 " + percent(1 - me.proof.real) + "。打得越多，真中没中占得越重。" : "题少的时候积分主要看选得好不好，打得越多，真中没中占得越重。"),
          h("p", { class: "empty" }, "单项分只看这种玩法自己的题，立直、副露按固定的份量合起来。总分按上面写的几成合起来，题少的玩法先往您别的玩法的水平靠一点，所以不正好是单项分的平均。没打过的玩法，先照打过的水平打三折来估：只打一种，选得再好总分也只到 1900 分上下；想再往上就得几种都打。")),
        h("section", { class: "panel" }, h("h3", {}, "在哪里赢了机器队", h("small", {}, "两边都答了的题，一题一题比")),
          rows.length ? h("div", { class: "places" }, rows.map(function (g) {
            var even = g.n - g.better - g.worse;
            return h("div", { class: "place" + (g.better > g.worse ? " ahead" : "") }, h("b", {}, kindName(g.mode), h("small", {}, SITS[g.sit] + "，" + g.n + " 题")), h("div", { class: "split" }, h("i", { class: "w", style: "flex:" + g.better }), h("i", { class: "e", style: "flex:" + even }), h("i", { class: "l", style: "flex:" + g.worse })), h("span", {}, "您赢 " + g.better + "　一样 " + even + "　机器队赢 " + g.worse));
          })) : h("p", { class: "empty" }, "打完一轮，这里就会记下您在哪些题上赢了机器队。")),
        h("section", { class: "panel" }, h("h3", {}, "每一轮"),
          r.rounds.length ? h("div", { class: "rounds" }, r.rounds.map(function (x) {
            var blank = x.closed === 0; /* 一题没答、也没有 pass 过的，没有东西可以翻看 */
            return h(blank ? "div" : "button", { type: blank ? null : "button", class: x.result, on: blank ? null : { click: function () { reopen(x.id, "record", function (error) { $("recordMessage").textContent = error.message; }); } } },
              h("time", {}, new Date(x.endedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })), h("b", {}, nameOf(x), h("small", {}, x.result === "resigned" ? "答了 " + x.answered + " / " + x.size + " 题" : x.size + " 题")), h("strong", {}, x.mine + " 比 " + x.machine), h("em", {}, RESULTS[resultOf(x)]), h("span", { class: x.gain > 0 ? "up" : x.gain < 0 ? "down" : "" }, isPlain(x) ? "不计积分" : signed(x.gain) + " 分"));
          })) : h("p", { class: "empty" }, "还没有战绩。"), r.listed && r.rounds.length >= r.listed ? h("p", { class: "empty" }, "只列最近 " + r.listed + " 轮，积分和战绩算的是全部。") : null, h("p", { class: "message", id: "recordMessage" }))].filter(Boolean));
      screen("record");
    }, failed("record"));
  }
  Array.prototype.forEach.call(document.querySelectorAll("#tabs button"), function (el) { el.addEventListener("click", { lobby: lobby, record: record, clues: clues, rules: rules }[el.getAttribute("data-to")]); });
  /* 同一个浏览器里别的网页开了擂、打完了：这一页的线索表、旧题的依据跟着锁上、放开。回到这一页的时候再问一遍服务器 */
  function follow(on) {
    elsewhere = on;
    if ($("clues").classList.contains("is-active")) clues();
    else if (round && $("play").classList.contains("is-active")) {
      if (!on && round.over && round.items.some(function (item) { return item.later; })) api.round(round.roundId).then(function (r) { var i = at; round = adopt(r.over); view(i); }, drawAsk);
      else drawAsk();
    }
  }
  window.addEventListener("storage", function (event) { var x; if (event.key !== "arena-busy") return; try { x = JSON.parse(event.newValue); } catch (e) { x = null; } if (x && !(round && !round.over && round.roundId === x.id)) follow(Boolean(x.on)); });
  document.addEventListener("visibilitychange", function () { if (document.hidden) return; if ($("clues").classList.contains("is-active")) clues(); else if (here === "lobby" && status && status.unfinished) recheck(); });
  $("startBtn").addEventListener("click", function () { if (status) askReady(current()); });
  $("readyYes").addEventListener("click", function () { closeReady(true); });
  $("readyNo").addEventListener("click", function () { closeReady(false); });
  setInterval(refreshFront, 30000);
  /* 牌图先备好，进牌桌时不会空着 */
  var stock = ["back", "back2", "0m", "0p", "0s"].concat("mps".split("").reduce(function (list, suit) { return list.concat([1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (n) { return n + suit; })); }, []), [1, 2, 3, 4, 5, 6, 7].map(function (n) { return n + "z"; })).map(function (code) { var img = new Image(); img.src = art(code); return img; });
  $("showCalled").checked = showCalled; $("goneKey").hidden = showCalled;
  $("showCalled").addEventListener("change", function () { showCalled = $("showCalled").checked; $("goneKey").hidden = showCalled; keep(CALLED, showCalled); drawTable(); });
  $("back").addEventListener("click", function () { seek(cursor - 1); });
  $("forth").addEventListener("click", function () { seek(cursor + 1); });
  $("seek").addEventListener("input", function () { seek(Number($("seek").value)); });
  document.querySelector(".scene").addEventListener("pointerover", light);
  document.querySelector(".scene").addEventListener("pointerleave", light);
  document.addEventListener("keydown", function (event) {
    if (!$("ready").hidden) { if (event.key === "Escape") closeReady(false); return; }
    if (!round || !$("play").classList.contains("is-active") || event.target === $("seek")) return;
    var item = round.items[at], number = Number(event.key);
    if (!item) return;
    if (event.key === "ArrowLeft") seek(cursor - 1);
    else if (event.key === "ArrowRight") seek(cursor + 1);
    else if (event.key === "Enter" && event.target.tagName !== "BUTTON") { if (item.done) next(); else submit(); }
    else if (LOOK) return;
    else if (!item.done && C.onDial(item.q.mode)) {
      if (busy || event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^[0-9]$/.test(event.key)) typeIn(event.key);
      else if (event.key === "Backspace" || event.key === "Delete" || event.key === "Escape") erase(event.key !== "Backspace");
    }
    else if (!item.done && item.q.options && item.q.options.length <= 4 && number >= 1 && number <= item.q.options.length) choose(item.q.options[number - 1]);
  });

  /* ---------- 和服务器说话 ---------- */
  function serverApi() {
    var csrf = "", WAITS = [700, 1000, 1500, 2000, 3000, 4000];
    /* 网站更新的时候会断一两秒，门口回 502：话还没有递到，等一等自己再递，答题的人不用管。等了十几秒还不行才告诉他。
       递到了、只是回话丢了的，再递一次服务器会认出这题答过了，不会算两遍 */
    function call(method, path, body, tried) {
      return fetch("/api/arena/" + path, { method: method, credentials: "same-origin", headers: body ? { "Content-Type": "application/json", "X-CSRF-Token": csrf } : {}, body: body ? JSON.stringify(body) : undefined })
        .then(function (res) {
          var n = tried || 0;
          if (res.status >= 502 && res.status <= 504) { if (n === WAITS.length) throw new Error("网站正在更新，请过一会儿再点一次。"); return new Promise(function (go) { setTimeout(go, WAITS[n]); }).then(function () { return call(method, path, body, n + 1); }); }
          return res.json().then(function (data) { if (data.csrf) csrf = data.csrf; if (!res.ok) throw Object.assign(new Error(data.error || "网络出错了，请再试一次。"), { late: data.late }); return data; });
        });
    }
    return { status: function () { return call("GET", "status?hold=1"); } /* hold：这个页面会自己来要下一题 */, next: function (body) { return call("POST", "next", body); }, start: function (body) { return call("POST", "start", body); }, answer: function (body) { return call("POST", "answer", body); }, pass: function (body) { return call("POST", "pass", body); }, resign: function (body) { return call("POST", "resign", body); }, name: function (body) { return call("POST", "name", body); },
      board: function () { return call("GET", "board"); }, modes: function (mode) { return call("GET", "modes?mode=" + encodeURIComponent(mode)); }, record: function () { return call("GET", "record"); }, round: function (id) { return call("GET", "round?id=" + encodeURIComponent(id)); }, clues: function () { return call("GET", "clues"); } };
  }
  /* 正在打的一轮，隔几秒再问一次：您又答了一题，正看着最后一题的就跟过去，翻着前面的不打扰 */
  function watch() {
    return LOOK.load().then(function (r) {
      var first = !round, last = first || at === round.items.length - 1, stamp = r.over.closed.length + (r.over.question ? "+" : "") + (r.over.opened ? "!" : ""); /* 答了几题，下一题翻开了没有，打完了没有 */
      if (!first && stamp === round.stamp) return;
      status = r.status; round = adopt(r.over); round.stamp = stamp; round.who = r.line.name; round.asked = r.questions; round.issuedAt = r.issuedAt; cameFrom = "look"; badge(r.line); LOOK.told(r, first);
      if (last) { if (round.over) finish(); else view(round.items.length - 1); } else if (here === "play") drawDuel();
    });
  }
  if (LOOK) LOOK.to = function (i) { if (round && round.items[i]) view(i); };
  var begin = LOOK ? function () { return LOOK.start(watch); } : lobby;
  Promise.all(stock.map(function (img) { return img.decode ? img.decode().catch(function () { /* 用到时再下 */ }) : null; })).then(begin, begin);
})();
