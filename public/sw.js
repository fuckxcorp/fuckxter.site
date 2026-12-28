const CACHE_NAME = "fxter-pwa-v3";
const STATIC_ASSETS = [
  "/manifest.webmanifest",
  "/fxter-mark.svg",
  "/fxter-logo-light.svg",
  "/fxter-logo-dark.svg",
  "/user.avif",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/admin-api/") ||
    url.pathname.startsWith("/auth/") ||
    url.pathname.startsWith("/me/") ||
    url.pathname.startsWith("/dm/") ||
    url.pathname.startsWith("/media/")
  ) {
    return;
  }
  if (
    url.pathname.startsWith("/_astro/") ||
    url.pathname.startsWith("/fonts/") ||
    url.pathname.endsWith(".avif") ||
    url.pathname.endsWith(".woff2") ||
    url.pathname.endsWith(".svg")
  ) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});
