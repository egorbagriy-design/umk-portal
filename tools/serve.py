#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Локальный запуск портала: python tools/serve.py [student|full] [порт].

Нужен именно сервер, а не открытие файла двойным щелчком: при file:// браузер
блокирует fetch JSON и не регистрирует service worker, поэтому офлайн-режим
и график не заработают.
"""
import functools
import http.server
import os
import socketserver
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # sw.js обязан отдаваться без кэша, иначе обновления не дойдут до студентов
        self.send_header("Cache-Control", "no-store")
        self.send_header("Service-Worker-Allowed", "/")
        super().end_headers()


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "student"
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8080
    root = os.path.join(ROOT, "dist", mode)
    if not os.path.isdir(root):
        sys.exit("нет сборки %s — сначала: python tools/build.py" % mode)
    with socketserver.TCPServer(("127.0.0.1", port),
                                functools.partial(Handler, directory=root)) as httpd:
        print("портал (%s): http://127.0.0.1:%d/   Ctrl+C — остановить" % (mode, port))
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
