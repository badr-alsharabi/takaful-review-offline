/* عامل خدمة بسيط: يخزن ملفات الأداة محلياً لتعمل دون إنترنت بعد أول تشغيل. لا يرسل أي بيانات. */
const CACHE = "takaful-review-v1.2.0";
const FILES = ["./", "index.html", "css/style.css", "js/data.js", "js/zip.js", "js/db.js", "js/app.js", "js/transfer.js", "js/pdf.js",
  "manifest.webmanifest", "assets/takaful-logo.png", "assets/icon-192.png", "assets/icon-512.png", "assets/screens/screen-account.webp", "assets/screens/screen-audit.webp", "assets/screens/screen-auth.webp", "assets/screens/screen-beneficiaries.webp", "assets/screens/screen-campaign-detail.webp", "assets/screens/screen-campaigns.webp", "assets/screens/screen-dashboard.webp", "assets/screens/screen-distribution.webp", "assets/screens/screen-donations.webp", "assets/screens/screen-family-form.webp", "assets/screens/screen-family-list.webp", "assets/screens/screen-form.webp", "assets/screens/screen-home.webp", "assets/screens/screen-inventory.webp", "assets/screens/screen-landing.webp", "assets/screens/screen-list.webp", "assets/screens/screen-pledge.webp", "assets/screens/screen-priority.webp", "assets/screens/screen-report2.webp", "assets/screens/screen-reports.webp", "assets/screens/screen-settings.webp", "assets/screens/screen-settings2.webp", "assets/screens/screen-sync.webp", "assets/screens/screen-table.webp", "assets/screens/screen-users.webp"];
self.addEventListener("install", function (e) { e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); })); });
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request).then(function (r) { return r || fetch(e.request); }));
});
