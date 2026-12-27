// Scope is deliberately narrow: content-hashed build assets and the offline
// page only. HTML and RSC payloads are never cached — a stale workout is
// worse than no workout, and Next's streamed responses do not round-trip
// through the Cache API intact.
const CACHE = "gymtrack-static-v1";
const OFFLINE_URL = "/offline";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll([OFFLINE_URL])).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Content-hashed and immutable: cache-first is always correct here.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
            return response;
          })
      )
    );
    return;
  }

  // Page loads: always go to the network, fall back to the offline page only
  // when the network is genuinely unreachable.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match(OFFLINE_URL))
    );
  }
});

// The rest is over and the phone is locked. Every push must end in a visible
// notification, whatever the payload looks like: iOS revokes the permission of
// a site that swallows one.
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json() ?? {};
  } catch {
    // Keep the defaults.
  }
  const lateSeconds = Math.floor((Date.now() - payload.endsAt) / 1000);

  event.waitUntil(
    self.registration.showNotification("Pause vorbei", {
      body: lateSeconds >= 2 ? `Seit ${lateSeconds} s vorbei.` : "Weiter mit dem nächsten Satz.",
      tag: "rest-timer",
      renotify: true,
      icon: "/icon-192.png",
      data: { url: payload.workoutId ? `/workout/${payload.workoutId}` : "/" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(([open]) => (open ? open.focus() : self.clients.openWindow(event.notification.data.url)))
  );
});
