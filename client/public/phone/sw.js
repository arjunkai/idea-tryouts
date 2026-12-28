// The phone page opens with no computer to answer it, so an idea can be written down anywhere. The server
// puts two lines above this one: BUILD, and SHELL, the page's own files (server/src/phone/files.ts).
// Only those files are kept. What the town answers ("/p/...") never passes through here, so no idea,
// note or test is ever in this cache.
const NAME = `agent-city-phone-${BUILD}`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(NAME)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== NAME).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || !SHELL.includes(url.pathname))
    return;
  // From here first: a computer that sleeps answers nothing, and slowly.
  event.respondWith(
    caches.match(url.pathname, { cacheName: NAME }).then((kept) => kept ?? fetch(event.request)),
  );
});
