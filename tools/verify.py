#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Проверяет сборки: мёртвые ссылки навигации и обращения JS к несуществующим id.

Запуск:  python tools/verify.py
"""
import io
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GET_ID = re.compile(r"""getElement\w*ById\(\s*['"]([\w-]+)['"]\s*\)""")
QUERY = re.compile(r"""querySelector(?:All)?\(\s*['"]#([\w-]+)['"]""")
HREF = re.compile(r"""href=["']#([\w-]+)["']""")
# разделы, вырезанные из студенческой сборки: они могут остаться только пустыми
# заглушками для JS, но предлагать их студенту в меню нельзя
TEACHER_SECTIONS = ("teacher", "teacher-module", "gradebook", "grades", "journal",
                    "variants", "variant-generator")


def check_build(mode):
    base = os.path.join(ROOT, "dist", mode, "courses")
    if not os.path.isdir(base):
        return [("BUILD", mode, "сборка не найдена — запустите tools/build.py")]
    problems = []
    for slug in sorted(os.listdir(base)):
        path = os.path.join(base, slug, "index.html")
        html = io.open(path, encoding="utf-8").read()
        ids = set(re.findall(r"""\bid=["']([\w-]+)["']""", html))

        # 1. навигация ведёт на несуществующие разделы
        dead = sorted(set(HREF.findall(html)) - ids)
        if dead:
            problems.append(("DEAD-ANCHOR", slug, ", ".join(dead[:8])))

        # 2. скрипты обращаются к удалённым контейнерам
        missing = sorted((set(GET_ID.findall(html)) | set(QUERY.findall(html))) - ids)
        missing = [m for m in missing if not re.match(r"^(l|p|pr)\d+$", m)]
        if missing:
            problems.append(("MISSING-ID", slug, ", ".join(missing[:8])))

        # 3. панели преподавателя не должно быть в студенческой сборке
        if mode == "student":
            leak = [i for i in ("teacher", "teacher-module", "gradebook")
                    if re.search(r"""<section[^>]*\bid=["']%s["']""" % i, html)]
            if leak:
                problems.append(("TEACHER-LEAK", slug, ", ".join(leak)))

        # 4. оболочка портала вшита
        if "umk-portal-bar" not in html:
            problems.append(("NO-SHELL", slug, "нет панели возврата в каталог"))
    return problems


def check_hub(mode):
    base = os.path.join(ROOT, "dist", mode)
    problems = []
    reg_path = os.path.join(base, "data", "courses.json")
    if not os.path.isfile(reg_path):
        return [("REGISTRY", mode, "нет data/courses.json")]
    reg = json.load(io.open(reg_path, encoding="utf-8"))
    bad_terms = set()
    for c in reg["courses"]:
        for need in ("slug", "code", "title", "entry", "topics", "anchors"):
            if need not in c:
                problems.append(("REGISTRY", c.get("slug", "?"), "нет поля %s" % need))
        # семестр задаётся кодом ГГГГ-ГГГГ-Н: по нему хаб считает, что идёт сейчас
        for t in c.get("terms", []):
            if not re.match(r"^\d{4}-\d{4}-[12]$", t):
                bad_terms.add("%s: %s" % (c["slug"], t))
    if bad_terms:
        problems.append(("TERM", mode, "; ".join(sorted(bad_terms))))
        entry = os.path.join(base, c["entry"])
        if not os.path.isfile(entry):
            problems.append(("ENTRY", c["slug"], "нет файла %s" % c["entry"]))
        for m in c.get("materials", []):
            if not os.path.isfile(os.path.join(base, m["path"])):
                problems.append(("MATERIAL", c["slug"], m["path"]))
        # якоря должны существовать в самом курсе
        if os.path.isfile(entry):
            html = io.open(entry, encoding="utf-8").read()
            ids = set(re.findall(r"""\bid=["']([\w-]+)["']""", html))
            gone = [a for a in c["anchors"] if a not in ids]
            if gone:
                problems.append(("ANCHOR", c["slug"], ", ".join(gone)))
        # студенческий каталог не должен предлагать разделы преподавателя
        if mode == "student":
            offered = [a for a in c.get("anchors", []) if a in TEACHER_SECTIONS]
            if offered:
                problems.append(("HUB-LEAK", c["slug"], "в меню: " + ", ".join(offered)))

    if mode == "student":
        for page in ("index.html", "404.html", "offline.html"):
            p = os.path.join(base, page)
            if os.path.isfile(p) and "schedule.html" in io.open(p, encoding="utf-8").read():
                problems.append(("HUB-LINK", page, "ссылка на schedule.html вне студенческого объёма"))
        if os.path.exists(os.path.join(base, "schedule.html")):
            problems.append(("HUB-LEAK", mode, "в студенческой сборке есть schedule.html"))
        # правка каталога живёт только на сервере разработчика: в публичной
        # сборке не должно быть ни скрипта, ни кнопки, ни запроса к /api
        for leak in ("assets/js/edit.js",):
            if os.path.exists(os.path.join(base, leak)):
                problems.append(("EDIT-LEAK", mode, leak))
        page = os.path.join(base, "index.html")
        if os.path.isfile(page):
            html = io.open(page, encoding="utf-8").read()
            if "editBtn" in html or "assets/js/edit.js" in html:
                problems.append(("EDIT-LEAK", "index.html", "осталась кнопка или скрипт правки"))

    sw = os.path.join(base, "sw.js")
    if not os.path.isfile(sw):
        problems.append(("SW", mode, "нет sw.js"))
    else:
        body = io.open(sw, encoding="utf-8").read()
        if "__PRECACHE__" in body or "__BUILD_ID__" in body:
            problems.append(("SW", mode, "шаблон не подставлен"))
        listed = re.findall(r'"([\w][\w./-]*\.\w+)"', body)
        absent = [p for p in listed if not os.path.isfile(os.path.join(base, *p.split("/")))]
        if absent:
            problems.append(("SW-404", mode, "%d файлов из кэша отсутствуют: %s" % (len(absent), absent[:5])))
        if "index.html" not in listed:
            problems.append(("SW", mode, "в кэше нет index.html"))
    return problems


if __name__ == "__main__":
    modes = sys.argv[1:] or ["student", "full"]
    total = 0
    for mode in modes:
        probs = check_build(mode) + check_hub(mode)
        print("\n=== проверка %s ===" % mode)
        if not probs:
            print(" чисто")
        for kind, where, info in probs:
            total += 1
            print(" %-12s %-11s %s" % (kind, where, info))
    print("\nзамечаний:", total)
    sys.exit(1 if total else 0)
