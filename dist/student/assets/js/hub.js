/* Каталог УМК: реестр курсов, поиск, фильтры, читалка, тема, PWA. */
(function () {
  "use strict";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var DATA = "data/courses.json";
  var LS = { theme: "umk.theme", fav: "umk.favs", recent: "umk.recent", filters: "umk.filters" };

  /* Учебный год начинается 1 сентября. Зимняя сессия и каникулы относятся к
     первому семестру, поэтому граница — не 31 августа, а конец января. */
  function termOf(now) {
    var y = now.getFullYear(), m = now.getMonth() + 1, d = now.getDate();
    if (m >= 9) return { start: y, part: 1 };
    if (m === 1 && d <= 25) return { start: y - 1, part: 1 };
    return { start: y - 1, part: 2 };
  }
  function termId(t) { return t.start + "-" + (t.start + 1) + "-" + t.part; }
  var CURRENT_TERM = termId(termOf(new Date()));

  // метку выводим из кода: ручная подпись «осень» уже однажды соврала про весну
  function termLabel(id) {
    var p = /^(\d{4})-(\d{4})-([12])$/.exec(id);
    if (!p) return id;
    return p[1].slice(2) + "/" + p[2].slice(2) + " · " + p[3] + " сем.";
  }
  function isPast(id) { return id < CURRENT_TERM; }

  var state = { courses: [], meta: {}, f: { q: "", course: null, term: null, group: null, kind: null, recent: false }, sort: "code" };

  /* ---------- тема ---------- */
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    var m = $('meta[name=theme-color]');
    if (m) m.setAttribute("content", t === "light" ? "#f4f6fa" : "#0f1720");
    try { localStorage.setItem(LS.theme, t); } catch (e) {}
  }
  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(LS.theme); } catch (e) {}
    applyTheme(saved || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
    $("#themeBtn").addEventListener("click", function () {
      applyTheme(document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light");
    });
  }

  /* ---------- хранилище ---------- */
  function lsGet(k, dflt) { try { return JSON.parse(localStorage.getItem(k)) || dflt; } catch (e) { return dflt; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function favs() { return lsGet(LS.fav, []); }
  function recent() { return lsGet(LS.recent, []); }
  function markOpen(slug) {
    var r = recent().filter(function (x) { return x.slug !== slug; });
    r.unshift({ slug: slug, at: Date.now() });
    lsSet(LS.recent, r.slice(0, 30));
  }

  /* ---------- фильтрация ---------- */
  function haystack(c) {
    return [c.code, c.title, c.short, c.summary, c.kind, (c.tags || []).join(" "), (c.groups || []).join(" "),
      (c.topics ? c.topics.lectures + " лекций " + c.topics.practicals + " практических" : "")].join(" ").toLowerCase();
  }
  function norm(s) { return s.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " "); }
  function visible() {
    var q = norm(state.f.q).trim();
    var words = q ? q.split(/[ ,]+/) : [];
    var out = state.courses.filter(function (c) {
      var f = state.f;
      if (c.hidden) return false;
      if (f.course && String(c.course) !== f.course) return false;
      if (f.kind && c.kind !== f.kind) return false;
      if (f.group && (c.groups || []).indexOf(f.group) < 0) return false;
      if (f.term && (c.terms || []).indexOf(f.term) < 0) return false;
      if (f.recent && (c.terms || []).indexOf(CURRENT_TERM) < 0) return false;
      if (!words.length) return true;
      var h = norm(haystack(c));
      return words.every(function (w) { return h.indexOf(w) >= 0; });
    });
    var s = state.sort;
    out.sort(function (a, b) {
      if (s === "course") return a.course - b.course || a.code.localeCompare(b.code, "ru");
      if (s === "size") return size(b) - size(a);
      if (s === "title") return a.title.localeCompare(b.title, "ru");
      return a.code.localeCompare(b.code, "ru", { numeric: true });
    });
    return out;
  }
  function size(c) { return (c.topics.lectures + c.topics.practicals); }

  /* ---------- рендер ---------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function chips(host, values, key, labels) {
    var cur = state.f[key];
    values.forEach(function (v) {
      var b = document.createElement("button");
      b.className = "chip" + (cur === String(v) ? " on" : "");
      b.textContent = labels ? labels(v) : v;
      b.onclick = function () {
        state.f[key] = state.f[key] === String(v) ? null : String(v);
        lsSet(LS.filters, state.f); render();
      };
      host.appendChild(b);
    });
  }

  function allTerms() {
    var seen = [];
    state.courses.forEach(function (c) {
      (c.terms || []).forEach(function (t) { if (seen.indexOf(t) < 0) seen.push(t); });
    });
    // актуальные и будущие — первыми, завершённые уходят вниз списка
    return seen.sort(function (a, b) {
      var pa = isPast(a) ? 1 : 0, pb = isPast(b) ? 1 : 0;
      return pa - pb || (a < b ? -1 : a > b ? 1 : 0);
    });
  }

  function renderFilters() {
    ["fCourse", "fTerm", "fGroup", "fKind"].forEach(function (id) {
      var host = $("#" + id);
      host.innerHTML = "<span>" + host.querySelector("span").textContent + "</span>";
    });
    var courses = uniq(state.courses.map(function (c) { return c.course; })).sort();
    chips($("#fCourse"), courses, "course", function (v) { return v + " курс"; });
    chips($("#fKind"), uniq(state.courses.map(function (c) { return c.kind; })).sort(), "kind");
    chips($("#fGroup"), uniq(state.courses.map(function (c) { return c.groups || []; }).reduce(function (a, b) { return a.concat(b); }, [])).sort(), "group");
    var termHost = $("#fTerm");
    allTerms().forEach(function (id) {
      var b = document.createElement("button");
      b.className = "chip" + (state.f.term === id ? " on" : "") + (isPast(id) ? " past" : "");
      b.textContent = termLabel(id);
      if (id === CURRENT_TERM) b.title = "идёт сейчас";
      b.onclick = function () { state.f.term = state.f.term === id ? null : id; lsSet(LS.filters, state.f); render(); };
      termHost.appendChild(b);
    });
  }

  function uniq(a) { return a.filter(function (v, i) { return a.indexOf(v) === i; }); }

  function card(c) {
    var fav = favs().indexOf(c.slug) >= 0;
    var active = (c.terms || []).indexOf(CURRENT_TERM) >= 0;
    var el = document.createElement("article");
    el.className = "card";
    el.style.setProperty("--tint", c.color || "var(--acc)");
    el.tabIndex = 0;

    var anchors = (c.anchors || []).map(function (a) {
      return '<option value="' + a + '">' + anchorName(a) + "</option>";
    }).join("");

    el.innerHTML =
      '<button class="stars' + (fav ? " on" : "") + '" title="В избранное">' + (fav ? "★" : "☆") + "</button>" +
      '<div class="card-top"><span class="code">' + esc(c.code) + "</span>" +
      "<h3>" + esc(c.title) + "</h3></div>" +
      '<p class="sum">' + esc(c.summary) + "</p>" +
      '<div class="meta">' +
      '<span class="tag">' + c.course + " курс</span>" +
      (c.twoYears ? '<span class="tag">2 курса</span>' : "") +
      (c.groups || []).map(function (g) { return '<span class="tag">' + esc(g) + "</span>"; }).join("") +
      (active ? '<span class="tag hot">идёт сейчас</span>' : "") +
      "</div>" +
      '<div class="bar"><span>Лекции <b>' + c.topics.lectures + "</b></span>" +
      "<span>Практические <b>" + c.topics.practicals + "</b></span>" +
      "<span>Объём <b>" + mb(c.bytes) + "</b></span></div>" +
      mats(c) +
      '<div class="card-acts">' +
      '<button class="btn pri" data-act="open">Открыть курс</button>' +
      '<a class="btn ghost" href="' + esc(c.entry) + '" target="_blank" rel="noopener">Новая вкладка ↗</a>' +
      '<span class="jump"><select data-act="jump" aria-label="Перейти к разделу">' + anchors + "</select></span>" +
      "</div>";

    el.querySelector(".stars").onclick = function (e) {
      e.stopPropagation();
      var f = favs(), i = f.indexOf(c.slug);
      if (i >= 0) f.splice(i, 1); else f.push(c.slug);
      lsSet(LS.fav, f); renderGrid();
    };
    el.querySelector('[data-act=open]').onclick = function (e) { e.stopPropagation(); open(c); };
    el.querySelector('[data-act=jump]').onchange = function (e) {
      e.stopPropagation(); open(c, e.target.value);
    };
    el.onclick = function () { open(c); };
    el.onkeydown = function (e) { if (e.key === "Enter") open(c); };
    return el;
  }

  function mb(bytes) {
    if (!bytes) return "—";
    return bytes > 1048576 ? (bytes / 1048576).toFixed(1) + " МБ" : Math.round(bytes / 1024) + " КБ";
  }

  // КТП и рабочие программы: скачиваются прямо из карточки
  function mats(c) {
    var list = c.materials || [];
    if (!list.length) return "";
    return '<div class="mats"><span class="mats-h">Материалы · ' + list.length + "</span>" +
      list.map(function (m) {
        return '<a href="' + esc(m.path) + '" download title="' + esc(m.name) + '">' +
          '<i>' + esc(m.kind) + "</i>" + esc(m.name.length > 46 ? m.name.slice(0, 46) + "…" : m.name) + "</a>";
      }).join("") + "</div>";
  }

  function anchorName(a) {
    return { start: "Начало курса", search: "Поиск по курсу", map: "Карта дисциплины",
      "course-map": "Карта дисциплины", roadmap: "Маршрут по курсу", lectures: "Лекции",
      "deep-lectures": "Лекции подробно", practicals: "Практические работы",
      coursework: "Курсовая работа", project: "Итоговый проект", capstone: "Сквозной проект",
      consultations: "Консультации", "technical-spec": "Техническое задание",
      submission: "Форма сдачи отчёта", assessment: "Критерии оценивания",
      final: "Итоговый контроль", course3: "3 курс", course4: "4 курс",
      teacher: "Преподавателю", grades: "Ведомость" }[a] || a;
  }

  function renderGrid() {
    var list = visible(), grid = $("#grid");
    grid.innerHTML = "";
    list.forEach(function (c) { grid.appendChild(card(c)); });
    $("#empty").hidden = list.length > 0;
    $("#found").textContent = list.length + " из " + state.courses.length;
  }

  function renderStats() {
    var L = 0, P = 0, G = {};
    state.courses.forEach(function (c) {
      L += c.topics.lectures; P += c.topics.practicals;
      (c.groups || []).forEach(function (g) { G[g] = 1; });
    });
    $("#heroStats").innerHTML =
      stat(state.courses.length, "дисциплин") + stat(L, "лекционных тем") +
      stat(P, "практических работ") + stat(Object.keys(G).length, "учебных групп") +
      stat(recent().length ? "есть" : "—", "вы открывали");
  }
  function stat(n, l) { return '<div class="stat"><b>' + n + "</b><span>" + l + "</span></div>"; }

  function render() { renderFilters(); renderGrid(); }

  /* ---------- читалка ---------- */
  var reader = { cur: null };
  function open(c, anchor) {
    reader.cur = c;
    markOpen(c.slug);
    $("#rTitle").textContent = c.code + " · " + c.short;
    var base = c.entry;
    $("#rFrame").src = base + (anchor ? "#" + anchor : "");
    $("#rOpen").href = base;
    var jump = $("#rJump");
    jump.innerHTML = '<option value="">Раздел…</option>' + (c.anchors || []).map(function (a) {
      return '<option value="' + a + '"' + (a === anchor ? " selected" : "") + ">" + anchorName(a) + "</option>";
    }).join("");
    $("#reader").hidden = false;
    document.body.style.overflow = "hidden";
    if (history.replaceState) history.replaceState(null, "", "?course=" + c.slug + (anchor ? "#" + anchor : ""));
    renderStats();
  }
  function close() {
    $("#reader").hidden = true;
    $("#rFrame").src = "about:blank";
    document.body.style.overflow = "";
    reader.cur = null;
    if (history.replaceState) history.replaceState(null, "", location.pathname);
  }

  /* ---------- данные ---------- */
  function load() {
    return fetch(DATA, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }
  function loadFallback() {
    // file:// без сервера fetch не работает — тянем тот же JSON через script-обёртку
    return new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = "data/courses.js";
      s.onload = function () { res(window.__UMK_COURSES__); };
      s.onerror = function () { rej(new Error("no data")); };
      document.head.appendChild(s);
    });
  }

  /* ---------- PWA ---------- */
  var deferred = null;
  function initPWA() {
    if (!("serviceWorker" in navigator) || location.protocol === "file:") {
      $("#swState").textContent = "офлайн-режим недоступен при открытии через file:// — запустите локальный сервер";
      return;
    }
    navigator.serviceWorker.register("sw.js").then(function (reg) {
      $("#swState").textContent = "офлайн-кэш активен";
      // тяжёлые КТП/PDF докачиваем фоном, когда оболочка уже открыта
      if (reg.active) reg.active.postMessage("precache-deferred");
      reg.addEventListener("updatefound", function () {
        var nw = reg.installing;
        nw && nw.addEventListener("statechange", function () {
          if (nw.state === "installed" && navigator.serviceWorker.controller) {
            $("#swState").innerHTML = 'доступна новая версия · <button class="btn ghost" id="rl" style="padding:3px 8px">Обновить</button>';
            var b = $("#rl"); b && (b.onclick = function () { location.reload(); });
          }
        });
      });
    }).catch(function () { $("#swState").textContent = "service worker не зарегистрирован"; });

    addEventListener("beforeinstallprompt", function (e) {
      e.preventDefault(); deferred = e;
      var a = $("#installLink"); a.hidden = false;
      a.onclick = function (ev) {
        ev.preventDefault(); deferred.prompt(); deferred = null; a.hidden = true;
      };
    });
  }

  /* ---------- старт ---------- */
  function boot(data) {
    state.courses = (data.courses || []).filter(function (c) { return !c.hidden; });
    state.meta = data.meta || {};
    // имя преподавателя и логотип приходят из реестра, а не зашиты в разметку
    if (state.meta.teacher) {
      var t = $("#teacherName");
      if (t) t.textContent = state.meta.teacher;
    }
    try { Object.assign(state.f, lsGet(LS.filters, {})); } catch (e) {}
    state.f.q = "";
    // прошлой осенью фильтр мог остаться включённым: без сброса каталог пуст
    if (state.f.term && allTerms().indexOf(state.f.term) < 0) { state.f.term = null; lsSet(LS.filters, state.f); }

    renderFilters(); renderStats(); renderGrid();
    $("#buildInfo").textContent = "обновлено " + (state.meta.updated || "—");

    var deb;
    $("#q").addEventListener("input", function (e) {
      clearTimeout(deb);
      deb = setTimeout(function () { state.f.q = e.target.value; renderGrid(); }, 120);
    });
    $("#sortBy").addEventListener("change", function (e) { state.sort = e.target.value; renderGrid(); });
    $("#onlyRecent").addEventListener("change", function (e) { state.f.recent = e.target.checked; renderGrid(); });
    $("#rClose").addEventListener("click", close);
    $("#rJump").addEventListener("change", function (e) {
      if (reader.cur) { $("#rFrame").src = reader.cur.entry + "#" + e.target.value; }
    });
    addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !$("#reader").hidden) close();
      if (e.key === "/" && document.activeElement !== $("#q")) { e.preventDefault(); $("#q").focus(); }
    });

    // глубокая ссылка ?course=mdk-06-01#l15
    var m = /[?&]course=([\w-]+)/.exec(location.search);
    if (m) {
      var c = state.courses.filter(function (x) { return x.slug === m[1]; })[0];
      if (c) open(c, location.hash.replace("#", ""));
    }
    initPWA();
  }

  initTheme();
  load().then(boot).catch(function () {
    loadFallback().then(boot).catch(function () {
      $("#grid").innerHTML = '<p class="empty">Не удалось загрузить реестр дисциплин. Откройте портал через локальный сервер: <code>python -m http.server 8080</code></p>';
    });
  });
})();
