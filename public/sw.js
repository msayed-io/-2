/* eslint-disable no-restricted-globals */
const CACHE_SHELL = 'murattal-shell-v2';
const CACHE_FONTS = 'murattal-qpc-v2-fonts';
const CACHE_MUSHAF_DATA = 'murattal-qpc-v2-data';
// Official quran_tarteel Wasm runtime (public/quran-tarteel). Bump the version when the
// engine bundle is updated so every client refetches the new build.
const CACHE_QURAN_TARTEEL = 'murattal-quran-tarteel-2.1.0-v1';

// QuranLab's hosted web SDK loader. The engine loads it as a cross-origin script on every start,
// even when the model is already stored, and the SDK's offline contract requires the page's own
// service worker to keep it: "Offline, after one online start, works when your page itself loads
// offline (its own service worker keeps the page and the script)". Every host answers a CORS
// fetch with `Access-Control-Allow-Origin: *`. A dead host must never hold activation open.
const QURANLAB_LOADER_URLS = [
  'https://web.quranlab.ai/4/loader.js',
  'https://web2.quranlab.ai/4/loader.js',
  'https://web-b.tajweedformer.com/4/loader.js',
  'https://web-g.tajweedformer.com/4/loader.js',
  'https://web-a.tajweedformer.com/4/loader.js',
];
const QURANLAB_LOADER_TIMEOUT_MS = 8000;

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/fonts/UthmanicHafs1Ver18.woff2',
  '/data/chapters.json',
  '/data/mushaf/page-index.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_SHELL)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  const validCaches = new Set([CACHE_SHELL, CACHE_FONTS, CACHE_MUSHAF_DATA, CACHE_QURAN_TARTEEL]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => !validCaches.has(k)).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim())
      // Warm the QuranLab loader after claiming clients, so a slow or dead host never delays a new release.
      .then(() =>
        caches.open(CACHE_QURAN_TARTEEL).then((cache) =>
          Promise.allSettled(QURANLAB_LOADER_URLS.map((url) => keepQuranLabLoader(cache, url))),
        ),
      ),
  );
});

async function keepQuranLabLoader(cache, url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QURANLAB_LOADER_TIMEOUT_MS);
  try {
    const response = await fetch(url, { mode: 'cors', signal: controller.signal });
    if (response && response.ok) await cache.put(url, response.clone()).catch(() => {});
    return response;
  } finally {
    clearTimeout(timer);
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const url = new URL(request.url);
  const key = url.pathname;
  const cached = await cache.match(key, { ignoreVary: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok && response.status === 200) {
    await cache.put(key, response.clone());
  }
  return response;
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response && response.ok && response.status === 200) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const fallback = await cache.match('/index.html');
      if (fallback) return fallback;
    }
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // QuranLab's loader: the kept copy at once, renewed behind it, so recitation neither waits for
  // the network nor needs it once the engine has run online.
  if (QURANLAB_LOADER_URLS.includes(url.origin + url.pathname)) {
    event.respondWith(
      caches.open(CACHE_QURAN_TARTEEL).then(async (cache) => {
        const kept = await cache.match(url.href, { ignoreVary: true });
        const fresh = keepQuranLabLoader(cache, url.href).catch(() => Response.error());
        event.waitUntil(fresh);
        return kept || fresh;
      }),
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Never intercept API proxy endpoints
  if (url.pathname.startsWith('/api/')) return;

  // Official engine runtime (Wasm, loader, assets, words_phonemes.json): cache-first
  if (url.pathname.startsWith('/quran-tarteel/')) {
    event.respondWith(cacheFirst(request, CACHE_QURAN_TARTEEL));
    return;
  }

  // Cache-first immutable QPC V2 fonts
  if (url.pathname.startsWith('/fonts/qcf/') || url.pathname === '/fonts/UthmanicHafs1Ver18.woff2') {
    event.respondWith(cacheFirst(request, CACHE_FONTS));
    return;
  }

  // Cache-first immutable Mushaf layout JSONs & surah texts
  if (url.pathname.startsWith('/data/mushaf/') || url.pathname.startsWith('/data/')) {
    event.respondWith(cacheFirst(request, CACHE_MUSHAF_DATA));
    return;
  }

  // App shell (HTML, JS, CSS, icons)
  if (
    request.mode === 'navigate' ||
    url.pathname.startsWith('/assets/') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.webmanifest')
  ) {
    event.respondWith(networkFirst(request, CACHE_SHELL));
  }
});
