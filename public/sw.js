// Service worker: offline app shell + cache-first card images.
// Bump SHELL_VERSION when app files change so phones pick up the new version.
const SHELL_VERSION = 'shell-v12';
const IMAGE_CACHE = 'card-images-v1';
const MAX_IMAGES = 4000;

const SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/app.js',
  './js/quiz.js',
  './js/effect.js',
  './js/store.js',
  './js/eraser.js',
  './js/eraser-worker.js',
  './js/painter.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the browser's HTTP cache, so a new version never stores stale files.
  event.waitUntil(caches.open(SHELL_VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key !== SHELL_VERSION && key !== IMAGE_CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// Cache-first, so each image is downloaded once per phone. The picture is handed
// over right away and stored afterwards; if storage is full it still shows.
const downloads = new Map(); // images on their way, so two requests share one download

async function cardImage(event, key) {
  const cache = await caches.open(IMAGE_CACHE).catch(() => null);
  const hit = cache && await cache.match(key).catch(() => null);
  if (hit) return hit;
  let job = downloads.get(key);
  if (!job) {
    job = fetch(key, { mode: 'cors', credentials: 'omit' });
    downloads.set(key, job);
    event.waitUntil(job.then(async (res) => {
      if (cache && res.ok) await cache.put(key, res.clone());
      if (Math.random() < 0.02) await trimImages();
    }).catch(() => {}).finally(() => downloads.delete(key)));
  }
  return (await job).clone();
}

async function trimImages() {
  const cache = await caches.open(IMAGE_CACHE);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_IMAGES; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Card images from the Grand Archive API.
  if (url.origin === 'https://api.gatcg.com' && url.pathname.startsWith('/cards/images/')) {
    event.respondWith(cardImage(event, url.origin + url.pathname)); // ignore query strings
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Card data: the app manages updates itself (IndexedDB), so go to the network.
  if (url.pathname.includes('/data/')) return;

  // App shell: cache first, refresh in the background.
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_VERSION);
    const hit = await cache.match(req, { ignoreSearch: true })
      || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
    const refresh = fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    }).catch(() => null);
    if (hit) { event.waitUntil(refresh); return hit; }
    const res = await refresh;
    return res || new Response('Offline', { status: 503, statusText: 'Offline' });
  })());
});
