const SHELL_CACHE = "sifex-v2-shell-6";
const DATA_CACHE = "sifex-v2-data-4";
const SHELL_ASSETS = [
  "/logo.png",
  "/manifest.webmanifest",
  "/pwa/icon-192.png",
  "/pwa/icon-512.png",
];

// GET endpoints that are safe to show from a last-known snapshot when offline.
const CACHEABLE_API_PREFIXES = [
  "/api/tracking",
  "/api/workflow-progress",
  "/api/master-awbs",
  "/api/house-awbs",
  "/api/airlines",
  "/api/awb-types",
  "/api/deliveries",
  "/api/dashboard/export",
  "/api/dashboard/import",
  "/api/stations",
  "/api/warehouse/zones",
  "/api/dashboard/warehouse",
];
async function precacheOfflinePage(cache) {
  try {
    const response = await fetch("/offline", { cache: "reload" });
    if (!response.ok) return;
    await cache.put("/offline", response.clone());
    const html = await response.text();
    // Cache the chunk/stylesheet URLs referenced by the offline page itself so
    // the fallback can boot without any network access.
    const assets = new Set();
    const pattern = /(?:src|href)="(\/_next\/static\/[^"]+)"/g;
    let match;
    while ((match = pattern.exec(html)) !== null) assets.add(match[1]);
    await Promise.all([...assets].map((url) => cache.add(url).catch(() => undefined)));
  } catch {
    // Offline page stays lazily cached if this fails.
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then(async (cache) => {
        await cache.addAll(SHELL_ASSETS).catch(() => undefined);
        await precacheOfflinePage(cache);
      })
      .catch(() => undefined),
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
            .filter((key) => key.startsWith("sifex-") && key !== SHELL_CACHE && key !== DATA_CACHE)
            .map((key) => caches.delete(key)),
        ),
      ),
  );
  self.clients.claim();
});

function isCacheableApi(pathname) {
  if (!CACHEABLE_API_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix + "/"))) return false;
  return true;
}

async function networkFirstNavigation(request) {
  try {
    const response = await fetch(request);
    if (response.redirected || [401, 403, 404].includes(response.status)) {
      await caches.open(DATA_CACHE).then(cache => cache.delete(request)).catch(() => undefined);
      return response;
    }
    if (response.ok) {
      const cache = await caches.open(DATA_CACHE);
      await cache.put(request, response.clone()).catch(() => undefined);
      return response;
    }
    // A reverse proxy reports 5xx when the app server is unreachable; that is
    // effectively offline, so serve the last cached shell instead of an error.
    if (response.status >= 500) {
      const cached = await caches.match(request);
      if (cached) return cached;
      const offline = await caches.match("/offline");
      if (offline) return offline;
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    const offline = await caches.match("/offline");
    if (offline) return offline;
    return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

async function networkFirstApi(request) {
  try {
    const response = await fetch(request);
    if (response.redirected || [401, 403, 404].includes(response.status)) {
      await caches.open(DATA_CACHE).then(cache => cache.delete(request)).catch(() => undefined);
      return response;
    }
    if (response.ok) {
      const cache = await caches.open(DATA_CACHE);
      await cache.put(request, response.clone()).catch(() => undefined);
      return response;
    }
    // Treat gateway/server failures like being offline: serve the last known
    // snapshot, flagged so the UI can show it may be stale.
    if (response.status >= 500) {
      const cached = await caches.match(request);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set("X-Sifex-Offline", "true");
        return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
      }
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set("X-Sifex-Offline", "true");
      return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
    }
    return new Response(
      JSON.stringify({ success: false, error: "Offline and no saved snapshot is available." }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  }
}

async function cacheFirstAsset(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put(request, response.clone()).catch(() => undefined);
    }
    return response;
  } catch {
    if (cached) return cached;
    return new Response("", { status: 504 });
  }
}

function offlineApiResponse() {
  return new Response(
    JSON.stringify({ success: false, offline: true, error: "Offline. This data is unavailable until connection returns." }),
    { status: 503, headers: { "Content-Type": "application/json", "X-Sifex-Offline": "true" } },
  );
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/auth")) return;

  if (url.pathname.startsWith("/api/")) {
    if (isCacheableApi(url.pathname)) {
      event.respondWith(networkFirstApi(request));
    } else {
      event.respondWith(fetch(request).catch(() => offlineApiResponse()));
    }
    return;
  }

  // Personal, financial and customer pages must never be restored from a device cache.
  if (request.mode === "navigate" && !/^\/workspace(?:$|\/(?:import|export|master-awb|house-awb|tracking|warehouse)(?:\/|$))/.test(url.pathname)) {
    event.respondWith(fetch(request).catch(async () => (await caches.match("/offline")) || new Response("Offline", {status:503})));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  if (url.pathname === "/manifest.webmanifest" || ["script", "style", "image", "font"].includes(request.destination)) {
    event.respondWith(cacheFirstAsset(request));
  }
});

// A push carries only a notification ID. Retrieve the title and safe destination
// under the current session so a shared browser never displays another inbox.
self.addEventListener("push", event => {
  event.waitUntil((async () => {
    const id = event.data?.json()?.id;
    if (!/^[a-f0-9-]{36}$/i.test(id)) return;
    const response = await fetch("/api/notifications/push?notice="+id, {credentials:"include",cache:"no-store"});
    if(!response.ok) return;
    const {deepLink, title} = await response.json();
    if(!/^\/workspace\/(hr|finance|staff)\?request=[a-f0-9-]{36}$/i.test(deepLink)) return;
    await self.registration.showNotification("Sifex", {
      body:title, icon:"/pwa/icon-192.png", tag:deepLink, data:{deepLink,id}
    });
    const tabs=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    tabs.forEach(tab=>tab.postMessage({type:"SIFEX_INBOX"}));
  })());
});

self.addEventListener("notificationclick",event=>{
  event.notification.close();
  const {id,deepLink}=event.notification.data||{};
  if(!/^\/workspace\/(hr|finance|staff)\?request=[a-f0-9-]{36}$/i.test(deepLink))return;
  event.waitUntil((async()=>{
    const tabs=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const tab=tabs.find(c=>new URL(c.url).pathname.startsWith('/workspace/'));
    if(tab){await tab.focus();tab.postMessage({type:'SIFEX_OPEN',deepLink,id})}
    else await self.clients.openWindow(deepLink);
    if(/^[a-f0-9-]{36}$/i.test(id))await fetch('/api/notifications/'+id,{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({markRead:true})}).catch(()=>{});
  })());
});
