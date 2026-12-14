/* Service worker tối thiểu: đủ để "Thêm vào màn hình chính", mở nhanh hơn.
 * Luôn lấy bản mới từ mạng trước (app không cần chạy offline).
 * Không bao giờ đụng tới yêu cầu gọi API (khác domain). */
const CACHE = 'caulong-v2';
const SHELL = [
  './', './index.html', './css/app.css?v=1', './js/config.js?v=1', './js/core.js?v=1',
  './js/demo.js?v=1', './js/app.js?v=1', './manifest.webmanifest', './icons/icon-192.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then((res) => { // luôn hỏi lại máy chủ để nhận bản cập nhật
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
  );
});
