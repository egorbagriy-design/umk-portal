#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Сборка портала УМК: копирование курсов, сборка student/full, нормализация КТП, service worker.

Запуск из корня репозитория:  python tools/build.py
"""
import csv
import hashlib
import io
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "src")          # исходники внутри репозитория
FALLBACK = os.path.dirname(ROOT)         # рабочее «рабочий стол»-расположение УМК


def source_dir(slug, folder):
    """Где лежат исходники курса: сначала src/<slug>, потом папка рядом с порталом.

    Копия в src/ нужна, чтобы сборка повторялась в GitHub Actions, где нет
    нашей папки «УМК по ДИСЦИПЛИНАМ» на рабочем столе.
    """
    local = os.path.join(SRC, slug)
    if os.path.isdir(local):
        return local
    return os.path.join(FALLBACK, folder)

# slug -> исходный файл УМК и папка с материалами
SOURCES = {
    "opd-04":    ("ОПД 04", "UMK_OPD_04_Python_Student_Course.html"),
    "opd-02":    ("ОПД 02", "UMK_OPD_02_Arhitektura_apparatnyh_sredstv.html"),
    "opd-11":    ("ОПД. 11", "UMK_OPD_11_Kompyuternye_seti.html"),
    "mdk-05-01": ("МДК 05.01", "UMK_MDK_05_01_Proektirovanie_i_dizain_IS_v6.html"),
    "mdk-06-01": ("МДК 06.01", "UMK_MDK_06_01_Expanded_Lectures.html"),
    "mdk-06-02": ("МДК 06.02", "UMK_MDK_06_02_Inzhenerno_tehnicheskaya_podderzhka.html"),
    "mdk-08-01": ("МДК 08.01", "UMK_MDK_08_01_Proektirovanie_i_razrabotka_interfeisov_polzovatelya.html"),
    "mdk-09-01": ("МДК 09.01", "UMK_MDK_09_01_Proektirovanie_i_razrabotka_veb_prilozhenii_v1.html"),
}

# Панели, которые не должны попасть в студенческую сборку:
# ведомости, распределение вариантов и модуль преподавателя.
TEACHER_SECTIONS = ("teacher", "teacher-module", "gradebook", "grades", "journal",
                    "variants", "variant-generator")


def discover_sources():
    """Подхватывает курсы, положенные в src/<slug>/, но не вписанные в SOURCES.

    Без этого дисциплина, добавленная через панель правки, попала бы в реестр,
    но не в сборку: файл бы просто не скопировался.
    """
    base = os.path.join(ROOT, "src")
    if not os.path.isdir(base):
        return
    for slug in sorted(os.listdir(base)):
        path = os.path.join(base, slug)
        if slug in SOURCES or not os.path.isdir(path):
            continue
        pages = [f for f in sorted(os.listdir(path)) if f.lower().endswith(".html")]
        if pages:
            SOURCES[slug] = (slug, pages[0])


discover_sources()

BUILD_ID = ""
DATE = __import__("datetime").date.today().isoformat()


def read_text(path):
    """Читает текст, подбирая кодировку: BOM → UTF-8 → CP1251 → CP866 → latin-1."""
    raw = open(path, "rb").read()
    for enc in ("utf-8-sig", "utf-8", "cp1251", "cp866", "latin-1"):
        try:
            return raw.decode(enc), enc
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1", "replace"), "latin-1"


def cut_section(html, sec_id):
    """Вырезает <section id=sec_id> ... </section> вместе с содержимым (с учётом вложенности)."""
    for m in re.finditer(r"<section\b[^>]*\bid=[\"']%s[\"'][^>]*>" % re.escape(sec_id), html):
        start = m.start()
        depth, pos = 1, m.end()
        while depth:
            nxt = re.search(r"<(/?)section\b", html[pos:])
            if not nxt:
                break
            depth += -1 if nxt.group(1) else 1
            pos += nxt.end()
        return html[:start] + html[pos:], True
    return html, False


def all_ids(html):
    return set(re.findall(r"""\bid=["']([\w-]+)["']""", html))


def js_targets(html):
    """id, к которым обращается скрипт документа — их отсутствие роняет обработчик."""
    return set(re.findall(r"""getElement\w*ById\(\s*['"]([\w-]+)['"]\s*\)""", html)) | \
        set(re.findall(r"""querySelector(?:All)?\(\s*['"]#([\w-]+)['"]""", html))


def sanitize(html, mode):
    """Студенческая сборка: убираем панели преподавателя и следы от них.

    Удаление панели само по себе ломает курс: его скрипты продолжают обращаться
    к вложенным полям ведомости, а навигация — к исчезнувшим якорям. Поэтому
    после вырезания возвращаем заглушки для id из JS и чистим мёртвые ссылки.
    """
    removed, notes = [], []
    before = all_ids(html)
    if mode == "student":
        for sec in TEACHER_SECTIONS:
            html, hit = cut_section(html, sec)
            if hit:
                removed.append(sec)

    gone = sorted(before - all_ids(html))
    # мёртвые ссылки навигации: и на вырезанные разделы, и на отсутствующие в исходнике
    live = all_ids(html)
    missing = sorted({a for a in re.findall(r"""href=["']#([\w-]+)["']""", html)} - live)
    if missing:
        html = re.sub(r"""<a[^>]*href=["']#([\w-]+)["'][^>]*>.*?</a>""",
                      lambda m: "" if m.group(1) in missing else m.group(0), html, flags=re.S)
        notes.append("links:" + ",".join(missing[:6]))

    stubs = [i for i in sorted(js_targets(html) - live) if not re.match(r"^(l|p|pr)\d+$", i)]
    if stubs:
        html = re.sub(r"(<script)",
                      "".join('<div id="%s" hidden></div>' % i for i in stubs) + r"\1",
                      html, count=1, flags=re.I)
        notes.append("stub:%d" % len(stubs))
    return html, removed + notes


def strip_nav(html, ids):
    """Убирает пункты меню, ведущие на удалённые разделы."""
    return re.sub(r"<a[^>]*href=[\"']#(?:%s)[\"'][^>]*>.*?</a>" % "|".join(map(re.escape, ids)),
                  "", html, flags=re.S)


def inject_shell(html, slug, mode):
    """Помечает документ билдом и добавляет кнопку «назад в каталог»."""
    tag = ('<meta name="umk-build" content="%s" data-slug="%s">' % (mode, slug))
    html = html.replace("</head>", tag + "\n</head>", 1) if "</head>" in html else tag + html

    if "umk-portal-bar" not in html:
        bar = (
            '<div id="umk-portal-bar" style="position:sticky;top:0;z-index:9999;display:flex;'
            'gap:10px;align-items:center;padding:8px 14px;background:#101725;color:#e8eefc;'
            'font:600 13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;border-bottom:2px solid #2f6f4f">'
            '<a href="../../index.html" style="color:#8fd6b0;text-decoration:none">&larr; Каталог УМК</a>'
            '<span style="margin-left:auto;opacity:.6">%s</span></div>'
        ) % ("полная версия" if mode == "full" else "студенческая версия")
        html = re.sub(r"(<body[^>]*>)", r"\1" + bar, html, count=1, flags=re.I)
    return html


def copy_courses(mode, out_dir):
    """Копирует УМК в courses/<slug>/index.html, попутно прибирая teacher-блоки для student."""
    report = []
    course_files = {}
    for slug, (folder, fname) in sorted(SOURCES.items()):
        folder = source_dir(slug, folder)
        src = os.path.join(folder, fname)
        if not os.path.isfile(src):
            report.append(("MISS", slug, src))
            continue
        html, enc = read_text(src)
        html, removed = sanitize(html, mode)
        html = inject_shell(html, slug, mode)

        dst_dir = os.path.join(out_dir, "courses", slug)
        os.makedirs(dst_dir, exist_ok=True)
        dst = os.path.join(dst_dir, "index.html")
        io.open(dst, "w", encoding="utf-8", newline="\n").write(html)
        report.append(("OK", slug, "%s · %s · %s" % (enc, mode, ", ".join(removed) or "—")))

        # материалы: КТП и РП рядом с курсом (скачивание из карточки)
        # folder уже приведён source_dir() к абсолютному виду
        src_dir = folder
        mat_dir = os.path.join(out_dir, "materials", slug)
        os.makedirs(mat_dir, exist_ok=True)
        for name in sorted(os.listdir(src_dir)):
            if name == fname or name.lower().endswith((".html", ".tmp", ".bak")):
                continue
            if not name.lower().endswith((".csv", ".xlsx", ".pdf", ".docx", ".doc")):
                continue
            shutil.copy2(os.path.join(src_dir, name), os.path.join(mat_dir, latinize(name)))

        files = []
        if os.path.isdir(mat_dir):
            for n in sorted(os.listdir(mat_dir)):
                files.append({
                    "name": prettify_material(n),
                    "path": "materials/%s/%s" % (slug, n),
                    "kind": os.path.splitext(n)[1].lstrip(".").upper(),
                    "size": os.path.getsize(os.path.join(mat_dir, n)),
                })
        report.append(("MAT", slug, files))
        course_files[slug] = files
    return report


def prettify_material(name):
    """Человеческое имя файла для карточки: ктп-мдк-06-01-v-5 -> КТП МДК 06.01 V."""
    stem = os.path.splitext(name)[0].replace("-", " ")
    words = []
    for w in stem.split():
        if w.isdigit() and len(w) <= 4:
            words.append(w)
        elif re.fullmatch(r"[a-z]+", w) and w.upper() in ("КТП", "РП", "ДЭ"):
            words.append(w.upper())
        else:
            words.append(w)
    return " ".join(words)


def attach_materials(out_dir, course_files, mode="student"):
    """Дописывает список материалов и размер в реестр курсов внутри сборки."""
    reg = os.path.join(out_dir, "data", "courses.json")
    data = json.load(io.open(reg, encoding="utf-8"))
    for c in data["courses"]:
        files = course_files.get(c["slug"], [])
        c["materials"] = files
        entry = os.path.join(out_dir, c["entry"])
        if not os.path.isfile(entry):
            # курс добавлен в реестр, но папки src/<slug>/ ещё нет — каталог
            # не должен падать из-за этого, карточка просто останется пустой
            c["bytes"] = sum(f["size"] for f in files)
            c["anchors"] = []
            continue
        c["bytes"] = sum(f["size"] for f in files) + os.path.getsize(entry)
        # в студенческой сборке части разделов нет — меню хаба показываем только живое
        html = io.open(entry, encoding="utf-8").read()
        live = all_ids(html)
        # новый курс приходит без якорей: берём разделы прямо из документа,
        # чтобы в карточке сразу работал список «перейти к разделу»
        anchors = c["anchors"] or guess_anchors(html, live)
        anchors = [a for a in anchors if a in live]
        if mode == "student":
            # вырезанные панели остаются в файле лишь заглушками для JS — в меню их быть не должно
            anchors = [a for a in anchors if a not in TEACHER_SECTIONS]
        c["anchors"] = anchors
    io.open(reg, "w", encoding="utf-8", newline="\n").write(
        json.dumps(data, ensure_ascii=False, indent=2))
    # тот же реестр скриптом: при открытии через file:// fetch запрещён политикой
    js = ("/* автогенерат из courses.json — нужен для запуска без сервера */\n"
          "window.__UMK_COURSES__ = " + json.dumps(data, ensure_ascii=False) + ";\n")
    io.open(os.path.join(out_dir, "data", "courses.js"), "w", encoding="utf-8", newline="\n").write(js)
    return data


def guess_anchors(html, live):
    """Разделы документа для меню «перейти к разделу» — по заголовкам секций.

    Нужен только для курсов, добавленных через панель правки: у них в реестре
    ещё нет списка anchors, а руками его писать никто не станет.
    """
    found = re.findall(r"""<section\b[^>]*\bid=["']([\w-]+)["'][^>]*>\s*(?:<h[12][^>]*>([^<]{2,60})</h[12]>)??""",
                       html)
    out = []
    for sec_id, title in found:
        if sec_id not in live or sec_id in out:
            continue
        out.append(sec_id)
    return out[:14]


LAT = {"а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e", "ж": "zh", "з": "z",
       "и": "i", "й": "y", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r",
       "с": "s", "т": "t", "у": "u", "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh",
       "щ": "shch", "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya"}


def latinize(name):
    """Латинские имена файлов: URL должны читаться и не ломаться на прокси."""
    stem, ext = os.path.splitext(name)
    out = []
    for ch in stem.lower():
        if ch in LAT:
            out.append(LAT[ch])
        elif ch.isalnum():
            out.append(ch)
        else:
            out.append("-")
    slug = re.sub(r"-{2,}", "-", "".join(out)).strip("-")[:70]
    return "%s%s" % (slug or "file", ext.lower())


# --- КТП ----------------------------------------------------------------------------------

KTP_COLS = ["Раздел", "Тема", "Описание темы", "Требования к студентам", "Занятие",
            "Вид занятия", "Длительность", "Материалы", "Дом.задание"]


def compile_deadlines(out_dir):
    """data/deadlines*.csv -> data/deadlines.json для страницы расписания.

    Без этого графика на GitHub Pages нет вообще: импорт файла в браузере
    виден только тому, кто его загрузил, а json из репозитория виден всем.
    """
    src_dir = os.path.join(ROOT, "data")
    merged, used = [], []
    for name in sorted(os.listdir(src_dir)):
        # *-template* — образец для преподавателя, студентам он показывать незачем
        if not name.endswith(".csv") or "template" in name.lower():
            continue
        text, enc = read_text(os.path.join(src_dir, name))
        first = next((l for l in text.splitlines() if l.strip()), "")
        rows = list(csv.reader(io.StringIO(text), delimiter=sniff_delim(first)))
        if not rows:
            continue
        head = [re.sub(r"\s+", " ", c.strip().lower()) for c in rows[0]]
        col = {}
        for want, keys in {
            "disc": ("дисциплина", "умк", "предмет"), "group": ("группа",),
            "code": ("код", "номер"), "name": ("название работы", "название", "работа", "тема"),
            "type": ("тип", "вид"), "date": ("дедлайн", "дата", "срок"),
            "variants": ("вариантов", "варианты"), "points": ("баллы", "балл"),
            "auto": ("автопроверка", "проверка"), "fmt": ("формат сдачи", "формат"),
        }.items():
            for k in keys:
                if k in head:
                    col[want] = head.index(k)
                    break
        if "name" not in col or "date" not in col:
            print("  ! %s: нет столбцов «Название работы»/«Дедлайн» — пропущен" % name)
            continue
        n = 0
        for r in rows[1:]:
            get = lambda k: (r[col[k]].strip() if k in col and col[k] < len(r) else "")
            d = iso_date(get("date"))
            if not get("name") or not d:
                continue
            merged.append({"disc": get("disc"), "group": get("group"), "code": get("code"),
                           "name": get("name"), "type": get("type") or "практическая",
                           "date": d, "variants": get("variants"), "points": get("points"),
                           "auto": get("auto"), "fmt": get("fmt")})
            n += 1
        used.append("%s: %d" % (name, n))
    dst = os.path.join(out_dir, "data", "deadlines.json")
    io.open(dst, "w", encoding="utf-8", newline="\n").write(
        json.dumps({"updated": DATE, "items": merged}, ensure_ascii=False, indent=1))
    return used


def iso_date(s):
    m = re.match(r"\s*(\d{4})-(\d{1,2})-(\d{1,2})", s or "")
    if m:
        return "%s-%02d-%02d" % (m.group(1), int(m.group(2)), int(m.group(3)))
    m = re.match(r"\s*(\d{1,2})[.\/](\d{1,2})[.\/](\d{2,4})", s or "")
    if m:
        y = int(m.group(3))
        y += 2000 if y < 100 else 0
        return "%04d-%02d-%02d" % (y, int(m.group(2)), int(m.group(1)))
    return None


def sniff_delim(line):
    """Разделитель ищем по строке шапки: по всему файлу запятых в тексте больше, чем «;»."""
    best, best_n = ";", -1
    for d in (";", "\t", ","):
        n = line.count(d)
        if n > best_n:
            best, best_n = d, n
    return best


def find_header(rows):
    """Шапка КТП не всегда первая: в xlsx сверху титульник и «общая длительность».

    Ищем строку, где собраны разные смысловые колонки плана, — иначе
    «Общая длительность обучения: 58 часов» ошибочно считается шапкой.
    """
    concepts = {
        "topic": r"тем|наименован|раздел",
        "kind": r"вид\s+занят",
        "hours": r"длительн|часов",
        "date": r"^дата$|Дата\s*\(зан",
        "num": r"^№$|^номер",
    }
    best, score = 0, 0
    for i, row in enumerate(rows[:14]):
        cells = [(c or "").strip().lower() for c in row if (c or "").strip()]
        if len(cells) < 3:
            continue
        hit = sum(1 for pat in concepts.values() if any(re.search(pat, c) for c in cells))
        if hit > score:
            best, score = i, hit
    return (best, True) if score >= 3 else (0, False)


# Порядок колонок в типовом экспорте КТП нашего колледжа — применяется, когда
# в файле шапка не подписана (такие выгрузки тоже встречаются).
POS_HEADER = ["Раздел", "Тема", "Описание темы", "Требования к студентам", "Занятие",
              "Вид занятия", "Длительность", "Материалы", "Дом.задание"]


def header_for(rows):
    """Возвращает (индекс строки данных, имена колонок, есть ли подписанная шапка)."""
    idx, named = find_header(rows)
    if named:
        return idx + 1, [canon(c) for c in rows[idx]], True
    width = max(len(r) for r in rows[:20]) if rows else 0
    tpl = POS_HEADER[:width] if width <= len(POS_HEADER) else POS_HEADER + ["C%d" % i for i in range(len(POS_HEADER) + 1, width + 1)]
    return 0, tpl, False


# Варианты названий колонок в наших КТП: сводим к единому виду.
COL_SYNONYMS = (
    (r"^№$|^номер(а|ы)?$", "Номер"),
    (r"наименован", "Тема"),               # «Наименования разделов, тем и тем занятий»
    (r"^тем", "Тема"),
    (r"раздел", "Раздел"),
    (r"описан", "Описание темы"),
    (r"требован", "Требования к студентам"),
    (r"^занятие", "Занятие"),
    (r"вид\s*занят", "Вид занятия"),
    (r"длительн|^\d*\s*час", "Длительность"),
    (r"материал|оснащен|оборуд", "Материалы"),
    (r"дом.?\s*задан", "Дом.задание"),
    (r"^дата", "Дата"),
)


def canon(col):
    c = re.sub(r"\s+", " ", (col or "").strip()).rstrip(".")
    low = c.lower()
    for pat, name in COL_SYNONYMS:
        if re.search(pat, low):
            return name
    return c


def sniff_ktp(path):
    text, enc = read_text(path)
    first = next((l for l in text.splitlines() if l.strip()), "")
    rows = list(csv.reader(io.StringIO(text), delimiter=sniff_delim(first)))
    start, header, named = header_for(rows)
    body = []
    for row in rows[start:]:
        cells = [c.strip() for c in row]
        if not any(cells):
            continue
        item = {}
        for j, col in enumerate(header):
            if col and j < len(cells):
                item[col] = cells[j]
        if not keep_ktp_row(item):
            continue
        body.append(item)
    return enc, header, body


def keep_ktp_row(item):
    """Строка плана годится, если в ней есть предметный текст занятия.

    В выгрузках «Тема» заполнена только у первой строки раздела, а название
    конкретного занятия лежит в «Занятие» — такие строки терять нельзя.
    """
    text = " ".join(item.get(k, "") for k in ("Раздел", "Тема", "Занятие", "Описание темы"))
    if len(text.strip()) < 3:
        return False
    # строки-заголовки и суммы без содержания не нужны
    return bool(re.search(r"[а-яa-z]{4}", text, re.I))


def normalize_ktp(out_dir):
    """Все КТП源 в один JSON: студентская страница расписания читает только его."""
    out = {}
    for slug, (folder, _) in sorted(SOURCES.items()):
        src_dir = source_dir(slug, folder)
        if not os.path.isdir(src_dir):
            continue
        for name in sorted(os.listdir(src_dir)):
            low = name.lower()
            if not low.endswith((".csv", ".xlsx")):
                continue
            path = os.path.join(src_dir, name)
            stem = latinize(name)
            if low.endswith(".xlsx"):
                try:
                    entry = read_xlsx(path)
                except Exception as exc:            # openpyxl не установлен — не роняем сборку
                    entry = {"encoding": "xlsx", "columns": [], "rows": [], "error": str(exc)}
            else:
                enc, header, body = sniff_ktp(path)
                entry = {"encoding": enc, "columns": header, "rows": body}
            entry["source"] = "materials/%s/%s" % (slug, stem)
            entry["title"] = os.path.splitext(name)[0]
            out.setdefault(slug, {})[stem] = entry
    dst = os.path.join(out_dir, "data", "ktp", "index.json")
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    io.open(dst, "w", encoding="utf-8", newline="\n").write(
        json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    return {s: sum(1 for f in v.values() if f.get("rows")) for s, v in out.items()}


def read_xlsx(path):
    """Минимальный читатель xlsx без зависимостей: sheet1 + общие строки."""
    import zipfile
    from xml.etree import ElementTree as ET
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall(ns + "si"):
            shared.append("".join(t.text or "" for t in si.iter(ns + "t")))
    sheet = next(n for n in z.namelist() if n.startswith("xl/worksheets/sheet"))
    rows = []
    for r in ET.fromstring(z.read(sheet)).iter(ns + "row"):
        line = {}
        for c in r.findall(ns + "c"):
            ref = c.get("r", "")
            col = re.match(r"[A-Z]+", ref).group(0) if ref else "?"
            v = c.find(ns + "v")
            val = ""
            if v is not None:
                val = shared[int(v.text)] if c.get("t") == "s" else (v.text or "")
            elif c.find(ns + "is") is not None:
                val = "".join(t.text or "" for t in c.iter(ns + "t"))
            line[col] = val.strip()
        if any(line.values()):
            rows.append(line)
    if not rows:
        return {"encoding": "xlsx", "columns": [], "rows": []}
    letters = sorted({k for row in rows for k in row}, key=lambda s: (len(s), s))
    start, header, _named = header_for([[r.get(l, "") for l in letters] for r in rows])
    body = []
    for row in rows[start:]:
        item = {header[i]: row.get(letters[i], "") for i in range(len(letters))}
        item = {k: v for k, v in item.items() if k}
        if keep_ktp_row(item):
            body.append(item)
    return {"encoding": "xlsx", "columns": header, "rows": body}


def strip_edit_panel(out_dir):
    """Убирает из студенческого каталога кнопку правки и её скрипт.

    Сама кнопка скрыта до ответа /api/session, но в публичной сборке не должно
    быть даже запроса: скрипта там нет, значит и тег <script> лишний.
    """
    page = os.path.join(out_dir, "index.html")
    if not os.path.isfile(page):
        return
    html = io.open(page, encoding="utf-8").read()
    html = re.sub(r'<script src="assets/js/edit\.js"></script>\s*', "", html)
    html = re.sub(r'\s*<button id="editBtn"[^>]*>[^<]*</button>', "", html)
    io.open(page, "w", encoding="utf-8", newline="\n").write(html)


# --- service worker -----------------------------------------------------------------------

def build_sw(out_dir):
    """Точный precache: офлайн работает даже без сети сразу после первого визита.

    Тяжёлые PDF/XLSX (портал весит ~10 МБ в основном за счёт них) в обязательный
    кэш не кладём — иначе install падает на медленном Wi-Fi. Они докупаются
    фоном сообщением precache-deferred и по требованию.

    Имя кэша = контрольная сумма его содержимого. Пока файлы не поменялись, ID
    тот же и перезагрузки у студентов не происходит; поправил один УМК — кэш
    переименовался, браузер скачал заново только изменившееся.
    """
    skip = (os.path.join("dist",), os.path.join("tools",), os.path.join(".git",))
    heavy_ext = (".pdf", ".xlsx", ".docx", ".doc", ".zip")
    light, heavy, digest = [], [], hashlib.sha1()
    for base, dirs, names in os.walk(out_dir):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for n in names:
            p = os.path.join(base, n)
            rel = os.path.relpath(p, out_dir).replace("\\", "/")
            if any(rel.startswith(s.replace(os.sep, "/")) for s in skip):
                continue
            if n in ("sw.js", "build.py") or rel.startswith("templates/"):
                continue
            (heavy if n.lower().endswith(heavy_ext) else light).append(rel)
    for rel in sorted(set(light)):
        digest.update(rel.encode("utf-8"))
        digest.update(open(os.path.join(out_dir, *rel.split("/")), "rb").read())
    build_id = digest.hexdigest()[:10]
    tpl = io.open(os.path.join(ROOT, "templates", "sw.js"), encoding="utf-8").read()
    io.open(os.path.join(out_dir, "sw.js"), "w", encoding="utf-8", newline="\n").write(
        tpl.replace("__BUILD_ID__", build_id)
           .replace("__PRECACHE__", json.dumps(sorted(set(light)), ensure_ascii=False))
           .replace("__DEFERRED__", json.dumps(sorted(set(heavy)), ensure_ascii=False)))
    return len(light), len(heavy), build_id


def main():
    modes = sys.argv[1:] or ["student", "full"]
    for mode in modes:
        out_dir = os.path.join(ROOT, "dist", mode)
        if os.path.isdir(out_dir):
            shutil.rmtree(out_dir)
        os.makedirs(out_dir)
        # статика хаба: в студенческую сборку попадает только каталог. Страница
        # расписания/дедлайнов остаётся в преподавательской (dist/full не
        # публикуется): студенту там смотреть нечего. Правка каталога живёт в
        # edit.js и требует сервера (tools/serve.py), поэтому в публичной сборке
        # этого скрипта тоже быть не должно — см. strip_edit_panel().
        full = mode == "full"
        static = ("index.html", "404.html", "offline.html", "manifest.webmanifest",
                  "assets", "data", "favicon.svg", "icons")
        if full:
            static = static + ("schedule.html",)
        for item in static:
            s = os.path.join(ROOT, item)
            if not os.path.exists(s):
                continue
            if not os.path.isdir(s):
                shutil.copy2(s, os.path.join(out_dir, item))
                continue
            ignore = () if full else ("ktp", "deadlines*.csv", "schedule.js", "schedule.css", "edit.js")
            shutil.copytree(s, os.path.join(out_dir, item), ignore=shutil.ignore_patterns(*ignore))

        report = copy_courses(mode, out_dir)
        attach_materials(out_dir, report_files(report), mode)
        stats = normalize_ktp(out_dir) if full else {}
        if full:
            compile_deadlines(out_dir)
        stamp(out_dir, mode)
        if not full:
            strip_edit_panel(out_dir)

        light, heavy, build_id = build_sw(out_dir)
        io.open(os.path.join(out_dir, ".nojekyll"), "w").write("")

        print("\n=== build %s -> dist/%s ===" % (mode, mode))
        for status, slug, info in report:
            if status != "MAT":
                print(" %-5s %-10s %s" % (status, slug, info))
        print(" ktp rows:", stats)
        print(" precache: %d файлов, отложено: %d · id %s" % (light, heavy, build_id))


def report_files(report):
    """Сворачивает отчёт copy_courses в карту slug -> список материалов."""
    return {slug: info for status, slug, info in report if status == "MAT"}


def stamp(out_dir, mode):
    """Помечает сборку в реестре, чтобы хаб показывал версию и режим."""
    reg = os.path.join(out_dir, "data", "courses.json")
    data = json.load(io.open(reg, encoding="utf-8"))
    data["meta"]["build"] = mode
    data["meta"]["totalBytes"] = sum(c.get("bytes", 0) for c in data["courses"])
    io.open(reg, "w", encoding="utf-8", newline="\n").write(
        json.dumps(data, ensure_ascii=False, indent=2))
    js = ("/* автогенерат из courses.json — нужен для запуска без сервера */\n"
          "window.__UMK_COURSES__ = " + json.dumps(data, ensure_ascii=False) + ";\n")
    io.open(os.path.join(out_dir, "data", "courses.js"), "w", encoding="utf-8", newline="\n").write(js)


if __name__ == "__main__":
    main()
