/* 后台翻开看一轮：/admin/round?id=轮次号（可以带 &q=第几题）。牌桌还是擂台那一页（arena.js），这里只管去后台拿这一轮，正在打的每四秒再问一次 */
(function () {
  "use strict";
  var ask = new URLSearchParams(location.search), id = ask.get("id") || "", EVERY = 4000, skew = 0, since = 0, live = false;
  function $(name) { return document.getElementById(name); }
  function load() {
    return fetch("/api/admin/arena/rounds/" + encodeURIComponent(id), { credentials: "same-origin" }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (r) {
        if (res.status === 401) throw new Error("登录过期了，请先回后台登录，再来看这一轮。");
        if (!res.ok) throw new Error(r.error || "没有拿到这一轮，请再试一次。");
        if (!r.over) throw new Error("题库里已经没有这一轮的题了，只剩比分：" + r.line.mine + " 比 " + r.line.machine + "。");
        skew = Date.parse(r.now) - Date.now(); live = r.line.status === "active";
        r.status = { label: r.label, rooms: r.rooms, unused: r.unused, count: r.count, weights: r.weights, player: {} };
        return r;
      });
    });
  }
  function fail(error) { document.querySelector("main").append(Object.assign(document.createElement("p"), { className: "look-lost", textContent: error.message })); }
  /* 他对着这一题想了多久 */
  setInterval(function () { var el = $("thinking"), s; if (!el || !since) return; s = Math.max(0, Math.round((Date.now() + skew - since) / 1000)); el.textContent = "已经过了 " + (s < 60 ? s + " 秒" : s < 3600 ? Math.floor(s / 60) + " 分 " + s % 60 + " 秒" : Math.floor(s / 3600) + " 小时 " + Math.floor(s % 3600 / 60) + " 分"); }, 1000);
  window.ArenaLook = {
    load: load,
    start: function (watch) {
      var again = function () { if (live && !document.hidden) watch().catch(function () { /* 下一次再试 */ }); };
      return watch().then(function () { setInterval(again, EVERY); var n = Number(ask.get("q")); if (n > 0) window.ArenaLook.to(n - 1); }, fail);
    },
    told: function (r, first) {
      var name = r.line.name + "（" + String(r.line.number).padStart(4, "0") + " 号）", words = r.line.status === "active" ? (r.line.waiting ? "看解释，未翻下一题" : "正在打") : "翻开看一轮";
      $("lookTitle").textContent = words; document.title = r.line.name + " · " + words;
      if (first) $("nickname").textContent = name;
    },
    think: function (at) { since = Date.parse(at); },
    leave: function () { window.close(); setTimeout(function () { location.href = "/admin#arena"; }, 150); },
    to: function () { /* arena.js 装上 */ },
  };
})();
