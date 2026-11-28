/* Расписание и дедлайны: импорт CSV, хранение в браузере, темы КТП. */
(function () {
  "use strict";
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  var LS = { theme: "umk.theme", items: "umk.deadlines.v1", ktp: "umk.ktp.v1" };
  var TODAY = new Date(); TODAY.setHours(0, 0, 0, 0);
  var MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

  var st = { items: [], ktp: null, courses: [], view: "soon", q: "", group: null, course: null };

  /* тема */
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    var m = $('meta[name=theme-color]'); if (m) m.setAttribute("content", t === "light" ? "#f4f6fa" : "#0f1720");
    try { localStorage.setItem(LS.theme, t); } catch (e) {}
  }
  (function () {
    var s = null; try { s = localStorage.getItem(LS.theme); } catch (e) {}
    applyTheme(s || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
    $("#themeBtn").onclick = function () {
      applyTheme(document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light");
    };
  })();

  function lsGet(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  /* ---------- CSV ---------- */
  function decode(buf) {
    var u = new Uint8Array(buf);
    if (u[0] === 0xEF && u[1] === 0xBB && u[2] === 0xBF) return new TextDecoder("utf-8").decode(u.subarray(3));
    var t = new TextDecoder("utf-8", { fatal: true });
    try { return t.decode(u); } catch (e) { return new TextDecoder("cp1251").decode(u); }
  }
  function splitRows(text) {
    var delim = (text.split("\n")[0].match(/;/g) || []).length >= (text.split("\n")[0].match(/,/g) || []).length ? ";" : ",";
    var rows = [], row = [], cell = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
        continue;
      }
      if (c === '"') q = true;
      else if (c === delim) { row.push(cell); cell = ""; }
      else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else if (c !== "\r") cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return x.trim(); }); });
  }
  var ALIAS = {
    disc: ["дисциплина", "умк", "предмет", "course"],
    code: ["код", "код работы", "номер", "pr", "code"],
    name: ["название", "название работы", "работа", "тема", "title"],
    type: ["тип", "вид", "type"],
    date: ["дедлайн", "дата", "срок", "дата сдачи", "deadline", "date"],
    grp: ["группа", "группы", "group"],
    varn: ["вариантов", "варианты", "variants"],
    ball: ["баллы", "балл", "points"],
    auto: ["автопроверка", "проверка", "check"],
    fmt: ["формат", "формат сдачи", "format"]
  };
  function parseDate(s) {
    if (!s) return null;
    s = String(s).trim();
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    m = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{2,4})/.exec(s);
    if (m) { var y = +m[3]; if (y < 100) y += 2000; return new Date(y, +m[2] - 1, +m[1]); }
    m = /^(\d{1,2})\s+([а-яё]+)\.?(\s+(\d{4}))?/i.exec(s);
    if (m) {
      var idx = MONTHS.map(function (x) { return x.slice(0, 3); }).indexOf(m[2].slice(0, 3).toLowerCase().replace("г", ""));
      if (idx >= 0) return new Date(m[4] ? +m[4] : TODAY.getFullYear(), idx, +m[1]);
    }
    return null;
  }
  function csvToItems(rows) {
    if (!rows.length) return [];
    var head = rows[0].map(function (h) { return h.trim().toLowerCase(); });
    var map = {};
    Object.keys(ALIAS).forEach(function (key) {
      for (var i = 0; i < head.length; i++) {
        if (ALIAS[key].indexOf(head[i]) >= 0) { map[key] = i; break; }
      }
    });
    if (map.date == null || map.name == null) throw new Error("в CSV нет столбцов «Название работы» и «Дедлайн»");
    return rows.slice(1).map(function (r) {
      var g = function (k) { return map[k] != null ? String(r[map[k]] || "").trim() : ""; };
      return {
        disc: g("disc"), code: g("code"), name: g("name"), type: g("type") || "практическая",
        date: parseDate(g("date")), group: g("grp"), variants: g("varn"), points: g("ball"),
        auto: g("auto"), fmt: g("fmt")
      };
    }).filter(function (x) { return x.name && x.date; });
  }

  /* ---------- примеры ---------- */
  function sample() {
    var d = function (n) { var x = new Date(TODAY); x.setDate(x.getDate() + n); return x; };
    var raw = [
      ["МДК.06.01", "И3А", "ПР-03", "Мониторинг ИС средствами Zabbix", "практическая", 2, 4, 10, "файлы", "zip"],
      ["МДК.06.01", "И3А", "ПР-04", "План внедрения: этапы и риски", "практическая", 7, 4, 10, "ручная", "docx"],
      ["МДК.06.01", "И3А", "ДЗ-01", "Обследование ИС организации", "домашняя", -3, 2, 6, "ручная", "pdf"],
      ["МДК.06.01", "И3А", "ИТОГ", "Сквозной проект внедрения ИС", "проект", 21, 0, 30, "защита", "демо"],
      ["МДК.09.01", "И4Б", "ПР-07", "REST API: CRUD и валидация", "практическая", 3, 6, 12, "репозиторий", "git"],
      ["МДК.09.01", "И4Б", "ПР-08", "Аутентификация и хеширование паролей", "практическая", 10, 6, 12, "репозиторий", "git"],
      ["МДК.09.01", "И4Б", "КУРС", "Курсовой веб-продукт: релиз 1", "проект", 30, 0, 40, "авто + защита", "url"],
      ["МДК.08.01", "И3Б", "УЗ-12", "Дизайн-система: токены и компоненты", "учебная", 1, 3, 8, "figma", "ссылка"],
      ["МДК.08.01", "И3Б", "УЗ-14", "Доступность: контраст и клавиатура", "учебная", 14, 3, 8, "авто", "html"],
      ["ОПД.11", "И3Б", "ПР-09", "Разработка сети кампуса: VLAN и маршрутизация", "практическая", 5, 4, 14, "схема + отчёт", "pdf"],
      ["ОПД.11", "И3А", "ПР-05", "Подсеть и маски: расчёт адресации", "практическая", -1, 4, 8, "авто", "текст"],
      ["ОПД.04", "И2Б", "ПР-11", "Сортировки: сравнение сложности", "практическая", 4, 5, 10, "pytest", "py"],
      ["ОПД.04", "И3Б", "КР", "Курсовой проект: обработка данных", "проект", 40, 0, 30, "pytest", "zip"],
      ["МДК.06.02", "И3А", "ПР-06", "Регламент службы поддержки и SLA", "практическая", 9, 4, 10, "ручная", "docx"],
      ["МДК.05.01", "И3Б", "ПР-09", "Прототип интерфейса: от ТЗ к макету", "практическая", 6, 4, 12, "figma", "ссылка"]
    ];
    return raw.map(function (r) {
      return { disc: r[0], group: r[1], code: r[2], name: r[3], type: r[4], date: d(r[5]), variants: r[6], points: r[7], auto: r[8], fmt: r[9] };
    });
  }

  /* ---------- вычисления ---------- */
  function daysLeft(it) { return Math.round((it.date - TODAY) / 86400000); }
  function fmtDate(d) { return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" }); }
  function isoWeek(d) {
    var t = new Date(d.getTime()); t.setHours(0, 0, 0, 0);
    t.setDate(t.getDate() + 3 - ((t.getDay() + 6) % 7));
    var w1 = new Date(t.getFullYear(), 0, 4);
    return t.getFullYear() + "-W" + String(1 + Math.round(((t - w1) / 86400000 - 3 + ((w1.getDay() + 6) % 7)) / 7)).padStart(2, "0");
  }
  function weekRange(d) {
    var mon = new Date(d); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
    var sun = new Date(mon); sun.setDate(sun.getDate() + 6);
    return fmtDate(mon) + " — " + fmtDate(sun);
  }
  function filtered() {
    var q = st.q.toLowerCase().replace(/ё/g, "е");
    return st.items.filter(function (it) {
      if (st.group && it.group !== st.group) return false;
      if (st.course && it.disc !== st.course) return false;
      if (!q) return true;
      return (it.disc + " " + it.name + " " + it.code + " " + it.type + " " + it.group).toLowerCase().replace(/ё/g, "е").indexOf(q) >= 0;
    }).sort(function (a, b) { return a.date - b.date; });
  }

  /* ---------- рендер ---------- */
  function row(it) {
    var n = daysLeft(it), cls = n < 0 ? "overdue" : (n <= 3 ? "soon" : "");
    var left = n < 0 ? "просрочено на " + Math.abs(n) + " дн." : (n === 0 ? "сегодня" : "через " + n + " дн.");
    var c = courseByCode(it.disc);
    var link = c ? '<a class="badge" href="' + esc(c.entry) + '">открыть курс ↗</a>' : "";
    return '<div class="dl ' + cls + '">' +
      '<div class="when"><b>' + it.date.getDate() + "</b><span>" + MONTHS[it.date.getMonth()] + "</span></div>" +
      '<div class="dl-body"><b>' + esc(it.code ? it.code + " · " + it.name : it.name) + "</b>" +
      "<p>" + esc(it.disc) + (it.group ? " · " + esc(it.group) : "") + " · " + esc(it.type) +
      (it.variants ? " · " + esc(it.variants) + " вар." : "") + (it.points ? " · " + esc(it.points) + " б." : "") +
      (it.fmt ? " · формат: " + esc(it.fmt) : "") + "</p></div>" +
      '<div class="dl-side"><span class="left">' + left + "</span>" +
      (it.auto ? '<span class="badge">' + esc(it.auto) + "</span>" : "") + link + "</div></div>";
  }
  function courseByCode(code) {
    if (!code) return null;
    var n = code.replace(/\s/g, "").toLowerCase();
    return st.courses.filter(function (c) {
      return c.code.replace(/\s/g, "").toLowerCase() === n || c.slug === n;
    })[0] || null;
  }
  function chips(id, values, key, fmt) {
    var host = $(id);
    var label = host.querySelector("span").textContent;
    host.innerHTML = "<span>" + label + "</span>";
    values.forEach(function (v) {
      var b = document.createElement("button");
      b.className = "chip" + (st[key] === v ? " on" : "");
      b.textContent = fmt ? fmt(v) : v;
      b.onclick = function () { st[key] = st[key] === v ? null : v; render(); };
      host.appendChild(b);
    });
  }
  function stats(list) {
    var over = list.filter(function (x) { return daysLeft(x) < 0; }).length;
    var soon = list.filter(function (x) { var n = daysLeft(x); return n >= 0 && n <= 7; }).length;
    var pts = list.reduce(function (a, b) { return a + (parseInt(b.points, 10) || 0); }, 0);
    $("#sumStats").innerHTML =
      stat(list.length, "работ в графике") + stat(over, "просрочено") +
      stat(soon, "на этой неделе") + stat(pts || "—", "баллов всего") +
      stat(Object.keys(groupSet()).length, "групп");
  }
  function stat(n, l) { return '<div class="stat"><b>' + n + "</b><span>" + l + "</span></div>"; }
  function groupSet() {
    var g = {}; st.items.forEach(function (i) { if (i.group) g[i.group] = 1; }); return g;
  }

  function render() {
    var list = filtered();
    $("#found").textContent = list.length + " записей";
    stats(filtered());
    chips("#fGroup", Object.keys(groupSet()).sort(), "group");
    chips("#fCourse", Object.keys(st.items.reduce(function (a, i) { if (i.disc) a[i.disc] = 1; return a; }, {})).sort(), "course");

    var html = "";
    if (st.view === "soon") {
      var up = list.filter(function (x) { return daysLeft(x) >= 0; });
      var late = list.filter(function (x) { return daysLeft(x) < 0; });
      html = sect("Ближайшие 14 дней", up.filter(function (x) { return daysLeft(x) <= 14; })) +
        sect("Дальше", up.filter(function (x) { return daysLeft(x) > 14; })) +
        sect("Просрочено", late);
    } else if (st.view === "week") {
      var byW = {};
      list.forEach(function (i) { (byW[isoWeek(i.date)] = byW[isoWeek(i.date)] || []).push(i); });
      html = Object.keys(byW).sort().map(function (w) {
        return '<div class="week-head"><b>' + w + "</b><span>" + weekRange(byW[w][0].date) + " · " + byW[w].length + " работ</span></div>" +
          byW[w].map(row).join("");
      }).join("");
    } else if (st.view === "course") {
      var byC = {};
      list.forEach(function (i) { (byC[i.disc || "без дисциплины"] = byC[i.disc || "без дисциплины"] || []).push(i); });
      html = Object.keys(byC).sort().map(function (c) {
        var cc = courseByCode(c);
        return '<div class="course-block"><h3>' + esc(c) + "</h3>" +
          '<p class="sub">' + byC[c].length + " работ · " + weekRange(byC[c][0].date) +
          (cc ? ' · <a href="' + esc(cc.entry) + '">материалы курса ↗</a>' : "") + "</p>" +
          byC[c].map(row).join("") + "</div>";
      }).join("");
    } else {
      html = renderKtp();
    }
    $("#panel").innerHTML = html;
    $("#empty").hidden = !!html;
    $("#srcInfo").textContent = "источник: " + (st.items.length ? "график сохранён в браузере (" + st.items.length + " записей)" : "график не загружен");
  }
  function sect(t, arr) { return arr.length ? '<div class="dl-group"><h2>' + t + "</h2>" + arr.map(row).join("") + "</div>" : ""; }

  var ktpPick = {};   // slug -> выбранный файл КТП

  function renderKtp() {
    if (!st.ktp) return '<p class="empty">КТП ещё не обработаны сборкой (data/ktp/index.json).</p>';
    var out = "";
    Object.keys(st.ktp).forEach(function (slug) {
      var files = st.ktp[slug];
      var names = Object.keys(files).filter(function (n) { return files[n].rows && files[n].rows.length; });
      if (!names.length) return;
      var pick = ktpPick[slug] && names.indexOf(ktpPick[slug]) >= 0
        ? ktpPick[slug]
        : (names.filter(function (n) { return !/2024-2025|2025-2026/.test(files[n].title); })[0] || names[0]);
      var f = files[pick];
      var c = st.courses.filter(function (x) { return x.slug === slug; })[0];

      // колонки берём из самого файла: в КТП из xlsx набор отличается от csv
      var want = ["Раздел", "Тема", "Вид занятия", "Длительность", "Дата", "Дом.задание", "Требования к студентам", "Материалы", "Описание темы"];
      var cols = want.filter(function (k) { return f.rows.some(function (r) { return r[k]; }); });
      (f.columns || []).forEach(function (k) { if (cols.indexOf(k) < 0 && k && cols.length < 9) cols.push(k); });

      var rows = f.rows.map(function (r) {
        var isSec = r["Тема"] && !r["Вид занятия"] && !r["Занятие"];
        var tds = cols.map(function (col) {
          var v = r[col] || "";
          return '<td' + (col === "Тема" ? ' class="t"' : "") + ">" +
            esc(v.length > 180 ? v.slice(0, 180) + "…" : v) + "</td>";
        }).join("");
        return "<tr" + (isSec ? ' class="sec-row"' : "") + ">" + tds + "</tr>";
      }).join("");

      var kinds = {};
      f.rows.forEach(function (r) { var k = r["Вид занятия"] || r["Занятие"]; if (k) kinds[k] = (kinds[k] || 0) + 1; });
      var opts = names.map(function (n) {
        return '<option value="' + esc(n) + '"' + (n === pick ? " selected" : "") + ">" +
          esc(files[n].title.replace(/^импорта\s+КТП\s*/i, "").slice(0, 70)) + "</option>";
      }).join("");

      out += '<div class="course-block" data-slug="' + esc(slug) + '"><h3>' + esc(c ? c.code + " · " + c.title : slug) + "</h3>" +
        '<p class="sub">' + f.rows.length + " строк плана · " + f.rows.filter(function (r) { return /лекц/i.test(r["Вид занятия"] || ""); }).length + " лекций · " +
        f.rows.filter(function (r) { return /практ/i.test(r["Вид занятия"] || ""); }).length + " практических" +
        (c ? ' · <a href="' + esc(c.entry) + '">открыть курс ↗</a>' : "") + "</p>" +
        (names.length > 1 ? '<p><label style="font-size:12.5px;color:var(--tx3)">КТП: <select data-ktp="' + esc(slug) + '">' + opts + "</select></label></p>" : "") +
        '<p>' + Object.keys(kinds).map(function (k) {
          return '<span class="pill' + (/экзамен|зачёт|консульт|дом/i.test(k) ? " exam" : "") + '">' + esc(k) + " · " + kinds[k] + "</span>";
        }).join("") + "</p>" +
        '<div class="scroll"><table class="ktp"><thead><tr>' +
        cols.map(function (c2) { return "<th>" + esc(c2) + "</th>"; }).join("") +
        "</tr></thead><tbody>" + rows + "</tbody></table></div></div>";
    });
    $("select[data-ktp]").forEach(function (sel) {
      sel.onchange = function () { ktpPick[sel.dataset.ktp] = sel.value; render(); };
    });
    return out;
  }

  /* ---------- действия ---------- */
  function save(items, note) {
    st.items = items; lsSet(LS.items, items); render();
    flash(note || "график загружен");
  }
  function flash(msg) {
    var el = $("#srcInfo");
    el.textContent = "✓ " + msg;
    setTimeout(function () { render(); }, 1800);
  }
  $("#csvFile").onchange = function (e) {
    var f = e.target.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var items = csvToItems(splitRows(decode(rd.result)));
        if (!items.length) throw new Error("подходящих строк не найдено");
        save(items, "импортировано " + items.length + " записей из " + f.name);
      } catch (err) { alert("Не удалось прочитать CSV: " + err.message); }
    };
    rd.readAsArrayBuffer(f);
  };
  $("#useSample").onclick = function () { save(sample(), "загружен демонстрационный график"); };
  $("#clearAll").onclick = function () { if (confirm("Удалить загруженный график из браузера?")) save([], "график очищен"); };
  $("#expJson").onclick = function () {
    var blob = new Blob([JSON.stringify(st.items.map(function (i) {
      return { disc: i.disc, group: i.group, code: i.code, name: i.name, type: i.type, date: i.date.toISOString().slice(0, 10), variants: i.variants, points: i.points, auto: i.auto, fmt: i.fmt };
    }), null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "deadlines.json"; a.click();
  };
  $("#viewSw").onclick = function (e) {
    var b = e.target.closest("[data-view]"); if (!b) return;
    $$("#viewSw .chip").forEach(function (x) { x.classList.remove("on"); });
    b.classList.add("on"); st.view = b.dataset.view; render();
  };
  var deb;
  $("#q").oninput = function (e) { clearTimeout(deb); deb = setTimeout(function () { st.q = e.target.value; render(); }, 120); };

  /* ---------- старт ---------- */
  function boot(courses) {
    st.courses = courses.courses || [];
    st.items = lsGet(LS.items, []).map(function (i) { i.date = new Date(i.date); return i; });
    fetch("data/ktp/index.json").then(function (r) { return r.ok ? r.json() : null; })
      .then(function (k) { st.ktp = k; $("#ktpInfo").textContent = "КТП: " + (k ? Object.keys(k).length + " дисциплин" : "нет данных"); render(); })
      .catch(function () { render(); });

    // график из репозитория виден всем; локальный импорт преподавателя приоритетнее
    if (!st.items.length) {
      fetch("data/deadlines.json", { cache: "no-cache" }).then(function (r) {
        return r.ok ? r.json() : null;
      }).then(function (d) {
        if (d && d.items && d.items.length && !st.items.length) {
          st.items = d.items.map(function (i) { i.date = new Date(i.date); return i; });
          $("#srcInfo").textContent = "источник: график из репозитория, обновлён " + (d.updated || "—");
        }
        render();
      }).catch(function () { render(); });
    }
    render();
  }
  fetch("data/courses.json").then(function (r) { return r.json(); }).then(boot).catch(function () {
    var s = document.createElement("script");
    s.src = "data/courses.js";
    s.onload = function () { boot(window.__UMK_COURSES__ || { courses: [] }); };
    s.onerror = function () { boot({ courses: [] }); };
    document.head.appendChild(s);
  });
})();
