/* global OFFLINE_BUILD, caches, self */
const { version, credentials, assets } = OFFLINE_BUILD;
const scope = new URL(self.registration.scope);
const cacheName = `tillpool-${version}-${scope.href}`;
const index = new URL("index.html", scope);
const manifest = new Map(
  assets.map(([path, integrity]) => {
    const url = new URL(path, scope);
    const key = new URL(url);
    // The digest is only part of the local cache key.
    key.searchParams.set("integrity", integrity);
    return [url.href, { key: key.href, integrity }];
  }),
);

async function previousCaches() {
  return (await caches.keys()).filter(
    (name) => name !== cacheName && name.startsWith("tillpool-") && name.endsWith(`-${scope.href}`),
  );
}

async function install() {
  const previous = await previousCaches();
  const cache = await caches.open(cacheName);
  const entries = Array.from(manifest.entries());
  const concurrency = Math.min(8, Math.max(1, entries.length));
  let next = 0;
  let failure;
  let failed = false;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (!failed) {
        const index = next++;
        if (index >= entries.length) return;
        const [url, { key, integrity }] = entries[index];
        try {
          let cached = false;
          for (const previousName of previous) {
            const saved = await caches.match(key, { cacheName: previousName });
            if (saved) {
              await cache.put(key, saved);
              cached = true;
              break;
            }
          }
          if (cached) continue;
          const response = await fetch(url, {
            cache: "reload",
            referrerPolicy: "no-referrer",
            redirect: "error",
            credentials,
            integrity,
          });
          if (!response.ok) throw new Error(`Could not cache ${url}`);
          await cache.put(key, response);
        } catch (error) {
          if (!failed) {
            failed = true;
            failure = error;
          }
          return;
        }
      }
    }),
  );
  if (failed) {
    await caches.delete(cacheName);
    throw failure;
  }
}

async function activateWhenAlone(source) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const tabs = windows.filter((client) => client.url.startsWith(scope.href));
  if (tabs.length !== 1 || tabs[0].id !== source?.id) {
    source?.postMessage("activation-blocked");
    return;
  }
  await self.skipWaiting();
}

self.addEventListener("install", (event) => event.waitUntil(install()));
self.addEventListener("message", (event) => {
  if (event.data === "activate") event.waitUntil(activateWhenAlone(event.source));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await previousCaches()) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== scope.origin) return;
  const navigation =
    request.mode === "navigate" &&
    (url.pathname === scope.pathname || url.pathname === index.pathname);
  const asset = manifest.get(navigation ? index.href : url.href);
  if (asset)
    event.respondWith(
      caches.match(asset.key, { cacheName }).then((saved) => saved || fetch(request)),
    );
});
