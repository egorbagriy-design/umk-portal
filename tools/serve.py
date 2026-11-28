#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Локальный сервер портала и API правки каталога.

    python tools/serve.py full 8080     каталог + кнопка «Правка»
    python tools/serve.py student 8080  ровно то, что видят студенты

Правка каталога работает только здесь: статический хостинг писать в файлы не
умеет, поэтому на GitHub Pages кнопка не появляется вовсе (браузер получает
404 на /api/session и молчит). Пароль сверяется на сервере, в браузер уходит
только сессионная cookie — хэш в JS больше не нужен.
"""
import functools
import http.server
import io
import json
import os
import secrets
import socketserver
import subprocess
import sys
import threading
import time
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REGISTRY = os.path.join(ROOT, "data", "courses.json")
PASSWORD_FILE = os.path.join(ROOT, "admin.password")
BUILD = os.path.join(ROOT, "tools", "build.py")
SESSION_TTL = 12 * 3600

sys.path.insert(0, os.path.join(ROOT, "tools"))
import build as builder  # noqa: E402  (нужен список исходников курсов)

SESSIONS = {}
LOCK = threading.Lock()


# --- каталог ------------------------------------------------------------------------------

def read_password():
    try:
        return io.open(PASSWORD_FILE, encoding="utf-8").read().strip()
    except OSError:
        return ""


def password_ok(given):
    real = read_password()
    return bool(real) and secrets.compare_digest(real, given or "")


def load_registry():
    return json.load(io.open(REGISTRY, encoding="utf-8"))


def validate(data):
    """Не даём записать в реестр то, что потом уронит сборку или каталог."""
    if not isinstance(data, dict):
        return "реестр должен быть объектом"
    courses = data.get("courses")
    if not isinstance(courses, list) or not courses:
        return "нужен непустой массив courses"
    seen = set()
    for i, c in enumerate(courses):
        if not isinstance(c, dict):
            return "курс №%d — не объект" % (i + 1)
        for key in ("slug", "code", "title", "entry"):
            if not isinstance(c.get(key), str) or not c[key].strip():
                return "у курса №%d нет поля %s" % (i + 1, key)
        if c["slug"] in seen:
            return "повторяется slug " + c["slug"]
        seen.add(c["slug"])
        if ".." in c["entry"] or c["entry"].startswith(("/", "\\")):
            return "недопустимый путь entry у " + c["slug"]
        if not isinstance(c.get("topics"), dict):
            return "у %s нет topics" % c["slug"]
    return None


def course_dir(slug):
    folder = builder.SOURCES.get(slug, (slug, ""))[0]
    return builder.source_dir(slug, folder)


def sources():
    """Готовые папки исходников: из них выбирают файл при добавлении дисциплины."""
    out = {}
    for slug, (folder, fname) in sorted(builder.SOURCES.items()):
        path = course_dir(slug)
        out[slug] = {"dir": os.path.relpath(path, ROOT).replace("\\", "/"),
                     "file": fname if os.path.isfile(os.path.join(path, fname)) else ""}
    base = os.path.join(ROOT, "src")
    if os.path.isdir(base):
        for name in sorted(os.listdir(base)):
            if name not in out and os.path.isdir(os.path.join(base, name)):
                files = [f for f in sorted(os.listdir(os.path.join(base, name)))
                         if f.lower().endswith(".html")]
                out[name] = {"dir": "src/" + name, "file": files[0] if files else ""}
    return out


def save_registry(data):
    data.setdefault("meta", {})["updated"] = time.strftime("%Y-%m-%d")
    tmp = REGISTRY + ".tmp"
    with io.open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    os.replace(tmp, REGISTRY)


def rebuild():
    proc = subprocess.run([sys.executable, BUILD], cwd=ROOT, capture_output=True,
                          text=True, encoding="utf-8", errors="replace")
    log = (proc.stdout or "") + (proc.stderr or "")
    return proc.returncode == 0, log.strip()[-2000:]


# --- HTTP ---------------------------------------------------------------------------------

class Handler(http.server.SimpleHTTPRequestHandler):
    mode = "full"

    def end_headers(self):
        # sw.js обязан отдаваться без кэша, иначе обновления не дойдут до студентов
        self.send_header("Cache-Control", "no-store")
        self.send_header("Service-Worker-Allowed", "/")
        super().end_headers()

    # --- вспомогательное ---
    def json_out(self, code, obj, cookie=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def sid(self):
        raw = self.headers.get("Cookie") or ""
        for part in raw.split(";"):
            name, _, value = part.strip().partition("=")
            if name == "umk_sid":
                return value
        return ""

    def authed(self):
        sid = self.sid()
        if not sid:
            return False
        with LOCK:
            until = SESSIONS.get(sid, 0)
            if until < time.time():
                SESSIONS.pop(sid, None)
                return False
        return True

    def body_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > 4 * 1024 * 1024:
            return None
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return None

    # --- маршруты ---
    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if not path.startswith("/api/"):
            return super().do_GET()
        if self.mode != "full":
            return self.json_out(404, {"error": "api выключен в студенческой сборке"})
        if path == "/api/session":
            return self.json_out(200, {"enabled": bool(read_password()),
                                       "auth": self.authed()})
        if not self.authed():
            return self.json_out(401, {"error": "нужен пароль"})
        if path == "/api/courses":
            return self.json_out(200, load_registry())
        if path == "/api/sources":
            return self.json_out(200, {"sources": sources()})
        return self.json_out(404, {"error": "нет такого метода"})

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if not path.startswith("/api/"):
            return self.json_out(404, {"error": "нет такого метода"})
        if self.mode != "full":
            return self.json_out(404, {"error": "api выключен в студенческой сборке"})
        payload = self.body_json()
        if payload is None:
            return self.json_out(400, {"error": "тело запроса не JSON"})

        if path == "/api/login":
            if not read_password():
                return self.json_out(503, {"error": "нет файла admin.password"})
            if not password_ok(str(payload.get("password") or "")):
                time.sleep(0.4)          # против перебора в лоб
                return self.json_out(401, {"error": "Неверный пароль"})
            sid = secrets.token_urlsafe(24)
            with LOCK:
                now = time.time()
                for k, until in list(SESSIONS.items()):
                    if until < now:
                        SESSIONS.pop(k, None)
                SESSIONS[sid] = now + SESSION_TTL
            return self.json_out(200, {"ok": True},
                                 "umk_sid=%s; Path=/; HttpOnly; SameSite=Strict; Max-Age=%d"
                                 % (sid, SESSION_TTL))

        if path == "/api/logout":
            sid = self.sid()
            with LOCK:
                SESSIONS.pop(sid, None)
            return self.json_out(200, {"ok": True},
                                 "umk_sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0")

        if not self.authed():
            return self.json_out(401, {"error": "нужен пароль"})

        if path == "/api/courses":
            error = validate(payload)
            if error:
                return self.json_out(400, {"error": error})
            with LOCK:
                save_registry(payload)
                ok, log = rebuild()
            warnings = []
            for c in payload["courses"]:
                if not os.path.isdir(course_dir(c["slug"])):
                    warnings.append("%s: нет папки исходников, карточка откроется пустой"
                                    % c["slug"])
            if not ok:
                return self.json_out(500, {"error": "файл сохранён, но сборка упала",
                                           "log": log, "warnings": warnings})
            return self.json_out(200, {"ok": True, "warnings": warnings, "log": log})

        return self.json_out(404, {"error": "нет такого метода"})


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "student"
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8080
    root = os.path.join(ROOT, "dist", mode)
    if not os.path.isdir(root):
        sys.exit("нет сборки %s — сначала: python tools/build.py" % mode)

    Handler.mode = mode
    # allow_reuse_address на Windows разрешает ВТОРОМУ серверу сесть на занятый
    # порт: запросы начинают уходить то в один, то в другой процесс, и правки
    # «теряются». Пусть лучше падает с понятным сообщением.
    socketserver.ThreadingTCPServer.allow_reuse_address = False
    socketserver.ThreadingTCPServer.daemon_threads = True
    try:
        httpd = socketserver.ThreadingTCPServer(
            ("127.0.0.1", port), functools.partial(Handler, directory=root))
    except OSError:
        sys.exit("порт %d уже занят — закройте прошлый сервер "
                 "(или укажите другой порт: python tools/serve.py %s %d)"
                 % (port, mode, port + 1))
    with httpd:
        hint = " · кнопка «Правка» в шапке" if mode == "full" else ""
        print("портал (%s): http://127.0.0.1:%d/%s   Ctrl+C — остановить"
              % (mode, port, hint))
        if mode == "full" and not read_password():
            print(" ВНИМАНИЕ: нет admin.password — правка каталога отключена")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
