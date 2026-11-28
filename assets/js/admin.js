/* Управление каталогом УМК. Вход по паролю, изменения — в localStorage. */
(function () {
  "use strict";

  // Подставляется сборщиком из admin.password (файл вне git). Соль фиксированная:
  // она нужна лишь чтобы одинаковые пароли давали разные хэши.
  var ADMIN_HASH = "__ADMIN_HASH__";
  var SALT = "umk-portal-2026";
  var LS = { theme: "umk.theme", auth: "umk.auth", edit: "umk.edit" };

  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  var state = { data: null, view: "list", cur: null };

  /* ---------- хранилище ---------- */
  function lsGet(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  /* ---------- тема ---------- */
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem(LS.theme, t); } catch (e) {}
  }
  (function () {
    var s; try { s = localStorage.getItem(LS.theme); } catch (e) {}
    applyTheme(s || "dark");
  })();
  $("#themeBtn").onclick = function () {
    var c = document.documentElement.getAttribute("data-theme");
    applyTheme(c === "light" ? "dark" : "light");
  };

  /* ---------- авторизация ----------
     Это не защита данных, а защита от случайного входа: настоящего секрета на
     статическом портале нет. Главная защита — admin.html физически отсутствует
     в студенческой сборке (см. tools/build.py), а dist/full не публикуется. */
  function checkAuth() {
    if (lsGet(LS.auth, false)) { $("#gate").hidden = true; $("#work").hidden = false; load(); return; }
    $("#gate").hidden = false;
    if (!(window.crypto && crypto.subtle)) {
      $("#pwErr").textContent = "Браузер не даёт криптографию на http по IP — откройте http://localhost:8080/admin.html";
    }
  }

  $("#loginForm").onsubmit = function (e) {
    e.preventDefault();
    if (!(window.crypto && crypto.subtle)) return;
    var pw = $("#pw").value;
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(SALT + pw)).then(function (buf) {
      var hex = Array.prototype.map.call(new Uint8Array(buf), function (b) {
        return ("0" + b.toString(16)).slice(-2);
      }).join("");
      if (hex === ADMIN_HASH) {
        lsSet(LS.auth, true);
        $("#gate").hidden = true;
        $("#work").hidden = false;
        $("#pw").value = "";
        $("#pwErr").textContent = "";
        load();
      } else {
        $("#pwErr").textContent = "Неверный пароль";
        $("#pw").select();
      }
    });
  };
  $("#logoutBtn").onclick = function () {
    lsSet(LS.auth, false);
    location.reload();
  };

  /* ---------- данные ---------- */
  function loadData() {
    return fetch("data/courses.json", { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function load() {
    loadData().then(function (data) {
      // несохранённые правки прошлой сессии важнее файла
      var saved = lsGet(LS.edit, null);
      state.data = saved || data;
      renderList();
      $("#buildInfo").textContent = "обновлено " + (data.meta && data.meta.updated || "—");
      if (saved) $("#note").insertAdjacentHTML("beforeend",
        "<br><b>Показаны ваши правки из этого браузера</b> — они ещё не в файле.");
    }).catch(function (e) {
      $("#rows").innerHTML = "<tr><td colspan=7 style='color:var(--bad)'>Не удалось загрузить реестр: " + e.message + "</td></tr>";
    });
  }

  /* ---------- список ---------- */
  function renderList() {
    var list = state.data.courses || [];
    $("#cnt").textContent = list.length + " дисциплин";
    var tb = $("#rows");
    tb.innerHTML = "";
    list.forEach(function (c) {
      var tr = document.createElement("tr");
      if (c.hidden) tr.className = "off";
      tr.innerHTML =
        '<td><code>' + esc(c.code) + '</code></td>' +
        '<td>' + esc(c.title) + '</td>' +
        '<td class="num">' + c.course + '</td>' +
        '<td>' + (c.groups || []).map(esc).join(", ") + '</td>' +
        '<td>' + (c.terms || []).map(esc).join(", ") + '</td>' +
        '<td class="num">' + (c.topics ? c.topics.lectures + " л / " + c.topics.practicals + " пр" : "—") + '</td>' +
        '<td><div class="row-acts">' +
        '<button onclick="editItem(\'' + esc(c.slug) + '\')">Ред.</button>' +
        '<button class="del" onclick="toggleHidden(\'' + esc(c.slug) + '\')">' + (c.hidden ? "Включить" : "Скрыть") + '</button>' +
        '</div></td>';
      tb.appendChild(tr);
    });
  }

  /* ---------- редактирование ---------- */
  window.editItem = function (slug) {
    var c = (state.data.courses || []).filter(function (x) { return x.slug === slug; })[0];
    if (!c) return;
    state.view = "edit";
    state.cur = slug;
    renderForm(c);
  };

  function renderForm(c) {
    var host = $("#formHost");
    host.innerHTML =
      '<div class="admin-form">' +
      '<h3>' + (state.view === "new" ? "Новая дисциплина" : "Редактирование: " + esc(c.code) + " · " + esc(c.title)) + '</h3>' +
      '<div class="row">' +
      mkLabel("code", "Код (МДК 05.01)", c.code) +
      mkLabel("title", "Название", c.title) +
      '</div>' +
      '<div class="row">' +
      mkLabel("summary", "Краткое описание", c.summary) +
      mkLabel("short", "Короткое описание (для карточки)", c.short) +
      '</div>' +
      '<div class="row">' +
      mkLabel("kind", "Тип (МДК/ОПД)", c.kind) +
      mkLabel("course", "Курс (число)", String(c.course)) +
      '</div>' +
      '<div class="row">' +
      mkLabel("tags", "Теги (через запятую)", (c.tags || []).join(", ")) +
      mkLabel("groups", "Группы (через запятую)", (c.groups || []).join(", ")) +
      '</div>' +
      '<div class="row">' +
      mkLabel("terms", "Семестры (через запятую)", (c.terms || []).join(", ")) +
      mkLabel("lectures", "Лекционные темы", String(c.topics && c.topics.lectures || 0)) +
      '</div>' +
      '<div class="row">' +
      mkLabel("practicals", "Практические работы", String(c.topics && c.topics.practicals || 0)) +
      mkLabel("color", "Цвет карточки (CSS)", c.color || "") +
      '</div>' +
      '<div class="row">' +
      mkLabel("twoYears", "2 курса (1/0)", c.twoYears ? "1" : "0") +
      '</div>' +
      '<div class="btns">' +
      '<button class="btn pri" onclick="saveEdit()">Сохранить</button>' +
      '<button class="btn ghost" onclick="cancelEdit()">Отмена</button>' +
      (state.view === "new" ? "" : '<button class="btn bad" onclick="deleteItem(\'' + esc(c.slug) + '\')">Удалить</button>') +
      '</div></div>';
    host.scrollIntoView({ behavior: "smooth" });
  }

  function mkLabel(id, label, value) {
    return '<label>' + label +
      '<input id="f_' + id + '" type="text" value="' + escAttr(value || "") + '">' +
      '</label>';
  }

  window.saveEdit = function () {
    var list = state.data.courses;
    var c = list.filter(function (x) { return x.slug === state.cur; })[0];
    if (!c) {
      // новая запись: slug из кода «МДК 05.01» -> mdk-05-01
      c = { slug: "", entry: "", anchors: [], topics: { lectures: 0, practicals: 0 } };
      list.push(c);
    }
    c.title = $("#f_title").value;
    c.summary = $("#f_summary").value;
    c.short = $("#f_short").value || c.title;
    c.kind = $("#f_kind").value;
    c.course = parseInt($("#f_course").value) || 2;
    c.tags = $("#f_tags").value.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    c.groups = $("#f_groups").value.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    c.terms = $("#f_terms").value.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    c.topics.lectures = parseInt($("#f_lectures").value) || 0;
    c.topics.practicals = parseInt($("#f_practicals").value) || 0;
    c.color = $("#f_color").value;
    c.twoYears = $("#f_twoYears").value === "1";
    if (!c.slug) {
      c.slug = latinize($("#f_code").value || "course");
      c.entry = "courses/" + c.slug + "/index.html";
    }
    c.code = $("#f_code").value || c.code;
    lsSet(LS.edit, JSON.stringify(state.data));
    state.view = "list";
    $("#formHost").innerHTML = "";
    renderList();
  };

  window.cancelEdit = function () {
    state.view = "list";
    state.cur = null;
    $("#formHost").innerHTML = "";
  };

  window.toggleHidden = function (slug) {
    var c = (state.data.courses || []).filter(function (x) { return x.slug === slug; })[0];
    if (!c) return;
    c.hidden = !c.hidden;
    lsSet(LS.edit, JSON.stringify(state.data));
    renderList();
  };

  window.deleteItem = function (slug) {
    if (!confirm("Удалить дисциплину " + slug + "?")) return;
    state.data.courses = (state.data.courses || []).filter(function (x) { return x.slug !== slug; });
    lsSet(LS.edit, JSON.stringify(state.data));
    state.view = "list";
    $("#formHost").innerHTML = "";
    renderList();
  };

  /* ---------- добавить ---------- */
  $("#addBtn").onclick = function () {
    state.view = "new";
    state.cur = null;
    renderForm({
      slug: "new-" + Date.now(),
      code: "", title: "", summary: "", short: "",
      kind: "МДК", course: 2, tags: [], groups: [], terms: [],
      topics: { lectures: 0, practicals: 0 }, color: "", twoYears: false
    });
  };

  /* ---------- экспорт ---------- */
  $("#exportBtn").onclick = function () {
    var host = $("#exportHost");
    var text = JSON.stringify(state.data, null, 2);
    host.innerHTML =
      '<div class="admin-note">Скопируйте и вставьте в <code>data/courses.json</code>, затем пересоберите: <code>python tools/build.py</code></div>' +
      '<div class="export-box">' + esc(text) + '</div>' +
      '<div class="btns">' +
      '<button class="btn pri" onclick="copyExport()">Скопировать в буфер</button>' +
      '</div>';
  };
  function copyExport() {
    var text = JSON.stringify(state.data, null, 2);
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(function () {
        alert("Скопировано!");
      });
    } else {
      var ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      alert("Скопировано!");
    }
  }

  /* ---------- сброс ---------- */
  $("#resetBtn").onclick = function () {
    if (!confirm("Сбросить все правки и загрузить оригинальный реестр?")) return;
    lsSet(LS.edit, null);
    location.reload();
  };

  /* ---------- утилиты ---------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function escAttr(s) { return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

  function latinize(s) {
    var map = {а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'yu',ю:'yu',я:'ya'};
    return s.toLowerCase().replace(/[а-яё]/g, function (c) { return map[c] || c; }).replace(/[^a-z0-9.]+/g, "-").replace(/\./g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  }

  /* ---------- старт ---------- */
  checkAuth();
})();
