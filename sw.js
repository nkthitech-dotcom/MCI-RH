/* Service worker : l'application s'installe et s'ouvre même avec une connexion faible.
   Toujours le réseau d'abord (pour avoir la dernière version), le cache seulement en secours.
   Les données (Supabase) ne passent jamais par ce cache. */
const CACHE = "rh-v1";
const SHELL = ["./", "index.html", "style.css", "app.js", "config.js", "lib/supabase.js", "lib/xlsx.full.min.js", "manifest.webmanifest", "icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === "navigate" ? caches.match("index.html") : undefined))
      .then((r) => r || new Response("Hors connexion", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } })))
  );
});
