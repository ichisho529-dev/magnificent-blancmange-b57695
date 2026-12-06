// オフラインでも起動できるようにするサービスワーカー。
// まずネットから最新版を取りに行き（3秒まで待つ）、取れなければ保存しておいた版を使う。
// 地図タイルなど外部への通信はそのまま通す（保存しない）。
const CACHE = 'globetrot-v3';
const TIMEOUT_MS = 3000;
const CORE = [
  './', './index.html', './manifest.webmanifest', './css/style.css',
  './js/main.js', './js/data.js', './js/util.js', './js/globe.js', './js/views.js', './js/gmaps.js', './js/guessmap.js', './js/audio.js', './js/store.js',
  './vendor/leaflet.js', './vendor/leaflet.css', './vendor/d3-array.min.js', './vendor/d3-geo.min.js', './vendor/topojson-client.min.js',
  './data/locations.json', './data/countries.json', './icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fromNetwork(e.request).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

function fromNetwork(req) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(reject, TIMEOUT_MS);
    fetch(req).then((res) => {
      clearTimeout(timer);
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      resolve(res);
    }, (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}
