#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Генерирует PNG-иконки PWA без сторонних зависимостей (zlib + struct).

Форма повторяет favicon.svg: тёмный скруглённый фон, градиентная «книга».
Запуск:  python tools/icons.py
"""
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "icons")

BG = (16, 26, 40)
C1 = (95, 208, 160)
C2 = (109, 177, 240)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def rounded(x, y, size, r, inset=0):
    """Принадлежность точки скруглённому квадрату со сдвигом inset."""
    lo, hi = inset, size - inset
    if not (lo <= x < hi and lo <= y < hi):
        return False
    r = min(r, (hi - lo) / 2)
    cx = lo + r if x < lo + r else (hi - r if x > hi - r else None)
    cy = lo + r if y < lo + r else (hi - r if y > hi - r else None)
    if cx is None or cy is None:
        return True
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def book(x, y, size):
    """Силуэт раскрытой книги в координатах пикселя."""
    s = size / 512.0
    L, R = int(112 * s), int(400 * s)
    T, B = int(120 * s), int(400 * s)
    if not (L <= x < R and T <= y < B):
        return 0
    spine = int(256 * s)
    half = (R - L) // 2
    # верхняя перекладина
    if T <= y < T + int(34 * s):
        d = abs(x - spine)
        return 1 if d > int(20 * s) or y > T + int(34 * s) else 0
    # страницы: две трапеции, расходящиеся к низу
    row = (y - T) / max(1.0, B - T)
    for side in (-1, 1):
        inner = spine + int(6 * s) * side
        outer = spine + (half - int(48 * s) + int(48 * s) * row) * side
        a, b = (inner, outer) if side > 0 else (outer, inner)
        if min(a, b) <= x < max(a, b) and y >= T + int(34 * s) + int(20 * s) * (1 - row):
            return 1
    return 0


def render(size, maskable=False):
    """maskable — с увеличенным полем, чтобы обрезка кругом не съела рисунок."""
    rows = []
    inset = int(size * 0.13) if maskable else 0
    scale = 1.0
    r_px = int(size * 0.20)
    for y in range(size):
        line = bytearray()
        for x in range(size):
            # рисуем книгу в уменьшенном поле для maskable
            bx, by, bs = x, y, size
            if inset:
                bx = int((x - inset) * size / (size - 2 * inset))
                by = int((y - inset) * size / (size - 2 * inset))
                bs = size - 2 * inset
            col = BG
            if rounded(x, y, size, r_px):
                t = (x + y) / (2.0 * size)
                col = lerp(C1, C2, t)
                col = tuple(int(c * 0.16 + BG[i] * 0.84) for i, c in enumerate(col))
                if book(bx, by, bs):
                    col = lerp(C1, C2, t)
            line += bytes(col)
        rows.append(b"\x00" + bytes(line))
    return b"".join(rows)


def png(path, size, maskable=False):
    raw = render(size, maskable)
    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data
                + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    blob = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))
    open(path, "wb").write(blob)
    return len(blob)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    jobs = [("icon-192.png", 192, False), ("icon-512.png", 512, False),
            ("icon-maskable-512.png", 512, True), ("icon-180.png", 180, False)]
    for name, size, mask in jobs:
        n = png(os.path.join(OUT, name), size, mask)
        print("%-24s %4dpx  %6d байт" % (name, size, n))
