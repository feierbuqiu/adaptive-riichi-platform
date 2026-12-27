/* 后台所有的表格（.table-wrap 里的）：
     拖表头右边的竖线，改列宽；双击竖线，这一列回到原来的宽度；
     按住表头左右拖，换列的先后；
     右上角“调整列”，不想看的列藏起来，或者一键恢复原样。
   改过的记在这台电脑的浏览器里，按表头认：下次打开、翻页、刷新都照这个摆。
   画表格的程序不用管这些：照旧把 <table> 放进 .table-wrap，放进去的那一刻自动装上。有合并格子的行不动 */
(function () {
  "use strict";
  var KEY = "admin-table:", LEAST = 48;
  function h(tag, attrs) { var el = document.createElement(tag); Object.keys(attrs || {}).forEach(function (k) { if (k === "on") Object.keys(attrs.on).forEach(function (n) { el.addEventListener(n, attrs.on[n]); }); else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k] === true ? "" : attrs[k]); }); Array.prototype.slice.call(arguments, 2).forEach(function (x) { if (x) el.append(x); }); return el; }
  function read(key) { try { return JSON.parse(localStorage.getItem(KEY + key)) || {}; } catch (e) { return {}; } }
  function save(key, value) { try { if (value) localStorage.setItem(KEY + key, JSON.stringify(value)); else localStorage.removeItem(KEY + key); } catch (e) { /* 存不了就只管这一次 */ } }

  function fit(wrap, table) {
    var head = table.tHead && table.tHead.rows[0], cells = head ? Array.prototype.slice.call(head.cells) : [];
    if (table.dataset.fit || cells.length < 3 || cells.some(function (c) { return c.colSpan > 1; })) return;
    table.dataset.fit = "1";
    var names = cells.map(function (c, i) { return (c.dataset.name || c.textContent.trim()) || "列 " + (i + 1); }), key = names.join("|"), mine = read(key), rows;
    names = names.map(function (name, i) { return names.indexOf(name) < i ? name + " " + (i + 1) : name; });
    rows = Array.prototype.filter.call(table.rows, function (row) { return row.cells.length === cells.length; }).map(function (row) { return Array.prototype.slice.call(row.cells); });
    function order() { var list = (mine.order || []).filter(function (x) { return names.indexOf(x) >= 0; }); return list.concat(names.filter(function (x) { return list.indexOf(x) < 0; })); }
    function hidden(name) { return (mine.hidden || []).indexOf(name) >= 0; }
    function keep() { save(key, Object.keys(mine).length ? mine : null); }
    function shown() { return order().filter(function (name) { return !hidden(name); }); }
    function cellOf(name) { return cells[names.indexOf(name)]; }
    /* 照记着的摆：先后、藏起来的、宽度 */
    function lay() {
      var list = order();
      rows.forEach(function (row) { var tr = row[0].parentNode; list.forEach(function (name) { var cell = row[names.indexOf(name)]; cell.hidden = hidden(name); tr.append(cell); }); });
      size();
    }
    function size() {
      var fixed = mine.widths && Object.keys(mine.widths).length;
      table.style.tableLayout = ""; table.style.width = ""; cells.forEach(function (c) { c.style.width = ""; });
      if (!fixed) return;
      freeze(); table.style.tableLayout = "fixed"; spread();
    }
    /* 每一列都是定好的宽度；加起来不够一屏的，由最后一列补足，别的列不跟着变 */
    function spread() {
      var list = shown(), sum = list.reduce(function (all, name) { return all + mine.widths[name]; }, 0), spare = Math.max(0, wrap.clientWidth - sum);
      list.forEach(function (name, i) { cellOf(name).style.width = mine.widths[name] + (i === list.length - 1 ? spare : 0) + "px"; }); table.style.width = sum + spare + "px";
    }
    /* 头一次动手，先把现在每一列的宽度都定住，只动拖的那一列 */
    function freeze() { var out = {}; shown().forEach(function (name) { out[name] = Math.round(cellOf(name).getBoundingClientRect().width); }); mine.widths = Object.assign(out, mine.widths); }
    function widen(name, px) { mine.widths[name] = Math.max(LEAST, Math.round(px)); spread(); }

    cells.forEach(function (cell, i) {
      var name = names[i], grip = h("span", { class: "grip", role: "separator", tabindex: "0", "aria-orientation": "vertical", "aria-label": name + "：左右方向键改列宽", title: "拖动改列宽，双击还原" });
      cell.classList.add("fits"); cell.append(grip);
      grip.addEventListener("pointerdown", function (e) {
        if (e.button) return; e.preventDefault(); e.stopPropagation(); freeze(); size();
        var from = e.clientX, was = mine.widths[name]; grip.setPointerCapture(e.pointerId); wrap.classList.add("sizing"); grip.classList.add("on");
        function move(x) { widen(name, was + x.clientX - from); }
        function up() { grip.removeEventListener("pointermove", move); wrap.classList.remove("sizing"); grip.classList.remove("on"); keep(); }
        grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up, { once: true }); grip.addEventListener("pointercancel", up, { once: true });
      });
      grip.addEventListener("click", function (e) { e.stopPropagation(); });
      grip.addEventListener("dblclick", function (e) { e.stopPropagation(); if (!mine.widths) return; delete mine.widths[name]; if (!Object.keys(mine.widths).length) delete mine.widths; else { cell.style.width = ""; table.style.tableLayout = "auto"; mine.widths[name] = Math.ceil(cell.getBoundingClientRect().width); } keep(); size(); });
      grip.addEventListener("keydown", function (e) { var by = { ArrowLeft: -16, ArrowRight: 16 }[e.key]; if (!by) return; e.preventDefault(); e.stopPropagation(); freeze(); size(); widen(name, mine.widths[name] + by); keep(); });
      /* 按住表头拖：换先后。挪动不到 6 个像素的算点击，表头上的排序照常 */
      cell.addEventListener("pointerdown", function (e) {
        if (e.button || e.pointerType === "touch" || e.target.closest(".grip")) return;
        var from = e.clientX, line = null, to = -1;
        function move(x) {
          if (!line) { if (Math.abs(x.clientX - from) < 6) return; line = h("i", { class: "drop-line" }); wrap.append(line); wrap.classList.add("moving"); cell.classList.add("lifted"); }
          var list = shown(), box = wrap.getBoundingClientRect(), edge = null; to = list.length;
          list.some(function (other, n) { var r = cellOf(other).getBoundingClientRect(); if (x.clientX < r.left + r.width / 2) { to = n; edge = r.left; return true; } edge = r.right; return false; });
          line.style.left = edge - box.left + wrap.scrollLeft + "px";
        }
        function up() {
          window.removeEventListener("pointermove", move); if (!line) return;
          line.remove(); wrap.classList.remove("moving"); cell.classList.remove("lifted");
          var list = shown(), now = list.indexOf(name), all = order().filter(function (x) { return x !== name; }), next = list.filter(function (x) { return x !== name; })[to > now ? to - 1 : to];
          all.splice(next === undefined ? all.length : all.indexOf(next), 0, name); mine.order = all; if (all.join("|") === names.join("|")) delete mine.order; keep(); lay();
          function stop(c) { c.stopPropagation(); c.preventDefault(); } /* 拖完松手的那一下，不算点表头 */
          window.addEventListener("click", stop, true); setTimeout(function () { window.removeEventListener("click", stop, true); }, 60);
        }
        window.addEventListener("pointermove", move); window.addEventListener("pointerup", up, { once: true }); window.addEventListener("pointercancel", up, { once: true });
      });
    });

    /* “调整列” */
    var button = h("button", { type: "button", class: "fit-btn", "aria-expanded": "false" }, "调整列"), sheet = h("div", { class: "fit-sheet", hidden: true });
    function draw() {
      sheet.replaceChildren(h("p", {}, "打勾的显示。拖表头的竖线改宽窄，按住表头左右拖换先后。"));
      order().forEach(function (name) { var on = !hidden(name), box = h("input", { type: "checkbox", checked: on, on: { change: function () { var list = (mine.hidden || []).filter(function (x) { return x !== name; }); if (on) list.push(name); if (list.length >= names.length) { box.checked = true; return; } mine.hidden = list; if (!list.length) delete mine.hidden; keep(); lay(); draw(); } } }); sheet.append(h("label", {}, box, name)); });
      sheet.append(h("button", { type: "button", class: "mini-btn", on: { click: function () { mine = {}; keep(); lay(); draw(); } } }, "恢复原样"));
    }
    function shut(e) { if (e && (sheet.contains(e.target) || e.target === button)) return; sheet.hidden = true; button.setAttribute("aria-expanded", "false"); document.removeEventListener("pointerdown", shut, true); }
    button.addEventListener("click", function () { if (!sheet.hidden) return shut(); draw(); sheet.hidden = false; button.setAttribute("aria-expanded", "true"); document.addEventListener("pointerdown", shut, true); });
    var bar = h("div", { class: "fit-bar" }, button, sheet), old = wrap.previousElementSibling; if (old && old.classList.contains("fit-bar")) old.remove(); wrap.before(bar);
    lay();
  }

  function look(root) { Array.prototype.forEach.call(root.querySelectorAll(".table-wrap"), function (wrap) { var table = wrap.querySelector("table"), bar = wrap.previousElementSibling; if (table) { if (wrap.offsetWidth) fit(wrap, table); } else if (bar && bar.classList.contains("fit-bar")) bar.remove(); }); }
  var due = 0;
  function soon() { if (!due) due = requestAnimationFrame(function () { due = 0; look(document); }); }
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "hidden"] });
  soon();
  window.AdminTable = { look: look };
})();
