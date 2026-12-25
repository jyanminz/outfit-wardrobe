// Static application and immutable photo previews have separate cache lifetimes.
const CACHE = "wardrobe-v7";
const PHOTOS = "wardrobe-photos-v1";
const ASSETS = ["./", "./index.html", "./style.css", "./app.js", "./weather.js", "./vendor/vue.global.prod.js", "./manifest.json", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE && key !== PHOTOS).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("message", (event) => {
  if(event.data?.type === "invalidate-photo") event.waitUntil(caches.open(PHOTOS).then(cache => cache.delete(event.data.url)));
});

async function cachedPhoto(event) {
  const request = event.request;
  const cache = await caches.open(PHOTOS).catch(() => null);
  const saved = cache && await cache.match(request).catch(() => null);
  if(saved) return saved;
  const response = await fetch(request);
  if(cache && (response.ok || response.type === "opaque")) {
    const clone = response.clone();
    event.waitUntil((async () => {
      await cache.put(request,clone);
      const keys = await cache.keys();
      if(keys.length > 240) await Promise.all(keys.slice(0,keys.length-240).map(key => cache.delete(key)));
    })().catch(() => {}));
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if(request.method !== "GET") return;
  const url = new URL(request.url);
  // Weather data has its own freshness-aware cache in weather.js.
  if(url.hostname.endsWith(".open-meteo.com")) return;
  if(request.destination === "image" && url.pathname.includes("/storage/v1/object/public/photos/")) {
    event.respondWith(cachedPhoto(event));
    return;
  }
  event.respondWith(fetch(request).then(response => {
    if(response.ok) {
      const clone = response.clone();
      event.waitUntil(caches.open(CACHE).then(cache => cache.put(request,clone)).catch(() => {}));
    }
    return response;
  }).catch(async () => (await caches.match(request)) || Response.error()));
});
