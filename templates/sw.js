/* Service worker портала УМК. Генерируется tools/build.py — правки в templates/sw.js */
const BUILD_ID = "__BUILD_ID__";
const CACHE = "umk-" + BUILD_ID;
const PRECACHE = __PRECACHE__;   // обязательный минимум: оболочка, курсы, данные
const DEFERRED = __DEFERRED__;   // тяжёлые файлы (PDF/XLSX) — кэшируются по требованию

// пути относительные к sw.js: портал может лежать в подпапке (login.github.io/umk-portal/)
const url = (p) => new URL(p.replace(/^\//, ""), self.location).href;

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(PRECACHE.map(url)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// cache-first: после первого открытия курсы и КТП открываются без сети
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin !== location.origin) return;

  // API правки каталога не кэшируем: иначе панель показывает устаревший
  // реестр и сохранённая правка «откатывается» на глазах.
  if (u.pathname.includes("/api/")) return;

  e.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => {
          if (req.mode === "navigate") return caches.match(url("/offline.html"));
          return Response.error();
        });
    })
  );
});

self.addEventListener("message", (e) => {
  if (e.data === "precache-deferred") {
    // подгружаем тяжёлые материалы фоном, когда пользователь уже в портале
    e.waitUntil(caches.open(CACHE).then((c) => Promise.all(
      DEFERRED.map((p) => fetch(url(p)).then((r) => r.ok && c.put(url(p), r)).catch(() => {}))
    )));
  }
  if (e.data === "skip") self.skipWaiting();
});
