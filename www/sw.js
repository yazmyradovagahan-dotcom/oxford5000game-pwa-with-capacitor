/**
 * Service Worker for offline PWA support.
 * Bump CACHE_NAME whenever static assets or words.json change.
 */

const CACHE_NAME = 'oxford5000-v3';

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './words.json',
  './js/app.js',
  './js/ui.js',
  './js/engine.js',
  './js/db.js',
  './js/data.js',
  './js/native.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

// Install: pre-cache the entire app shell and word dataset.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// Activate: remove any older versioned caches, then take control of open tabs.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Fetch: cache-first for same-origin GET requests so the app works fully offline.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) {
        return cached;
      }

      return fetch(event.request)
        .then((response) => {
          // Cache any valid same-origin static response we didn't pre-list.
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => {
          // Fall back to the cached shell for page navigations when offline.
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return undefined;
        });
    })
  );
});
