/* Service worker портала УМК. Генерируется tools/build.py — правки в templates/sw.js */
const BUILD_ID = "204036a1ef";
const CACHE = "umk-" + BUILD_ID;
const PRECACHE = ["404.html", "assets/css/hub.css", "assets/css/schedule.css", "assets/js/hub.js", "assets/js/schedule.js", "courses/mdk-05-01/index.html", "courses/mdk-06-01/index.html", "courses/mdk-06-02/index.html", "courses/mdk-08-01/index.html", "courses/mdk-09-01/index.html", "courses/opd-02/index.html", "courses/opd-04/index.html", "courses/opd-11/index.html", "data/courses.js", "data/courses.json", "data/deadlines-template.csv", "data/deadlines.csv", "data/deadlines.json", "data/ktp/index.json", "favicon.svg", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "index.html", "manifest.webmanifest", "materials/mdk-06-01/importa-ktp-mdk-06-01-vnedrenie-informatsionnykh-sistem-i2a-iv-semestr.csv", "materials/mdk-06-01/importa-ktp-mdk-06-01-vnedrenie-informatsionnykh-sistem-v-semestr-2026.csv", "materials/mdk-06-02/ktp-mdk-06-02-inzhenerno-tekhnicheskaya-podderzhka-iv-semestr-i2a-vk-2.csv", "materials/mdk-06-02/ktp-mdk-06-02-inzhenerno-tekhnicheskaya-podderzhka-soprovozhdeniya-inf.csv", "materials/mdk-08-01/importa-ktp-mdk-08-01-proektirovanie-i-razrabotka-interfeysov-polzovat.csv", "materials/mdk-09-01/importa-ktp-mdk-09-01-proektirovanie-i-razrabotka-veb-prilozheniy-3-ku.csv", "materials/mdk-09-01/importa-ktp-mdk-09-01-proektirovanie-i-razrabotka-veb-prilozheniy-vii-.csv", "materials/mdk-09-01/importa-ktp-mdk-09-01-proektirovanie-i-razrabotka-veb-prilozheniy-viii.csv", "materials/opd-04/osnovy-algoritm-i2b-pervoe-polugodie-2025-2026.csv", "materials/opd-04/osnovy-algoritm-i3b-nabor-2024-2026-2027-vtoroe-polug.csv", "materials/opd-11/kom-seti-i3a-2026.csv", "materials/opd-11/opd-11-kompyuternye-seti-i3b-i3vk-2026g-2-semestr-versiya-ispravlennay.csv", "offline.html", "schedule.html"];   // обязательный минимум: оболочка, курсы, данные
const DEFERRED = ["materials/mdk-08-01/importa-ktp-mdk-08-01-proektirovanie-i-razrabotka-interfeysov-polzovat.xlsx", "materials/opd-02/ktp-opd-02-arkhitektura-2026-2027.xlsx", "materials/opd-04/opd-04.pdf", "materials/opd-11/opd-11-1.pdf", "materials/opd-11/opd-11.pdf"];   // тяжёлые файлы (PDF/XLSX) — кэшируются по требованию

// пути относительные к sw.js: портал может лежать в подпапке (login.github.io/umk-portal/)
const url = (p) => new URL(p, self.location).href;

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
