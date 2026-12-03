const CACHE_NAME = 'project-fomo-sw-v2';
const PRECACHE_URLS = [
  '/',
  '/manifest.json',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Network-first with cache fallback for HTML navigations; stale-while-revalidate for static assets.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const fresh = await fetch(request);
          if (fresh && fresh.status === 200) {
            cache.put(request, fresh.clone());
            cache.put('/', fresh.clone());
          }
          return fresh;
        } catch {
          const cached = (await cache.match(request)) || (await cache.match('/'));
          if (cached) return cached;
          return new Response('Offline and app shell not yet cached.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
      })
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cachedResponse = await cache.match(request);
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => null);

      if (cachedResponse) {
        event.waitUntil(networkFetch);
        return cachedResponse;
      }

      const freshResponse = await networkFetch;
      if (freshResponse) return freshResponse;

      return new Response('Offline and resource not cached.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    })
  );
});

// Handle Web Push payloads dispatched by the Supabase Edge Function cron when wallet spend exceeds 80%.
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Project FOMO Wallet Alert',
    body: 'A wallet has exceeded 80% of its monthly spending limit.',
    icon: '/icons/icon-192x192.png',
    badge: '/icons/icon-192x192.png',
    tag: 'wallet-spending-limit',
    url: '/?tab=wallets',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: payload.icon || '/icons/icon-192x192.png',
      badge: payload.badge || '/icons/icon-192x192.png',
      tag: payload.tag || 'wallet-spending-limit',
      data: { url: payload.url || '/?tab=wallets' },
    })
  );
});

// Allow client UI to dispatch immediate offline-capable spending limit notifications via postMessage.
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'SHOW_LIMIT_ALERT') return;
  const { title, body, tag, url } = event.data;
  if (Notification.permission !== 'granted') return;

  event.waitUntil(
    self.registration.showNotification(title || 'Wallet Spending Alert', {
      body: body || 'Your wallet spending threshold was reached.',
      icon: '/icons/icon-192x192.png',
      badge: '/icons/icon-192x192.png',
      tag: tag || 'wallet-limit-local',
      data: { url: url || '/?tab=wallets' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
