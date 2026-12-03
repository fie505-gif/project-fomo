const STATIC_CACHE = 'project-fomo-static-v3';
const SUPABASE_API_CACHE = 'project-fomo-supabase-api-v3';
const PAGES_CACHE = 'project-fomo-pages-v3';
const ACTIVE_CACHES = [STATIC_CACHE, SUPABASE_API_CACHE, PAGES_CACHE];

const PRECACHE_URLS = [
  '/',
  '/manifest.json',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/icons/apple-touch-icon.png',
  '/icons/icon.svg',
];

let customSupabaseOrigin = '';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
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
            .filter((key) => !ACTIVE_CACHES.includes(key))
            .map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isSupabaseApiRequest(url) {
  if (url.pathname.startsWith('/auth/v1/')) {
    return false;
  }
  const isKnownSupabaseHost =
    url.hostname.endsWith('.supabase.co') ||
    url.hostname.endsWith('.supabase.in') ||
    (customSupabaseOrigin && url.origin === customSupabaseOrigin);

  const isSupabaseDataPath =
    url.pathname.includes('/rest/v1/') || url.pathname.includes('/storage/v1/');

  return Boolean(isKnownSupabaseHost && isSupabaseDataPath);
}

function isStaticAssetRequest(request, url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname === '/service-worker.js') return false;

  const staticDestinations = ['style', 'script', 'worker', 'font', 'image'];
  if (staticDestinations.includes(request.destination)) return true;

  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/tesseract/') ||
    url.pathname === '/manifest.json'
  ) {
    return true;
  }

  return /\.(css|js|mjs|woff2?|ttf|otf|eot|png|jpg|jpeg|svg|webp|ico|wasm|gz)$/i.test(
    url.pathname
  );
}

// Network-First for Supabase REST/Storage GET calls, falling back to cached response when offline.
async function networkFirstSupabase(request) {
  const cache = await caches.open(SUPABASE_API_CACHE);
  try {
    const freshResponse = await fetch(request);
    if (freshResponse && freshResponse.ok) {
      cache.put(request, freshResponse.clone());
    }
    return freshResponse;
  } catch {
    const cachedResponse = await cache.match(request);
    if (cachedResponse) {
      return cachedResponse;
    }
    return new Response(
      JSON.stringify({ error: 'Offline and no cached Supabase data available.' }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }
    );
  }
}

// Stale-While-Revalidate for static assets (CSS, JS, fonts, icons, WASM).
function staleWhileRevalidateStatic(event, request) {
  return caches.open(STATIC_CACHE).then(async (cache) => {
    const cachedResponse = await cache.match(request);
    const networkFetch = fetch(request)
      .then((response) => {
        if (response && response.status === 200 && (response.type === 'basic' || response.type === 'cors')) {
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

    return new Response('Offline and static asset not cached.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  });
}

// Network-First for HTML document navigations so deployments stay fresh while offline reloads use cached shell.
async function networkFirstPage(request) {
  const pageCache = await caches.open(PAGES_CACHE);
  try {
    const freshPage = await fetch(request);
    if (freshPage && freshPage.status === 200) {
      pageCache.put(request, freshPage.clone());
      pageCache.put('/', freshPage.clone());
    }
    return freshPage;
  } catch {
    const cachedPage =
      (await pageCache.match(request)) ||
      (await pageCache.match('/')) ||
      (await caches.open(STATIC_CACHE).then((c) => c.match('/')));

    if (cachedPage) return cachedPage;

    return new Response('Offline and app shell not yet cached.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (isSupabaseApiRequest(url)) {
    event.respondWith(networkFirstSupabase(request));
    return;
  }

  if (request.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(networkFirstPage(request));
    return;
  }

  if (isStaticAssetRequest(request, url)) {
    event.respondWith(staleWhileRevalidateStatic(event, request));
  }
});

// Display incoming Web Push notifications (e.g. from send-overspending-alert Edge Function).
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Project FOMO Overspending Alert',
    body: 'A wallet has used over 80% of its spending limit.',
    icon: '/icons/icon-192x192.png',
    badge: '/icons/icon-192x192.png',
    tag: 'fomo-overspending-alert',
    walletId: '',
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

  const targetUrl =
    payload.url ||
    (payload.walletId ? `/?tab=wallets&walletId=${encodeURIComponent(payload.walletId)}` : '/?tab=wallets');

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: payload.icon || '/icons/icon-192x192.png',
      badge: payload.badge || '/icons/icon-192x192.png',
      tag: payload.tag || 'fomo-overspending-alert',
      data: {
        url: targetUrl,
        walletId: payload.walletId || null,
      },
    })
  );
});

// Support runtime Supabase origin registration and local notification dispatch from the client UI.
self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.type === 'SET_SUPABASE_ORIGIN' && typeof event.data.origin === 'string') {
    customSupabaseOrigin = event.data.origin;
    return;
  }

  if (event.data.type === 'SHOW_LIMIT_ALERT') {
    if (Notification.permission !== 'granted') return;
    const { title, body, tag, url, walletId } = event.data;
    const resolvedUrl =
      url || (walletId ? `/?tab=wallets&walletId=${encodeURIComponent(walletId)}` : '/?tab=wallets');

    event.waitUntil(
      self.registration.showNotification(title || 'Wallet Overspending Alert', {
        body: body || 'Your wallet spending threshold was reached.',
        icon: '/icons/icon-192x192.png',
        badge: '/icons/icon-192x192.png',
        tag: tag || 'wallet-limit-local',
        data: {
          url: resolvedUrl,
          walletId: walletId || null,
        },
      })
    );
  }
});

// Open or focus the specific wallet or dashboard URL when the user clicks a notification.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const relativeOrFullUrl = (event.notification.data && event.notification.data.url) || '/';
  const targetUrl = new URL(relativeOrFullUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windowClients) => {
      for (const client of windowClients) {
        const clientUrl = new URL(client.url);
        if (clientUrl.origin === self.location.origin && 'focus' in client) {
          client.postMessage({
            type: 'NAVIGATE_TO_URL',
            url: relativeOrFullUrl,
            walletId: event.notification.data?.walletId || null,
          });
          if ('navigate' in client) {
            await client.navigate(targetUrl).catch(() => {});
          }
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
