/* Панель «Правка» в шапке каталога. Есть только в dist/full: в студенческой
   сборке нет ни этой кнопки, ни файла, ни API (см. tools/build.py, tools/serve.py).

   Пароль сверяет сервер, браузер получает только сессионную cookie. Сохранение
   пишет data/courses.json и перезапускает сборку, поэтому правку сразу видят
   студенты после обновления страницы — вручную JSON редактировать не нужно. */
(function () {
  "use strict";

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var FIELDS = [
    ["code", "Код", "МДК 05.01"],
    ["title", "Название", "Проектирование и дизайн ИС"],
    ["short", "Коротко (в шапке)", "Дизайн ИС"],
    ["kind", "Тип", "МДК"],
    ["course", "Курс", "2"],
    ["color", "Цвет карточки", "#5fd0a0"]
  ];
  var AREAS = [
    ["summary", "Описание в карточке", false],
    ["tags", "Теги через запятую (ищутся поиском)", true],
    ["groups", "Группы через запятую", true],
    ["terms", "Семестры через запятую: 2026-2027-1, 2026-2027-2", true]
  ];

  var st = { data: null, sources: {}, dirty: false, editing: null };

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function api(path, body) {
    var opt = { headers: { "Content-Type": "application/json" }, credentials: "same-origin" };
    if (body !== undefined) { opt.method = "POST"; opt.body = JSON.stringify(body); }
    return fetch(path, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || ("HTTP " + r.status));
        return j;
      });
    });
  }

  /* ---------- разметка окна ---------- */
  function shell(title, inner) {
    var host = document.createElement("div");
    host.className = "edit-modal";
    host.innerHTML =
      '<div class="edit-panel" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
      '<div class="edit-head"><b>' + esc(title) + "</b>" +
      '<button class="icon-btn" data-close title="Закрыть">×</button></div>' +
      '<div class="edit-body">' + inner + "</div>" +
      "</div>";
    document.body.appendChild(host);
    host.addEventListener("click", function (e) {
      if (e.target === host || e.target.hasAttribute("data-close")) close();
    });
    return host;
  }
  // закрывает верхнее окно: список и форма могут быть открыты одновременно
  function close() {
    var list = document.querySelectorAll(".edit-modal");
    if (list.length) list[list.length - 1].remove();
  }
  function closeAll() {
    var list = document.querySelectorAll(".edit-modal");
    for (var i = 0; i < list.length; i++) list[i].remove();
  }

  /* ---------- вход ---------- */
  function askPassword() {
    var win = shell("Правка каталога",
      '<p class="edit-hint">Раздел для преподавателя: список дисциплин, названия, ' +
      "группы, семестры. Студенты этих кнопок не видят.</p>" +
      '<form id="fLogin" autocomplete="off">' +
      '<input id="fPw" type="password" placeholder="Пароль" autocomplete="current-password" required>' +
      '<p class="err" id="fErr"></p>' +
      '<div class="btns"><button class="btn pri" type="submit">Войти</button></div></form>');
    var pw = $("#fPw", win);
    pw.focus();
    $("#fLogin", win).onsubmit = function (e) {
      e.preventDefault();
      api("/api/login", { password: pw.value }).then(function () {
        pw.value = "";
        close();
        openList();
      }).catch(function (err) {
        $("#fErr", win).textContent = err.message;
        pw.select();
      });
    };
  }

  /* ---------- список дисциплин ---------- */
  function openList() {
    Promise.all([api("/api/courses"), api("/api/sources")]).then(function (res) {
      closeAll();
      st.data = res[0];
      st.sources = res[1].sources || {};
      var rows = (st.data.courses || []).map(function (c, i) {
        return "<tr" + (c.hidden ? ' class="off"' : "") + ">" +
          '<td><code>' + esc(c.code) + "</code></td>" +
          "<td>" + esc(c.title) + "</td>" +
          '<td class="num">' + esc(c.course) + "</td>" +
          "<td>" + esc((c.groups || []).join(", ")) + "</td>" +
          "<td>" + esc((c.terms || []).join(", ")) + "</td>" +
          '<td><div class="row-acts">' +
          '<button data-edit="' + i + '">Изменить</button>' +
          '<button data-hide="' + i + '">' + (c.hidden ? "Вернуть" : "Скрыть") + "</button>" +
          '<button class="del" data-del="' + i + '">Удалить</button>' +
          "</div></td></tr>";
      }).join("");

      var win = shell("Правка каталога · " + (st.data.courses || []).length + " дисциплин",
        '<div class="row-acts" style="margin-bottom:12px">' +
        '<button class="btn pri" id="bSave">Сохранить и пересобрать</button>' +
        '<button class="btn" id="bAdd">+ Дисциплина</button>' +
        '<button class="btn ghost" id="bOut">Выйти</button>' +
        "</div>" +
        '<p class="edit-hint" id="hint">' + (st.dirty
          ? "<b>Есть несохранённые правки.</b> Нажмите «Сохранить и пересобрать»."
          : "После сохранения портал пересобирается (~2 с) и студенты увидят изменения при следующем открытии.") +
        "</p>" +
        '<table class="admin-table"><thead><tr>' +
        "<th style='width:92px'>Код</th><th>Название</th><th style='width:52px'>Курс</th>" +
        "<th style='width:110px'>Группы</th><th style='width:150px'>Семестры</th>" +
        "<th style='width:186px'></th></tr></thead><tbody>" + rows + "</tbody></table>");

      win.addEventListener("click", function (e) {
        try {
          var t = e.target, i = t.getAttribute("data-edit");
          if (i !== null) return openForm(+i);
          i = t.getAttribute("data-hide");
          if (i !== null) { var c = st.data.courses[+i]; c.hidden = !c.hidden; st.dirty = true; close(); openList(); return; }
          i = t.getAttribute("data-del");
          if (i !== null) {
            var d = st.data.courses[+i];
            if (!confirm("Убрать «" + d.code + "» из каталога? Файлы УМК останутся на месте.")) return;
            st.data.courses.splice(+i, 1);
            st.dirty = true; close(); openList(); return;
          }
          if (t.id === "bAdd") return openForm(null);
          if (t.id === "bSave") return save(win);
          if (t.id === "bOut") return api("/api/logout", {}).then(function () { location.reload(); });
        } catch (err) { alert("Не удалось открыть форму: " + err.message); }
      });
    }).catch(function (e) { alert(e.message); });
  }

  /* ---------- форма одной дисциплины ---------- */
  function openForm(index) {
    var isNew = index === null;
    var c = isNew
      ? { slug: "", code: "", title: "", short: "", summary: "", kind: "МДК", course: 2,
          tags: [], groups: [], terms: [], topics: { lectures: 0, practicals: 0 },
          color: "", anchors: [] }
      : st.data.courses[index];
    if (!c) return alert("Не удалось открыть форму: дисциплина не найдена");
    if (!c.topics || typeof c.topics !== "object") c.topics = { lectures: 0, practicals: 0 };

    var inputs = FIELDS.map(function (f) {
      var v = c[f[0]];
      return '<label>' + f[1] + '<input data-f="' + f[0] + '" placeholder="' + esc(f[2]) +
        '" value="' + esc(v == null ? "" : v) + '"></label>';
    }).join("");
    var areas = AREAS.map(function (f) {
      var v = c[f[0]];
      var text = f[2] && v instanceof Array ? v.join(", ") : (v == null ? "" : v);
      return '<label>' + f[1] + '<textarea data-f="' + f[0] + '">' +
        esc(text) + "</textarea></label>";
    }).join("");

    var opts = Object.keys(st.sources).map(function (slug) {
      var s = st.sources[slug];
      return '<option value="' + esc(slug) + '">' + esc(slug) + (s.file ? "" : " · нет html") + "</option>";
    }).join("");

    var win = shell(isNew ? "Новая дисциплина" : "Правка: " + c.code,
      '<div class="edit-grid">' + inputs +
      '<label>Папка исходников (откуда брать файлы курса)' +
      "<select data-f=\"__src\"" + (isNew ? "" : " disabled") + ">" +
      (isNew ? opts : "<option>" + esc(c.slug) + "</option>") + "</select></label>" +
      areas +
      '<label>Лекционных тем<input data-f="lect" type="number" min="0" value="' +
      (c.topics.lectures || 0) + '"></label>' +
      '<label>Практических работ<input data-f="prac" type="number" min="0" value="' +
      (c.topics.practicals || 0) + '"></label>' +
      '<label class="chk"><input data-f="hidden" type="checkbox"' + (c.hidden ? " checked" : "") +
      "> скрыть из каталога (файлы останутся)</label>" +
      "</div>" +
      '<div class="btns" style="margin-top:14px">' +
      '<button class="btn pri" id="bOk">Применить</button>' +
      '<button class="btn ghost" data-close>Отмена</button></div>');

    $("#bOk", win).onclick = function () {
      var get = function (key) { return win.querySelector('[data-f="' + key + '"]'); };
      FIELDS.forEach(function (f) { c[f[0]] = get(f[0]).value.trim(); });
      ["tags", "groups", "terms"].forEach(function (k) {
        c[k] = get(k).value.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
      });
      c.summary = get("summary").value.trim();
      c.topics.lectures = +get("lect").value || 0;
      c.topics.practicals = +get("prac").value || 0;
      c.hidden = get("hidden").checked;
      if (!c.short) c.short = c.title;
      if (!c.code || !c.title) return alert("Заполните код и название");

      if (isNew) {
        var src = get("__src").value || latinize(c.code);
        c.slug = src;
        c.entry = "courses/" + src + "/index.html";
        st.data.courses.push(c);
      }
      st.dirty = true;
      close();
      openList();
    };
  }

  /* ---------- сохранение ---------- */
  function save(win) {
    var hint = $("#hint", win);
    hint.innerHTML = "Сохраняю и пересобираю портал…";
    api("/api/courses", st.data).then(function (res) {
      st.dirty = false;
      var warn = (res.warnings || []).length
        ? "<br>" + res.warnings.map(esc).join("<br>") : "";
      hint.innerHTML = "Готово: файл обновлён, обе сборки пересобраны." + warn;
      // страницу перезагружаем сразу: service worker держит старую копию
      // реестра, и открытая панель показала бы прежние названия
      setTimeout(function () { location.href = "./"; }, 900);
    }).catch(function (e) {
      hint.innerHTML = "<b>Не сохранено:</b> " + esc(e.message);
    });
  }

  function latinize(s) {
    var map = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i",
      й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
      ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e",
      ю: "yu", я: "ya" };
    return s.toLowerCase().replace(/[а-яё]/g, function (ch) { return map[ch] || ch; })
      .replace(/[^a-z0-9.]+/g, "-").replace(/\./g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  }

  /* ---------- старт: кнопку показываем, только если сервер умеет править ---------- */
  function init() {
    var btn = document.getElementById("editBtn");
    if (!btn) return;
    fetch("/api/session", { credentials: "same-origin" }).then(function (r) {
      if (!r.ok) return null;              // GitHub Pages / student-сборка: кнопки нет
      return r.json();
    }).then(function (s) {
      if (!s || !s.enabled) return;
      btn.hidden = false;
      btn.onclick = function () { s.auth ? openList() : askPassword(); };
    }).catch(function () {});
  }

  document.readyState === "loading"
    ? document.addEventListener("DOMContentLoaded", init)
    : init();
})();
