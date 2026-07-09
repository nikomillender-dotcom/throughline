// Offline app shell service worker (frontend-spec.md section 2.3). Cache-first
// for the shell. There is no remote data in this demo (data lives in the
// DataStore mock), so this file never fetches a remote origin. Bump
// CACHE_NAME on every shipped change so activate() clears the old shell.
const CACHE_NAME = "throughline-shell-v2";

const SHELL_FILES = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./sw.js",
  "./src/app.js",
  "./src/styles/tokens.css",
  "./src/styles/base.css",
  "./src/styles/components.css",
  "./src/styles/screens.css",
  "./src/ui/constants.js",
  "./src/ui/copy.js",
  "./src/ui/dom.js",
  "./src/ui/components/announcer.js",
  "./src/ui/components/icons.js",
  "./src/ui/components/nav.js",
  "./src/ui/views/today.js",
  "./src/ui/views/partners.js",
  "./src/ui/views/partnerForm.js",
  "./src/ui/views/quickCapture.js",
  "./src/ui/views/log.js",
  "./src/ui/views/more.js",
  "./src/ui/views/onboarding.js",
  "./src/store/dateUtil.js",
  "./src/store/quarterUtil.js",
  "./src/store/uuid.js",
  "./src/store/piiGuard.js",
  "./src/store/cadence.js",
  "./src/store/actionText.js",
  "./src/store/icsBuilder.js",
  "./src/store/validators.js",
  "./src/store/localStorageDataStore.js",
  "./src/store/httpDataStore.js",
  "./src/store/config.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png",
  "./icons/apple-touch-icon-180.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return; // never proxy a remote origin

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          return response;
        })
        .catch(() => caches.match("./index.html"));
    })
  );
});
