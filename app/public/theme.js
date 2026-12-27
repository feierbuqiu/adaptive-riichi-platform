/* 明暗：默认跟着系统（浏览器）走，也可以手动定成浅色或深色，记在这台设备上，全站通用。
   这个文件放在 <head> 里、样式前面：画面出来以前就定好，不会先闪一下白的。
   两种样子都是我们自己配的，所以要告诉浏览器别再动颜色（页面里的 color-scheme）：
   有的手机会把网页强行变暗，牌面上的黑字被反成白的，一张牌就成了白板，吃碰的记号也看不见。 */
(function () {
  "use strict";
  var KEY = "site-theme", WORDS = [["auto", "跟随系统"], ["light", "浅色"], ["dark", "深色"]];
  var root = document.documentElement, system = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null, boxes = [], ones = [];
  function saved() {
    var value = null;
    try { value = localStorage.getItem(KEY); } catch (e) { /* 读不到就跟随系统 */ }
    return value === "light" || value === "dark" ? value : "auto";
  }
  var wish = saved();
  function apply() {
    var dark = wish === "auto" ? Boolean(system && system.matches) : wish === "dark", bar = document.querySelector('meta[name="theme-color"]');
    root.setAttribute("data-theme", dark ? "dark" : "light");
    if (bar) bar.setAttribute("content", dark ? "#0c1411" : "#f7faf8"); /* 手机浏览器顶上那一条 */
    boxes.forEach(function (list) { list.forEach(function (button) {
      var on = button.getAttribute("data-set") === wish;
      button.setAttribute("aria-checked", on ? "true" : "false"); button.classList.toggle("is-on", on);
    }); });
    ones.forEach(function (button) { button.textContent = WORDS[place()][1]; button.setAttribute("aria-label", "明暗：" + WORDS[place()][1] + "，点一下换一种"); });
  }
  function place() { return wish === "light" ? 1 : wish === "dark" ? 2 : 0; }
  function choose(value) {
    wish = value;
    try { localStorage.setItem(KEY, value); } catch (e) { /* 存不了就只管这一页 */ }
    apply();
  }
  /* 写了 data-theme-pick="one" 的，只画一个按钮，点一下换下一种：手机顶上放不下三个。
     先换到和系统相反的那一种，头一下就看得出变化；再换到和系统一样的，最后回到跟随系统 */
  function next() { var same = system && system.matches ? "dark" : "light", other = same === "dark" ? "light" : "dark"; return wish === "auto" ? other : wish === other ? same : "auto"; }
  function draw(box) {
    if (box.getAttribute("data-theme-pick") === "one") {
      var one = document.createElement("button");
      one.className = "theme-one"; one.setAttribute("type", "button"); one.addEventListener("click", function () { choose(next()); });
      box.append(one); ones.push(one);
      return;
    }
    box.classList.add("theme-pick"); box.setAttribute("role", "radiogroup"); box.setAttribute("aria-label", "明暗");
    boxes.push(WORDS.map(function (word) {
      var button = document.createElement("button");
      button.setAttribute("type", "button"); button.setAttribute("role", "radio"); button.setAttribute("data-set", word[0]); button.textContent = word[1];
      button.addEventListener("click", function () { choose(word[0]); });
      box.append(button);
      return button;
    }));
  }
  apply();
  document.addEventListener("DOMContentLoaded", function () { Array.prototype.forEach.call(document.querySelectorAll("[data-theme-pick]"), draw); apply(); });
  /* 系统变了、别的标签页里改了、从别的页面退回来，都重新看一遍 */
  if (system) { if (system.addEventListener) system.addEventListener("change", apply); else if (system.addListener) system.addListener(apply); }
  window.addEventListener("storage", function (event) { if (event.key === KEY || event.key === null) { wish = saved(); apply(); } });
  window.addEventListener("pageshow", function (event) { if (event.persisted) { wish = saved(); apply(); } });
})();
