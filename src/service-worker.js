// Keeps a copy of the whole app in the browser, so it opens without a connection.
// Everything is worked out from this file's own address, so Celeste can sit in any
// folder of a website and leaves the rest of that site alone.

import { assets, immutable } from "$app/manifest";
import { dev, version } from "$app/env";
import { self } from "$app/service-worker";

const PAGE = self.registration.scope;
// Two copies on one site, or the site's own caches, must not clear each other.
const MINE = `celeste ${new URL(PAGE).pathname} `;
const CACHE = MINE + version;

const at = ({ path }) => new URL(path, PAGE).href;
const FILES = new Set([
  ...immutable.map(at),
  ...assets.filter(({ path }) => /^(icons\/|manifest)/.test(path)).map(at),
]);

/** Which saved copy answers this address, if any. */
function savedAs(address) {
  const url = new URL(address);
  const plain = url.origin + url.pathname;
  if (plain === PAGE || plain === `${PAGE}index.html`) return PAGE;
  return FILES.has(plain) ? plain : null;
}

async function save() {
  const cache = await caches.open(CACHE);
  // All or nothing: a half-saved app is worse than one that needs a connection.
  await cache.addAll([
    new Request(PAGE, { cache: "reload", redirect: "error" }),
    ...FILES,
  ]);
}

async function answer(request, key) {
  const cache = await caches.open(CACHE);
  return (await cache.match(key, { ignoreVary: true })) ?? fetch(request);
}

async function clearOld() {
  for (const name of await caches.keys()) {
    if (name.startsWith(MINE) && name !== CACHE) await caches.delete(name);
  }
  await self.clients.claim();
}

// While developing, saved copies would hide every change you make.
if (!dev) {
  self.addEventListener("install", (event) => event.waitUntil(save()));
  self.addEventListener("activate", (event) => event.waitUntil(clearOld()));
  self.addEventListener("fetch", (event) => {
    if (event.request.method !== "GET") return;
    const key = savedAs(event.request.url);
    if (key) event.respondWith(answer(event.request, key));
  });
  // A new version waits until someone asks for it, so it never cuts a song off.
  self.addEventListener("message", (event) => {
    if (event.data === "use-new-version") self.skipWaiting();
  });
}
