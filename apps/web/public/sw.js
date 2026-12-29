/*
 * SongMate's service worker: push notifications, opening the app from one, and an offline page.
 *
 * It caches only the offline page and its icon. Pages, /api and /_next always come from the network:
 * a stale copy of the app or of someone's songs is worse than an offline page. Served with
 * Cache-Control: no-cache (next.config.ts), so a new version is picked up on the next visit.
 */
const CACHE = "songmate-offline-v2"; // raise it when offline.html changes, or browsers keep the old copy
const OFFLINE_URL = "/offline.html";
const PRECACHE = [OFFLINE_URL, "/icons/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith("songmate-") && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

// Only page loads are touched: when the network fails, the offline page is shown instead of the browser's error.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.mode !== "navigate" || req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/_next/")) return;
  event.respondWith(
    fetch(req).catch(async () => {
      const cached = await caches.match(OFFLINE_URL);
      return cached || new Response("You're offline.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }),
  );
});

/** The page to open for a message: a path on this site only. */
function pageFor(data) {
  try {
    const url = new URL(data && data.url ? data.url : "/app", self.location.origin);
    return url.origin === self.location.origin ? url.href : new URL("/app", self.location.origin).href;
  } catch {
    return new URL("/app", self.location.origin).href;
  }
}

// Every push shows a notification: Safari and Chrome stop delivering to sites that push silently.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "SongMate";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: data.tag || undefined,
      renotify: Boolean(data.tag),
      data: { url: pageFor(data) },
    }),
  );
});

// Tapping a notification opens its page in the app: an open window is reused, else a new one opens.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || pageFor({});
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const own = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (own) {
        await own.focus();
        if ("navigate" in own) {
          try {
            await own.navigate(target);
            return;
          } catch {
            // Not controlled by this worker yet: tell the page instead.
          }
        }
        own.postMessage({ type: "songmate:open", url: target });
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
