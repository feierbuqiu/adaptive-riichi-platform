(function () {
  "use strict";
  const state = { csrf: "", me: null };
  const $ = (selector) => document.querySelector(selector);
  const els = {
    displayNickname: $("#displayNickname"), nicknameState: $("#nicknameState"),
    nicknameRow: $("#nicknameRow"), nicknameInput: $("#nicknameInput"),
    nicknameSaveBtn: $("#nicknameSaveBtn"), nicknameMsg: $("#nicknameMsg"),
    examLink: $("#examLink"), examStatus: $("#examStatus"), examCard: $("#examCard"),
    practiceLink: $("#practiceLink"), practiceStatus: $("#practiceStatus"), practiceCard: $("#practiceCard"),
  };

  async function api(url, options) {
    const init = options || {};
    const headers = Object.assign({}, init.headers || {});
    if (init.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    if (state.csrf && init.method && init.method !== "GET") headers["X-CSRF-Token"] = state.csrf;
    const response = await fetch(url, Object.assign({ credentials: "same-origin" }, init, {
      headers,
      body: init.body && typeof init.body !== "string" ? JSON.stringify(init.body) : init.body,
    }));
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "请求失败");
    if (data.csrf) state.csrf = data.csrf;
    return data;
  }

  function message(text, error) {
    els.nicknameMsg.textContent = text || "";
    els.nicknameMsg.classList.toggle("is-error", Boolean(error));
    els.nicknameMsg.classList.toggle("is-ok", Boolean(text) && !error);
  }

  function renderMe(me) {
    state.me = me;
    els.displayNickname.textContent = me.displayNickname;
    const locked = Boolean(me.nicknameLocked);
    els.nicknameState.textContent = locked ? "昵称已设定" : "还可以起昵称";
    $("#nicknameNote").textContent = locked ? "昵称显示在排行榜上。要改请找管理员。" : "昵称显示在排行榜上。2 到 16 个字，只能设一次。";
    els.nicknameInput.disabled = locked;
    els.nicknameSaveBtn.disabled = locked;
    els.nicknameRow.hidden = locked;
    if (me.examEnabled) {
      els.examLink.href = "/exam";
      els.examLink.textContent = "进入考试";
      els.examLink.classList.remove("is-disabled");
      els.examLink.removeAttribute("aria-disabled");
      els.examStatus.textContent = "照您的水平一题一题往上出，最后给一个能力分。";
      els.examCard.classList.remove("mode-card-locked");
    }
  }

  const practiceIntro = els.practiceStatus.textContent;
  let refreshId = 0;
  function renderPractice(open) {
    els.practiceCard.classList.toggle("mode-card-active", open === true);
    els.practiceCard.classList.toggle("mode-card-locked", open !== true);
    if (open === true) {
      els.practiceLink.href = "/practice";
      els.practiceLink.removeAttribute("aria-disabled");
      els.practiceLink.className = "primary-btn big-btn mode-link";
      els.practiceLink.textContent = "进入练习";
      els.practiceStatus.textContent = practiceIntro;
    } else {
      els.practiceLink.removeAttribute("href");
      els.practiceLink.textContent = open === false ? "暂未开放" : "暂时无法读取";
      els.practiceLink.className = "ghost-btn big-btn mode-link is-disabled";
      els.practiceLink.setAttribute("aria-disabled", "true");
      els.practiceStatus.textContent = open === false ? "只看自己这副牌，该切哪一张。暂未开放。" : "没能确认练习是否开放，请稍后刷新。";
    }
  }

  // Without a question bank the arena is off, and its page does not exist. While that is not known the entrance stays as it is.
  function renderArena(open) {
    if (open !== false) return;
    $("#arenaCard").className = "mode-card mode-card-locked";
    $("#arenaLink").removeAttribute("href");
    $("#arenaLink").className = "ghost-btn big-btn mode-link is-disabled";
    $("#arenaLink").setAttribute("aria-disabled", "true");
    $("#arenaLink").textContent = "暂未开放";
    $("#arenaStatus").textContent = "他听什么、手里有什么、放铳给他要付多少？暂未开放。";
  }

  // Check only availability on return. Do not overwrite a nickname being edited.
  async function refreshPractice() {
    if (document.hidden) return;
    const current = ++refreshId;
    const data = await api("/api/site/availability", { cache: "no-store" }).catch(() => ({}));
    if (current === refreshId) { renderPractice(data.practiceEnabled); renderArena(data.arenaEnabled); }
  }
  window.addEventListener("focus", refreshPractice);
  window.addEventListener("pageshow", (event) => { if (event.persisted) refreshPractice(); });
  document.addEventListener("visibilitychange", refreshPractice);
  setInterval(refreshPractice, 60000);

  els.nicknameInput.addEventListener("input", function () {
    els.nicknameSaveBtn.textContent = "保存昵称";
    message("");
  });
  els.nicknameSaveBtn.addEventListener("click", async function () {
    if (!state.me || els.nicknameSaveBtn.disabled) return;
    const nickname = els.nicknameInput.value;
    if (!nickname.trim()) return message("请先输入昵称。", true);
    els.nicknameInput.disabled = els.nicknameSaveBtn.disabled = true;
    message("正在保存…");
    try {
      const result = await api("/api/user/nickname", { method: "POST", body: { nickname } });
      if (result.proposed) {
        els.nicknameInput.value = result.proposed;
        els.nicknameInput.disabled = els.nicknameSaveBtn.disabled = false;
        els.nicknameSaveBtn.textContent = "确认保存";
        message("将显示为「" + result.proposed + "」。请确认这个名字，或继续修改。");
        return;
      }
      state.me.nickname = result.nickname;
      state.me.displayNickname = result.displayNickname;
      state.me.nicknameLocked = result.nicknameLocked;
      renderMe(state.me);
      message(result.saved ? "昵称存好了，榜上就用它。" : (result.message || "改回默认的名字了。"), !result.ok);
    } catch (error) {
      message(error.message, true);
      els.nicknameInput.disabled = els.nicknameSaveBtn.disabled = false;
    }
  });

  api("/api/user/me", { method: "GET" }).then((me) => {
    state.csrf = me.csrf;
    renderMe(me);
    if (!refreshId) { renderPractice(me.practiceEnabled); renderArena(me.arenaEnabled); }
  }).catch((error) => {
    if (!refreshId) refreshPractice();
    els.displayNickname.textContent = "没有载入，请刷新一下";
    message(error.message, true);
  });
})();
