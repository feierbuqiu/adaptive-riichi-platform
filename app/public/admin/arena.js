/* 后台的读牌擂台，四页：
     现场：谁正在答、答到第几题、刚答的对没对，放着没打完的还有多久判负，新起的昵称，最近两周有多热闹；自己更新；
     选手：积分、正确率、胜负画成条，点一个人看他的分数走势、哪种题强哪种弱、打过的每一轮；改名、下榜都在这里；
     轮次：打过的每一轮，一题一个点，点开就在擂台的牌桌上看他是怎么答的（/admin/round）；
     题目：人和机器队哪种题谁准，新题还剩多少，查题、下架。
   数据都从 /api/admin/arena/ 来。登录、弹窗、提示用后台本来的（admin.js 交出来的 AdminDesk），表格的列宽、先后由 table.js 管 */
(function () {
  "use strict";
  const D = window.AdminDesk, T = window.PracticeTiles, root = document.getElementById("arenaDesk"), { api, modal, toast, guard } = D;
  const EVERY = 5000, REST = 10 * 60000; // 现场多久更新一次；多久没有动静就先停
  const THEMES = { four: ["读铳牌", "四选一"], single: ["读铳牌", "单项填空"], multi: ["读铳牌", "一点读"], ready: ["读听牌", "差几步"], who: ["读听牌", "谁听牌"], yaku: ["读手役", "单项填空"], flush: ["读手役", "真假染手"], held: ["读手牌", "四选一"], heldfill: ["读手牌", "单项填空"], wall: ["读山存量", ""], value: ["读打点", "四选一"], valuefill: ["读打点", "单项填空"], steps: ["差几步", "三选一，停用"] };
  const SITS = { riichi: "立直", open: "副露" }, RESULTS = { win: ["人赢", "you"], draw: ["打平", "even"], loss: ["机器队赢", "team"], resigned: ["认输", "team"], late: ["超时判负", "late"] };
  const WORDS = { yaku: { tanyao: "断幺", haku: "役牌 白", hatsu: "役牌 发", chun: "役牌 中", round: "场风", seat: "自风", honitsu: "混一色", chinitsu: "清一色", toitoi: "对对和", sanshoku: "三色同顺", ittsu: "一气通贯", chanta: "混全带幺九", junchan: "纯全带幺九", sanankou: "三暗刻", doukou: "三色同刻", honroutou: "混老头", shousangen: "小三元", none: "其他", yakuhai: "役牌", other: "别的" }, flush: { yes: "真的", no: "假的" }, ready: { yes: "听了", no: "没听", 0: "听牌", 1: "一向听", 2: "两向听", 3: "三向听以上" }, steps: { 0: "听牌", 1: "一向听", 2: "两向听以上" } };

  // ---------- 小工具 ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) { if (value == null || value === false) continue; if (key === "on") for (const [name, run] of Object.entries(value)) el.addEventListener(name, run); else el.setAttribute(key, value === true ? "" : value); }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
    return el;
  }
  function s(tag, attrs, ...kids) { const el = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attrs || {})) el.setAttribute(key, value); el.append(...kids); return el; }
  const $ = (sel) => root.querySelector(sel), pad = (n) => String(n).padStart(4, "0"), pct = (x) => (x == null ? "—" : Math.round(100 * x) + "%"), signed = (n) => (n > 0 ? "+" : "") + n, round1 = (x) => Math.round(10 * x) / 10;
  const clock = (iso) => (iso ? new Date(iso).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "—");
  const span = (ms) => { const m = Math.floor(ms / 60000), hours = Math.floor(m / 60); return ms < 60000 ? Math.max(0, Math.round(ms / 1000)) + " 秒" : hours >= 48 ? Math.floor(hours / 24) + " 天" : hours ? hours + " 小时" + (hours < 10 && m % 60 ? " " + (m % 60) + " 分" : "") : m + " 分钟"; };
  const secs = (x) => (x == null ? "—" : x < 100 ? Math.round(x) + " 秒" : span(x * 1000));
  let skew = 0; const now = () => Date.now() + skew;
  /* 会走的时间：多久以前，还剩多久。每秒改一次字，不重画 */
  const ago = (iso) => h("time", { "data-ago": iso, title: clock(iso) }, span(now() - Date.parse(iso)) + "前"), toGo = (iso) => (Date.parse(iso) > now() ? "还有 " + span(Date.parse(iso) - now()) : "马上"), till = (iso) => h("time", { "data-till": iso, title: clock(iso) }, toGo(iso));
  setInterval(() => { if (!on()) return; root.querySelectorAll("time[data-ago]").forEach((el) => { el.textContent = span(now() - Date.parse(el.dataset.ago)) + "前"; }); root.querySelectorAll("time[data-till]").forEach((el) => { el.textContent = toGo(el.dataset.till); }); }, 1000);
  const kindName = (mode) => (THEMES[mode] || [mode, ""]).filter(Boolean).join(" "), roundName = (r) => (r.modes ? r.modes.map(kindName).join("、") : r.mode === "mix" ? "综合" : kindName(r.mode)), look = (id, seq) => "/admin/round?id=" + encodeURIComponent(id) + (seq == null ? "" : "&q=" + (seq + 1));
  const button = (words, run, cls) => h("button", { type: "button", class: cls || "mini-btn", on: { click: guard(async (e) => run(e)) } }, words), panel = (title, note, ...body) => h("section", { class: "panel admin-panel desk-panel" }, h("div", { class: "panel-head" }, h("div", {}, h("h2", {}, title), note ? h("p", { class: "muted-line" }, note) : null)), ...body), empty = (words) => h("p", { class: "message" }, words), wrap = (table) => h("div", { class: "table-wrap" }, table);
  const outcome = (r) => (r.status === "active" ? [r.waiting ? "还没翻题" : "没打完", "live"] : RESULTS[r.late ? "late" : r.result] || ["作废", "even"]), pill = ([words, cls]) => h("span", { class: "tag-" + cls }, words), who = (x) => h("button", { type: "button", class: "who", on: { click: () => go("player", x.number) } }, h("b", {}, h("bdi", {}, x.name)), h("small", {}, pad(x.number) + " 号"));

  /* 牌画成牌，别的写成字 */
  const tileName = (code) => (code[1] === "z" ? "东南西北白发中"[Number(code[0]) - 1] : (code[0] === "0" ? "红5" : code[0]) + { m: "万", p: "筒", s: "索" }[code[1]]);
  const tile = (code) => h("img", { class: "mini-tile", src: T.src(code), alt: tileName(code), title: tileName(code) });
  function answer(value, q) {
    if (value == null) return h("span", { class: "none" }, "—");
    const list = [].concat(value), one = (x) => (/^[0-9][mpsz]$/.test(x) ? tile(x) : WORDS[q.mode] ? WORDS[q.mode][x] || x : x === "yes" ? "听了" : x === "no" ? "没听" : q.mode === "valuefill" || (q.mode === "value" && Number(x) > 4) ? x + " 点" : ["自己", "下家", "对家", "上家"][(Number(x) - q.me + 4) % 4]);
    return h("span", { class: "said" }, list.flatMap((x, i) => { const y = one(String(x)); return i && typeof y === "string" ? ["、", y] : [y]; }));
  }
  const full = (mode) => (mode === "multi" ? 10 : 1), gotOf = (mode, points) => (!points ? "miss" : points < full(mode) ? "part" : "hit"), SIGN = { hit: "✓", part: "△", miss: "×", pass: "P", given: "—" };
  const sign = (cls, title) => h("i", { class: "dot " + cls, title }, SIGN[cls]);
  /* 一轮一条：一题一个点，上面是人，下面是机器队 */
  function dots(r) {
    const state = (x) => (x.given ? "given" : x.passed ? "pass" : gotOf(x.mode, x.points)), words = { hit: "对", part: "对了一部分", miss: "没中", pass: "pass", given: "没有作答，按答错算" };
    const cells = r.marks.map((x, i) => h("a", { href: look(r.id, x.given ? null : i), target: "_blank", title: `第 ${i + 1} 题，${kindName(x.mode)}：${words[state(x)]}${x.given ? "" : "，用时 " + secs(x.seconds)}` }, sign(state(x)), h("i", { class: "dot small " + (x.dropped ? "pass" : gotOf(x.mode, x.machine)) }))), rest = r.status === "active" ? Math.max(0, r.size - r.answered) : 0;
    return h("div", { class: "dots" + (r.marks.length + rest > 26 ? " many" : "") }, cells, Array.from({ length: rest }, (_, i) => h("span", { title: i ? "" : r.waiting ? "尚未翻开" : "正在答这一题" }, h("i", { class: "dot todo" + (i || r.waiting ? "" : " now") }))));
  }
  const score = (r) => h("span", { class: "score" }, h("b", {}, String(r.mine)), " 比 ", h("b", {}, String(r.machine)));
  /* 两边的正确率画在一条上：绿条是人，蓝线是机器队在同样的题上 */
  const versus = (got, theirs) => h("div", { class: "versus", title: `他对了 ${pct(got)}，机器队在同样的题上 ${pct(theirs)}` }, h("div", { class: "track" }, h("i", { style: `width:${100 * got}%` }), h("u", { style: `left:${100 * theirs}%` })), h("span", {}, h("b", {}, pct(got)), h("small", {}, "机 " + pct(theirs))));
  const wdl = (x) => { const all = x.won + x.drawn + x.lost; return h("div", { class: "wdl", title: `${x.won} 胜 ${x.drawn} 平 ${x.lost} 负` }, all ? h("div", { class: "track" }, [["you", x.won], ["even", x.drawn], ["team", x.lost]].filter((y) => y[1]).map(([cls, n]) => h("i", { class: cls, style: `flex:${n}` }))) : null, h("span", {}, all ? `${x.won} 胜 ${x.drawn} 平 ${x.lost} 负` : "还没打完过")); };

  // ---------- 翻页、换页 ----------
  const PAGES = { live: "现场", players: "选手", rounds: "轮次", questions: "题目" }, find = { players: { q: "", show: "all", sort: "", dir: "down", page: 1 }, rounds: { q: "", show: "all", sort: "ended", dir: "down", page: 1 } };
  let page = "live", person = null, touched = Date.now(), last = {}, asked = 0;
  const on = () => root.closest(".admin-pane").classList.contains("is-active") && !document.hidden;
  async function go(to, number) { page = to; person = number || null; last = {}; drawTop(); $("#deskBody").replaceChildren(h("p", { class: "message" }, "正在取…")); await guard(SHOW[to])(); if (to === "player") root.scrollIntoView({ block: "start" }); }
  function drawTop() {
    $("#deskTop").replaceChildren(h("nav", { class: "desk-tabs", role: "tablist" }, Object.entries(PAGES).map(([key, words]) => h("button", { type: "button", role: "tab", "aria-selected": String(page === key || (page === "player" && key === "players")), on: { click: () => go(key) } }, words))), h("span", { class: "beat", id: "deskBeat" }));
    beat();
  }
  function beat() { const el = $("#deskBeat"); if (!el) return; const off = page !== "live", rest = Date.now() - touched > REST; el.className = "beat" + (off ? " off" : rest ? " rest" : ""); el.textContent = off ? "" : rest ? "十分钟没有动静，先停了。动一下鼠标就接着更新" : "自动更新，每 " + EVERY / 1000 + " 秒一次"; }
  ["pointermove", "pointerdown", "keydown", "wheel"].forEach((name) => document.addEventListener(name, () => { const slept = Date.now() - touched > REST; touched = Date.now(); if (slept) { beat(); if (on() && page === "live") guard(SHOW.live)(); } }, { passive: true }));
  setInterval(() => { beat(); if (on() && page === "live" && Date.now() - touched <= REST) SHOW.live().catch(() => { /* 下一次再试 */ }); }, EVERY);
  /* 没有变的一块不重画，看到一半不会跳 */
  function put(id, data, make) { const key = JSON.stringify(data), box = $("#" + id); if (!box || last[id] === key) return; last[id] = key; box.replaceChildren(...[make(data)].flat().filter(Boolean)); }
  function pager(d, turn) { return d.pages < 2 ? h("p", { class: "pager" }, "一共 " + d.total) : h("div", { class: "pager" }, h("button", { type: "button", class: "mini-btn", disabled: d.page <= 1, on: { click: () => turn(d.page - 1) } }, "上一页"), `第 ${d.page} / ${d.pages} 页，一共 ${d.total}`, h("button", { type: "button", class: "mini-btn", disabled: d.page >= d.pages, on: { click: () => turn(d.page + 1) } }, "下一页")); }
  /* 表头：点一下排序，再点一下倒过来 */
  function head(list, state, again) { return h("thead", {}, h("tr", {}, list.map(([name, key, cls]) => h("th", { scope: "col", class: cls, "data-name": name, "aria-sort": key && state.sort === key ? (state.dir === "up" ? "ascending" : "descending") : null }, key ? h("button", { type: "button", class: "sort", on: { click: () => { Object.assign(state, state.sort === key ? { dir: state.dir === "up" ? "down" : "up" } : { sort: key, dir: "down" }, { page: 1 }); guard(again)(); } } }, name, h("i", {}, state.sort === key ? (state.dir === "up" ? "▲" : "▼") : "↕")) : name)))); }
  const row = (cells, cls) => h("tr", { class: cls }, cells.map((x) => h("td", {}, x)));
  let typing; const search = (state, words, again) => h("input", { class: "admin-input", type: "search", placeholder: words, "aria-label": words, value: state.q, on: { input: (e) => { state.q = e.target.value.trim(); state.page = 1; clearTimeout(typing); typing = setTimeout(guard(again), 250); } } });
  const pick = (state, list, again) => h("select", { class: "admin-input admin-select", on: { change: (e) => { Object.assign(state, { show: e.target.value, page: 1 }); guard(again)(); } } }, list.map(([value, words]) => h("option", { value, selected: state.show === value }, words)));

  // ---------- 现场 ----------
  const fresh = (d) => d.names.filter((x) => Date.parse(d.now) - Date.parse(x.at) < 86400000);
  async function live() {
    const turn = (asked += 1), d = await api("/api/admin/arena/live"); if (page !== "live" || turn !== asked) return;
    skew = Date.parse(d.now) - Date.now();
    const box = $("#deskBody");
    if (!box.querySelector("#liveTiles")) {
      last = {};
      box.replaceChildren(h("div", { class: "tiles", id: "liveTiles" }), h("div", { class: "desk-two" },
        h("div", { class: "stack" }, h("section", { class: "panel admin-panel desk-panel" }, h("h2", {}, "正在打擂"), h("div", { id: "livePlaying" })), h("section", { class: "panel admin-panel desk-panel" }, h("div", { id: "liveTrend" }))),
        h("div", { class: "stack" }, h("section", { class: "panel admin-panel desk-panel" }, h("h2", {}, "刚刚答的"), h("div", { id: "liveFeed", class: "feed" })), h("section", { class: "panel admin-panel desk-panel" }, h("h2", {}, "新起的昵称"), h("div", { id: "liveNames" })))),
        h("section", { class: "panel admin-panel desk-panel" }, h("h2", {}, "放着没打完的"), h("p", { class: "muted-line" }, "放着 " + d.idleHours + " 小时不动，自动判负；桌上没答的那一题按答错扣分，还没翻开的不算。"), h("div", { id: "liveLeft" }), h("div", { id: "liveMore" })));
      guard(trend)();
    }
    const playing = d.rounds.filter((r) => r.playing), left = d.rounds.filter((r) => !r.playing), t = d.today, y = d.yesterday;
    put("liveTiles", { p: d.playing, l: d.left, first: left[0]?.deadline, t, y, w: d.waiting, n: fresh(d).length }, (x) => [
      tileBox("正在打擂", x.p, "人", "五分钟里动过的", x.p ? "is-live" : ""), tileBox("今天来打的", t.players, "人", "昨天 " + y.players + " 人"), tileBox("今天答了", t.answers, "题", "昨天 " + y.answers + " 题"),
      tileBox("今天打完", t.won + t.drawn + t.lost, "轮", `人赢 ${t.won}，平 ${t.drawn}，机器队赢 ${t.lost}`), tileBox("放着没打完", x.l, "轮", x.first ? ["最早的一轮", till(x.first), "判负"] : "都打完了"),
      tileBox("等您看看", x.w, "件", x.w ? "成绩异常" : "今天新起昵称 " + x.n + " 个", x.w ? "is-due" : "", x.w ? () => { find.players.show = "waiting"; go("players"); } : null),
    ]);
    put("livePlaying", playing, (list) => (list.length ? h("div", { class: "cards" }, list.map(card)) : empty("现在没有人在打擂。有人开打，这里自己会出来。")));
    put("liveFeed", d.answers.slice(0, 10), (list) => (list.length ? list.map(said) : empty("还没有人答过题。")));
    put("liveNames", d.names, names);
    put("liveLeft", left, (list) => (list.length ? wrap(h("table", { class: "left-table" }, head([["选手"], ["玩法"], ["每一题"], ["比分"], ["停在"], ["放了多久"], ["判负"], ["看"]], {}), h("tbody", {}, list.map((r) => row([who(r), roundLine(r), dots(r), score(r), asking(r), ago(r.issuedAt), till(r.deadline), seeing(r, "翻开看")]))))) : empty("没有。")));
    put("liveMore", d.left - left.length, (n) => (n > 0 ? h("p", { class: "muted-line" }, "只列了最急的 " + left.length + " 轮，另外还有 " + n + " 轮，在“轮次”里选“没打完的”都看得到。") : null));
  }
  const tileBox = (label, n, unit, note, cls, run) => h(run ? "button" : "div", { class: "tile-box " + (cls || ""), type: run ? "button" : null, on: run ? { click: run } : null }, h("span", {}, label), h("b", {}, String(n), h("small", {}, unit)), h("em", {}, note));
  const seeing = (r, words) => h("a", { class: "mini-btn see", href: look(r.id), target: "_blank" }, words), roundLine = (r) => h("div", { class: "what" }, h("b", {}, roundName(r)), h("small", {}, `${r.size} 题，${r.sits.map((x) => SITS[x]).join("、")}，${r.rooms.map((x) => x.toUpperCase()).join("、")} 桌`)), asking = (r) => r.waiting ? h("div", { class: "what" }, "看解释，未翻下一题") : h("div", { class: "what" }, h("b", {}, "第 " + (r.marks.length + 1) + " 题"), h("small", {}, r.asked && r.asked.mode ? kindName(r.asked.mode) : ""));
  function card(r) {
    const lead = r.mine - r.machine;
    return h("article", { class: "live-card" }, h("header", {}, who(r), h("span", { class: "pts" }, String(r.points), h("small", {}, "分"))), h("p", {}, h("b", {}, roundName(r)), `，${r.size} 题，` + (r.waiting ? "正在看解释，未翻下一题" : `正在答第 ${r.marks.length + 1} 题`), r.asked.mode && r.mode === "mix" ? h("small", {}, kindName(r.asked.mode) + "，" + SITS[r.asked.sit]) : null), dots(r),
      h("footer", {}, h("span", {}, score(r), h("small", { class: lead > 0 ? "up" : lead < 0 ? "down" : "" }, lead > 0 ? "人领先" : lead < 0 ? "机器队领先" : "打平")), h("span", { class: "last" }, ago(r.issuedAt), r.marks.length ? "答的上一题" : "开的擂"), seeing(r, "看直播")));
  }
  function said(x) {
    const cls = x.given ? "given" : x.passed ? "pass" : gotOf(x.mode, x.points);
    return h("a", { class: "said-row", href: look(x.round, x.given ? null : x.seq), target: "_blank" }, sign(cls), h("div", {}, h("b", {}, h("bdi", {}, x.name)), h("small", {}, kindName(x.mode) + "，" + (SITS[x.sit] || ""))),
      x.given ? h("span", { class: "words" }, x.late ? "超时判负" : "认输") : x.passed ? h("span", { class: "words" }, "pass") : h("span", { class: "words" }, "选 ", answer(x.answer, x), cls === "hit" ? null : ["　答案 ", answer(x.right, x)]),
      h("span", { class: "side" }, x.given || x.passed ? null : h("small", {}, "机器队 ", SIGN[gotOf(x.mode, x.machinePoints)]), h("small", {}, ago(x.at), x.given ? null : "，用时 " + secs(x.seconds))));
  }
  function names(list) {
    if (!list.length) return empty("还没有人起昵称。");
    return h("ul", { class: "names" }, list.map((x) => h("li", {}, h("div", {}, h("b", {}, h("bdi", {}, x.nickname)), h("small", {}, [x.number ? pad(x.number) + " 号，" : "没打过擂台，", ago(x.at)])), h("div", { class: "acts" }, button("改名", () => rename(x)), button("清掉", () => clear(x))))));
  }

  /* 一根柱子一天（或者一小时），鼠标停上去、键盘走到，写出那一天的数 */
  let scale = "day", busyDays = null;
  async function trend() { busyDays = await api("/api/admin/arena/trend"); drawTrend(); }
  function drawTrend() {
    const box = $("#liveTrend"), d = busyDays; if (!box || !d) return;
    let list;
    if (scale === "day") list = d.byDay.map((x) => { const at = new Date(Date.parse(d.from) + (d.days - 1 - x.back) * 86400000 + 8 * 3600000), name = `${at.getUTCMonth() + 1}/${at.getUTCDate()}`; return { name: x.back === 0 ? "今天" : name, n: x.answers, soft: x.back === 0, tip: [x.back === 0 ? "今天，到现在" : name, x.answers + " 题，" + x.players + " 人", `打完 ${x.won + x.drawn + x.lost} 轮：人赢 ${x.won}，平 ${x.drawn}，机器队赢 ${x.lost}`] }; });
    else { const by = new Map(d.hours.map((x) => [Date.parse(x[0]), x])), top = Math.floor(now() / 3600000) * 3600000; list = Array.from({ length: 24 }, (_, i) => { const at = top - (23 - i) * 3600000, x = by.get(at) || [0, 0, 0], hour = new Date(at).getHours(); return { name: i % 3 === 2 ? hour + " 点" : "", n: x[1], soft: i === 23, tip: [`${clock(new Date(at).toISOString())} 起一小时`, x[1] + " 题，" + x[2] + " 人"] }; }); }
    const most = Math.max(1, ...list.map((x) => x.n)), step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((x) => most / x <= 4) || 10000, top = Math.ceil(most / step) * step, tip = h("div", { class: "tip", hidden: true });
    const show = (el, x) => { tip.replaceChildren(...x.tip.map((words, i) => h(i ? "span" : "b", {}, words))); tip.hidden = false; const a = el.getBoundingClientRect(), b = plot.getBoundingClientRect(); tip.style.left = Math.min(b.width - tip.offsetWidth / 2, Math.max(tip.offsetWidth / 2, a.left - b.left + a.width / 2)) + "px"; };
    const plot = h("div", { class: "bars", on: { pointerleave: () => { tip.hidden = true; } } }, Array.from({ length: Math.round(top / step) }, (_, i) => h("s", { style: `bottom:${(100 * (i + 1) * step) / top}%` }, h("small", {}, String((i + 1) * step)))), list.map((x) => { const el = h("div", { class: "col" + (x.soft ? " soft" : ""), tabindex: "0", role: "img", "aria-label": x.tip.join("，"), on: { pointerenter: () => show(el, x), focus: () => show(el, x), blur: () => { tip.hidden = true; } } }, h("i", { style: `height:${(100 * x.n) / top}%` })); return el; }), tip);
    box.replaceChildren(h("div", { class: "panel-head" }, h("div", {}, h("h2", {}, scale === "day" ? "最近两周，每天答了几题" : "最近 24 小时，每小时答了几题"), h("p", { class: "muted-line" }, scale === "day" ? "一天从北京时间零点算起。浅色的是今天，还没过完。" : "钟点是您这边的时间。浅色的是这一个小时，还没过完。")), h("div", { class: "seg2" }, [["day", "两周"], ["hour", "24 小时"]].map(([key, words]) => h("button", { type: "button", "aria-pressed": String(scale === key), on: { click: () => { scale = key; drawTrend(); } } }, words)))), plot, h("div", { class: "bar-names" }, list.map((x) => h("span", {}, x.name))));
  }
  setInterval(() => { if (on() && page === "live" && Date.now() - touched <= REST) trend().catch(() => { /* 下一次再试 */ }); }, 60000);

  // ---------- 对一个人能做的事 ----------
  const nameApi = (x) => "/api/admin/identities/" + encodeURIComponent(x.identityId) + "/nickname", title = (x) => (x.nickname ? "“" + x.nickname + "”" : "") + (x.number ? (x.nickname ? "（" : "") + pad(x.number) + " 号" + (x.nickname ? "）" : "") : "");
  const again = async () => { last = {}; await SHOW[page](); };
  async function rename(x) {
    const name = await modal({ title: "改名", text: "给 " + title(x) + " 换一个昵称（2 到 16 个字）。改完他自己不能再动。", input: true, value: x.nickname || "", okText: "改成这个" });
    if (name === null) return; if (name.trim().length < 2) throw new Error("昵称至少 2 个字");
    const r = await api(nameApi(x), { method: "POST", body: { nickname: name.trim() } }); toast("改成了：" + r.displayNickname, "ok"); await again();
  }
  async function clear(x) { if (!(await modal({ title: "清掉昵称", text: "清掉 " + title(x) + " 的昵称，换回默认的名字。他可以在首页重新起一个。", okText: "清掉" }))) return; await api(nameApi(x), { method: "POST", body: { nickname: "" } }); toast("清掉了，他可以重新起", "ok"); await again(); }
  async function unlock(x) { await api(nameApi(x) + "/unlock", { method: "POST", body: {} }); toast("他可以自己再起一次", "ok"); await again(); }
  async function decide(x, action) {
    const ask = { hide: ["下榜", title(x) + " 不再出现在擂台的排行榜上，自己会看到“您的成绩暂时没有列进排行榜”。随时可以恢复。"], clear: ["放行", title(x) + " 的成绩您看过没有问题：放回榜上，以后也不再自动检查他。想重新开始自动检查，先下榜再点恢复上榜。"], split: ["不是同一人", title(x) + " 单独算一个人，不再和 " + pad(x.person) + " 号合着算。"] }[action];
    if (ask && !(await modal({ title: ask[0], text: ask[1], okText: ask[0] }))) return;
    await api("/api/admin/arena/players/" + encodeURIComponent(x.number), { method: "POST", body: { action } }); toast("好了", "ok"); await again();
  }
  function deeds(x) {
    const off = x.review === "hide" || x.review === "auto";
    return [["改名", () => rename(x)], x.nickname ? ["清掉昵称，让他重起", () => clear(x)] : null, x.nicknameLocked ? ["准他自己再改一次", () => unlock(x)] : null, null,
      x.excluded ? null : x.review === "auto" ? ["没问题，放行", () => decide(x, "clear")] : off ? ["恢复上榜", () => decide(x, "auto")] : null, x.excluded || x.review === "hide" ? null : [x.review === "auto" ? "确认下榜" : "下榜", () => decide(x, "hide"), "bad"], x.person !== x.number ? ["和 " + pad(x.person) + " 号不是同一人", () => decide(x, "split")] : null, ["账号：设备、练习、考试", () => D.openIdentity(x.identityId)]].filter(Boolean);
  }
  /* 一行只留一个“管理”，点开才是一串，行就不会被按钮撑高 */
  const sheet = h("div", { class: "deed-sheet", hidden: true, role: "menu" }); document.body.append(sheet);
  const shut = (e) => { if (e && sheet.contains(e.target)) return; sheet.hidden = true; document.removeEventListener("pointerdown", shut, true); document.removeEventListener("scroll", shut, true); };
  function manage(x) {
    return h("button", { type: "button", class: "mini-btn", "aria-haspopup": "menu", on: { click: (e) => {
      const at = e.currentTarget.getBoundingClientRect(); sheet.replaceChildren(h("p", {}, title(x)), ...deeds(x).map(([words, run, cls]) => h("button", { type: "button", role: "menuitem", class: cls, on: { click: () => { shut(); guard(run)(); } } }, words))); sheet.hidden = false;
      sheet.style.left = Math.max(8, Math.min(innerWidth - sheet.offsetWidth - 8, at.right - sheet.offsetWidth)) + "px"; sheet.style.top = (at.bottom + sheet.offsetHeight + 8 > innerHeight ? Math.max(8, at.top - sheet.offsetHeight - 6) : at.bottom + 6) + "px"; document.addEventListener("pointerdown", shut, true); document.addEventListener("scroll", shut, true);
    } } }, "管理 ▾");
  }
  function stateOf(x) {
    if (x.excluded) return ["全站剔除", "late"]; if (x.review === "auto") return ["成绩异常，等复核", "bad"]; if (x.review === "hide") return ["您下榜的", "late"]; if (!x.answered) return ["还没答题", "even"];
    if (x.why === "review") return ["同一人被查，连带下榜", "late"]; if (x.why === "other") return ["同一人的另一个号在榜", "even"]; if (x.why === "few") return ["在榜，题少不排名次" + (x.review === "clear" ? "，已放行" : ""), "even"]; return ["在榜" + (x.review === "clear" ? "，已放行" : ""), "you"];
  }

  // ---------- 选手 ----------
  async function players() {
    const f = find.players, d = await api("/api/admin/arena/players?" + new URLSearchParams({ q: f.q, show: f.show, page: f.page, sort: f.sort, dir: f.dir })); if (page !== "players") return;
    if (!$("#playersList")) $("#deskBody").replaceChildren(panel("选手", "点名字看他的分数走势和每一轮。点表头排序。", h("div", { class: "desk-find" }, search(f, "搜昵称、选手号或身份", players), pick(f, [["all", "全部选手"], ["live", "有一轮没打完的"], ["named", "起了昵称的，新起的在前"], ["waiting", "成绩异常，等您复核"], ["off", "下榜的"]], players)), h("div", { id: "playersList" })));
    $("#playersList").replaceChildren(d.players.length ? wrap(h("table", { class: "players-table" }, head([["名次"], ["选手"], ["积分", "points"], ["正确率", "got"], ["胜负", "won"], ["答题", "answered"], ["对机器队"], ["状态"], ["最近来过", "recent"], ["操作"]], f, players), h("tbody", {}, d.players.map((x) => row([
      x.rank ? h("span", { class: "rank" + (x.rank <= 3 ? " r" + x.rank : "") }, String(x.rank)) : "—",
      h("div", { class: "who-cell" }, who(x), x.person !== x.number ? h("small", {}, "和 " + pad(x.person) + " 号是同一人") : null),
      h("b", { class: "pts" }, String(x.points)), x.answered ? versus(x.got, x.theirs) : "—", wdl(x), h("div", { class: "what" }, h("b", {}, x.answered + " 题"), h("small", {}, x.seconds == null ? "" : "平均 " + secs(x.seconds))),
      x.ledger.n ? h("div", { class: "what" }, h("b", {}, x.ledger.lead ? (x.ledger.lead > 0 ? "领先 " : "落后 ") + Math.abs(x.ledger.lead) + " 题" : "不分上下"), h("small", {}, x.ledger.better === "you" ? "总账判他更准" : x.ledger.better === "machine" ? "总账判机器队更准" : "还分不出")) : "—",
      h("div", { class: "what" }, pill(stateOf(x)), x.live ? h("a", { class: "live-link", href: look(x.live.id), target: "_blank" }, x.live.waiting ? "还没翻下一题" : x.live.playing ? "正在答题" : "有一轮没打完") : null), ago(x.lastSeenAt), h("div", { class: "acts" }, button("看战绩", () => go("player", x.number)), manage(x)),
    ], x.live && x.live.playing ? "is-playing" : ""))))) : empty("没有符合的选手。"), pager(d, (n) => { f.page = n; guard(players)(); }));
  }

  // ---------- 一个选手 ----------
  let own = { rounds: 1, answers: 1 };
  async function player() {
    const n = person, [d, r, a] = await Promise.all([api(`/api/admin/arena/players/${n}/profile`), api(`/api/admin/arena/players/${n}/rounds?page=${own.rounds}`), api(`/api/admin/arena/players/${n}/answers?page=${own.answers}`)]); if (page !== "player" || person !== n) return;
    const x = d.player, facts = [["积分", x.points, x.rank ? "第 " + x.rank + " 名，上下 " + d.spread : "上下 " + d.spread], ["正确率", x.answered ? pct(d.proof.got) : "—", "机器队同题 " + pct(d.proof.theirs)], ["判断", x.answered ? pct(d.proof.chose) : "—", "每题都选最好的是 100%"], ["各轮", `${x.won} 胜 ${x.drawn} 平 ${x.lost} 负`, d.resigned ? "里面认输、超时 " + d.resigned + " 轮" : "没有认输过"], ["一题用时", secs(d.pace.middle), d.pace.middle == null ? "" : `一半的题在这以内，最快 ${secs(d.pace.least)}，最慢 ${secs(d.pace.most)}`]];
    $("#deskBody").replaceChildren(h("div", { class: "person-head" }, button("← 全部选手", () => go("players"), "ghost-btn"), h("div", {}, h("h2", {}, h("bdi", {}, x.name)), h("p", {}, pad(x.number) + " 号，", ago(x.lastSeenAt), "来过，", clock(x.createdAt) + " 第一次打")), pill(stateOf(x)), x.live ? h("a", { class: "primary-btn", href: look(x.live.id), target: "_blank" }, x.live.playing ? "看直播" : "看没打完的那一轮") : null, manage(x)),
      h("div", { class: "tiles five" }, facts.map(([label, value, note]) => h("div", { class: "tile-box" }, h("span", {}, label), h("b", { class: String(value).length > 8 ? "long" : "" }, String(value)), h("em", {}, note)))),
      h("div", { class: "desk-two top" }, h("section", { class: "panel admin-panel desk-panel" }, h("h2", {}, "分数走势"), d.curve.length > 1 ? curve(d) : empty("答过两题以后才画得出来。")), h("section", { class: "panel admin-panel desk-panel" }, h("h2", {}, "哪种题强，哪种题弱"), kindBars(x, d))),
      panel("每一轮", "一题一个点：上面大的是他，下面小的是机器队。点一个点，翻开那一题。", roundsTable(r, {}, null), pager(r, (k) => { own.rounds = k; guard(player)(); })), panel("每一题", "“机会”是他选的那个答案事先有几成，括号里是最好的选法。偶尔中一张机会小的是手气；机会一直很小却总能中，就要留意。题目有错可以当场下架，答过它的人都不算这一题，积分马上重算。", answersTable(a), pager(a, (k) => { own.answers = k; guard(player)(); })));
  }
  function curve(d) {
    const W = 760, H = 230, L = 46, R = 14, B = 26, P = 12, all = [[0, d.start, null], ...d.curve], ys = all.map((p) => p[1]), low = Math.min(...ys, d.start), high = Math.max(...ys, d.start), step = [20, 50, 100, 200, 500, 1000].find((x) => (high - low) / x <= 4) || 2000, from = Math.floor((low - 10) / step) * step, to = Math.ceil((high + 10) / step) * step, n = all.at(-1)[0];
    const X = (v) => L + ((W - L - R) * v) / Math.max(1, n), Y = (v) => P + ((H - P - B) * (to - v)) / Math.max(1, to - from), svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "curve2", role: "img", "aria-label": `从 ${d.start} 分到 ${ys.at(-1)} 分，一共 ${n} 题` });
    for (let v = from; v <= to; v += step) svg.append(s("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: v === d.start ? "base" : "grid" }), s("text", { x: L - 8, y: Y(v) + 4, "text-anchor": "end" }, String(v)));
    if ((d.start - from) % step) svg.append(s("line", { x1: L, x2: W - R, y1: Y(d.start), y2: Y(d.start), class: "base" }));
    svg.append(s("text", { x: L, y: H - 6 }, "0"), s("text", { x: W - R, y: H - 6, "text-anchor": "end" }, n + " 题"), s("polyline", { points: all.map((p) => X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1)).join(" "), class: "line" }));
    const dot = s("circle", { r: 5, class: "end", cx: X(n), cy: Y(ys.at(-1)) }), rule = s("line", { y1: P, y2: H - B, class: "rule", x1: -9, x2: -9 }), tip = h("div", { class: "tip", hidden: true }), box = h("div", { class: "plot", on: { pointerleave: () => { tip.hidden = true; rule.setAttribute("x1", -9); rule.setAttribute("x2", -9); dot.setAttribute("cx", X(n)); dot.setAttribute("cy", Y(ys.at(-1))); }, pointermove: (e) => {
      const b = svg.getBoundingClientRect(), v = (((e.clientX - b.left) / b.width) * W - L) / (W - L - R) * n, p = all.reduce((best, q) => (Math.abs(q[0] - v) < Math.abs(best[0] - v) ? q : best));
      for (const [k, x] of [["x1", X(p[0])], ["x2", X(p[0])]]) rule.setAttribute(k, x); dot.setAttribute("cx", X(p[0])); dot.setAttribute("cy", Y(p[1])); tip.replaceChildren(h("b", {}, p[1] + " 分"), h("span", {}, p[0] ? `第 ${p[0]} 题以后，${clock(p[2])}` : "起步")); tip.hidden = false; tip.style.left = Math.min(b.width - tip.offsetWidth / 2, Math.max(tip.offsetWidth / 2, (X(p[0]) / W) * b.width)) + "px";
    } } }, svg, tip);
    svg.append(rule, dot); return [box, h("p", { class: "muted-line" }, `虚线是起步的 ${d.start} 分。鼠标移上去看每一题以后是几分。`)];
  }
  function kindBars(x, d) {
    const by = new Map(d.proof.modes.map((m) => [m.mode, m])), list = d.byMode.filter((m) => m.answered).map((m) => ({ ...m, ...by.get(m.mode) }));
    return list.length ? [key(), h("div", { class: "pairs" }, list.map((m) => pair(kindName(m.mode), m.n + " 题" + (m.rank ? "，单项第 " + m.rank : ""), m.got, m.theirs)))] : empty("还没有算分的题。");
  }
  /* 两个点一条线：绿的是人，蓝的是机器队，隔得越开差得越多 */
  const key = () => h("p", { class: "key" }, h("i", { class: "you" }), "人", h("i", { class: "team" }), "机器队，同样的题"), pair = (name, note, got, theirs) => h("div", { class: "pair", title: `${name}：人 ${pct(got)}，机器队 ${pct(theirs)}` }, h("div", {}, h("b", {}, name), h("small", {}, note)), h("div", { class: "track" }, h("s", { style: `left:${100 * Math.min(got, theirs)}%;width:${100 * Math.abs(got - theirs)}%`, class: got >= theirs ? "you" : "team" }), h("i", { class: "team", style: `left:${100 * theirs}%` }), h("i", { class: "you", style: `left:${100 * got}%` })), h("span", {}, h("b", {}, pct(got)), h("small", {}, pct(theirs))));

  // ---------- 轮次 ----------
  function roundsTable(d, state, again) {
    if (!d.rounds.length) return empty("没有符合的轮次。");
    return wrap(h("table", { class: "rounds-table" }, head([["时间", again && "ended"], again ? ["选手"] : null, ["玩法"], ["每一题"], ["比分"], ["结果"], ["积分", again && "gain"], ["用时"], ["看"]].filter(Boolean), state, again), h("tbody", {}, d.rounds.map((r) => row([clock(r.endedAt || r.startedAt), again ? who(r) : null, roundLine(r), dots(r), score(r), pill(outcome(r)), h("b", { class: r.gain > 0 ? "up" : r.gain < 0 ? "down" : "" }, signed(r.gain)), secs(r.marks.filter((x) => !x.given).reduce((sum, x) => sum + x.seconds, 0)), seeing(r, r.status === "active" && now() - Date.parse(r.issuedAt) < 5 * 60000 ? "看直播" : "翻开看")].filter((x) => x !== null))))));
  }
  async function rounds() {
    const f = find.rounds, d = await api("/api/admin/arena/rounds?" + new URLSearchParams({ q: f.q, show: f.show, page: f.page, sort: f.sort, dir: f.dir })); if (page !== "rounds") return;
    if (!$("#roundsList")) $("#deskBody").replaceChildren(panel("轮次", "一题一个点：上面大的是选手，下面小的是机器队。点一个点，翻开那一题；点“翻开看”，从结果看起。", h("div", { class: "desk-find" }, search(f, "搜昵称、选手号或轮次号", rounds), pick(f, [["all", "全部轮次"], ["active", "没打完的"], ["win", "人赢的"], ["draw", "打平的"], ["loss", "机器队赢的"], ["resigned", "认输的"], ["late", "超时判负的"]], rounds), dotKey()), h("div", { id: "roundsList" })));
    $("#roundsList").replaceChildren(roundsTable(d, f, rounds), pager(d, (n) => { f.page = n; guard(rounds)(); }));
  }
  const dotKey = () => h("p", { class: "key" }, [["hit", "对"], ["part", "对了一部分"], ["miss", "没中"], ["pass", "pass"], ["given", "没作答，按答错算"]].map(([cls, words]) => [sign(cls), words]));

  // ---------- 题目 ----------
  const questionButton = (x, again) => (x.faulty ? h("small", {}, "永久停用") : x.mode ? button(x.withdrawn ? "放回去" : "下架", async () => {
    const out = !x.withdrawn;
    if (!(await modal({ title: out ? "下架这道题" : "放回去", text: "题号 " + x.id + (out ? "。以后不再出；答过它的人都不算这一题，积分和总账马上重算。以后可以放回去。" : "。重新算分，以前算过的照样算回来。"), okText: out ? "下架" : "放回去" }))) return;
    await api("/api/admin/arena/questions/" + encodeURIComponent(x.id), { method: "POST", body: { action: out ? "withdraw" : "restore" } }); toast(out ? "下架了，分数已经重算" : "放回去了，分数已经重算", "ok"); await again();
  }, "mini-btn" + (x.withdrawn ? "" : " danger-mini-btn")) : null);
  const placeOf = (q) => (q.mode ? h("div", { class: "what" }, h("b", {}, kindName(q.mode)), h("small", {}, `${SITS[q.sit]}，${String(q.room).toUpperCase()} 桌，`, h("code", {}, q.id))) : h("small", {}, "题库里没有了"));
  function answersTable(d) {
    if (!d.answers.length) return empty("还没有答过题。");
    return wrap(h("table", { class: "answers-table" }, head([["时间"], ["题"], ["他选的"], ["机会"], ["答案"], ["机器队"], ["得分"], ["积分"], ["用时"], ["操作"]], {}), h("tbody", {}, d.answers.map((x) => { const q = x.question, words = [x.passed ? "pass" : "", x.resigned ? "没作答" : "", x.counted === 0 ? "旧题，不算分" : q.faulty ? "题目有毛病，不算分" : x.counted < 0 || q.withdrawn ? "已下架，不算分" : ""].filter(Boolean).join("，");
      return row([h("div", { class: "what" }, h("b", {}, clock(x.at)), h("small", {}, `第 ${x.seq + 1} 题${words ? "，" + words : ""}`)), placeOf(q), answer(x.answer, q), x.answer == null ? "—" : [pct(x.chance), h("small", { class: "dim" }, "（" + pct(q.best) + "）")], answer(q.right, q), answer(q.machine, q), x.points + " 比 " + x.machinePoints, h("b", { class: x.gain > 0 ? "up" : x.gain < 0 ? "down" : "" }, signed(x.gain)), x.resigned ? "—" : secs(x.seconds), h("div", { class: "acts" }, x.resigned ? null : h("a", { class: "mini-btn see", href: look(x.round, x.seq), target: "_blank" }, "看"), questionButton(q, player))]); }))));
  }
  function questionsTable(list, again) { return wrap(h("table", {}, head([["题"], ["答案"], ["机器队选的"], ["有几人答过"], ["操作"]], {}), h("tbody", {}, list.map((x) => row([placeOf(x), answer(x.right, x), [answer(x.machine, x), "，", pct(x.best)], `${x.played} 人，${x.good} 人得分`, questionButton(x, again)]))))); }
  async function questions() {
    const [d, k] = await Promise.all([api("/api/admin/arena/summary"), api("/api/admin/arena/kinds")]); if (page !== "questions") return;
    const rooms = Object.keys(d.rooms), kinds = k.kinds.filter((x) => x.n), found = h("div", {});
    const input = h("input", { class: "admin-input", placeholder: "题号", "aria-label": "题号" }), ask = async () => { const id = input.value.trim(); if (!id) return; found.replaceChildren(questionsTable([(await api("/api/admin/arena/questions/" + encodeURIComponent(id))).question], ask)); };
    $("#deskBody").replaceChildren(
      h("div", { class: "desk-two" }, panel("人和机器队，哪种题谁准", "所有人答过的题合起来，机器队是同样这些题。", kinds.length ? [key(), h("div", { class: "pairs" }, kinds.map((x) => pair(kindName(x.mode), x.n + " 题", x.people, x.got)))] : empty("还没有人答过题。")),
        h("div", { class: "stack" }, panel("查一道题", "题号在“翻开看”的那一页、每个人的“每一题”里都写着。", h("form", { class: "desk-find", on: { submit: (e) => { e.preventDefault(); guard(ask)(); } } }, input, h("button", { type: "submit", class: "ghost-btn" }, "查")), found), panel("下架的题", "下架以后不再出，答过它的人都不算那一题。", d.withdrawn.length ? questionsTable(d.withdrawn, questions) : empty("没有下架的题。")), panel("人答对、机器队答错的题", "换机器队、出新题的时候用得着。", h("a", { class: "ghost-btn", href: "/api/admin/arena/beaten.json" }, "下载这些题")))),
      panel("新题还剩多少", "一道题只给一个人算分。哪一种的新题出完了，那一种就只剩旧题，打了不动分，得再抽一批。", wrap(h("table", { class: "stock-table" }, head([["玩法"], ...rooms.map((x) => [d.rooms[x]])], {}), h("tbody", {}, d.stock.map((x) => row([h("div", { class: "what" }, h("b", {}, kindName(x.mode)), h("small", {}, SITS[x.sit])), ...rooms.map((room) => { const c = x.rooms[room]; return c ? h("div", { class: "stock" + (c.unused < c.questions / 10 ? " low" : c.questions < 60 ? " few" : ""), title: `新题 ${c.unused}，一共 ${c.questions}` }, h("div", { class: "track" }, h("i", { style: `width:${(100 * c.unused) / c.questions}%` })), h("span", {}, h("b", {}, String(c.unused)), h("small", {}, " / " + c.questions))) : "—"; })])))))));
  }

  const SHOW = { live, players, player, rounds, questions };
  window.AdminArena = { open: () => { touched = Date.now(); if (!$("#deskTop")) root.replaceChildren(h("header", { class: "desk-top", id: "deskTop" }), h("div", { id: "deskBody" })); own = { rounds: 1, answers: 1 }; return go(page === "player" ? "players" : page); } };
})();
