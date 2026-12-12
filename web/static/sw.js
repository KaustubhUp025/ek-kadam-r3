// Ek Kadam app shell for the installable app. Pages and scripts come from the network first, so
// an update shows at once; the cached copy is used only when the phone is offline.
// Nothing under /api is ever cached: no child's words, cards or audio are stored here.
const SHELL = "ek-kadam-shell-v2";
// The r5 pages too. Each is added on its own, so a page this server does not have never stops the install.
const PAGES = ["/", "/child", "/sheet", "/educator", "/prep", "/study", "/notebook", "/judge"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL)
    .then((cache) => Promise.allSettled(PAGES.map((page) => cache.add(page))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n !== SHELL).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api")) return;
  const shell = PAGES.includes(url.pathname) || url.pathname.startsWith("/static/");
  if (!shell) return;
  event.respondWith(fetch(event.request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(SHELL).then((cache) => cache.put(event.request, copy));
    }
    return response;
  }).catch(() => caches.match(event.request, { ignoreSearch: true })));
});
