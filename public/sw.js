/* Ofu's Library — Ultra-thin PWA App Shell Service Worker (D-036 QĐ-D) */
const CACHE_NAME = 'ofu-shell-__OFU_SW_VERSION__';
const CACHE_PREFIX = 'ofu-shell-';

const STATIC_ROOT_FILES = new Set([
  '/manifest.webmanifest',
  '/theme-init.js',
  '/logo-128.png',
  '/icon-192.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/title.png',
  '/cursors/miku-sheet.png',
]);

const HASHED_ASSET_EXT_RE = /\.(?:js|css|woff2|png|webp|svg)$/i;
const FORBIDDEN_ROUTE_RE =
  /(?:^|\/)(?:api|usage|locked|entrance|books|guest-packs|sounds)(?:\/|$)/i;
const FORBIDDEN_FILE_EXT_RE = /\.(?:epub|docx|pack|pdf|m4a|mp3|ogg|opus|wav)$/i;

function resolveRelativePath(pathname) {
  const scopePathname = new URL(self.registration.scope).pathname.replace(/\/+$/, '');
  if (scopePathname && pathname.startsWith(scopePathname)) {
    const sliced = pathname.slice(scopePathname.length);
    return sliced.startsWith('/') ? sliced : `/${sliced}`;
  }
  return pathname.startsWith('/') ? pathname : `/${pathname}`;
}

const ROOT_NAV_TIMEOUT_MS = 1500;

self.addEventListener('install', () => {
  // Chỉ tự skipWaiting ở lần cài đầu tiên khi chưa có SW kiểm soát để không cắt ngang chunk của tab đang mở
  if (!self.registration.active) {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.headers.has('range')) return;

  const url = new URL(req.url);
  // Bỏ qua tuyệt đối mọi cross-origin request (Cloudflare Worker API, AniList, v.v.)
  if (url.origin !== self.location.origin) return;

  const relPath = resolveRelativePath(url.pathname);

  // QĐ-D: Bỏ qua tuyệt đối /api/*, /usage, /locked, /entrance và mọi dữ liệu sách / gói bảo mật
  if (FORBIDDEN_ROUTE_RE.test(relPath) || FORBIDDEN_FILE_EXT_RE.test(relPath)) {
    return;
  }

  // NetworkFirst cho trang gốc index.html (cache: 'no-cache' vượt HTTP cache 10p của GitHub Pages):
  // chỉ áp dụng timeout 1.5s để fallback sang bản đệm khi thực sự có cached; nếu chưa có cached thì không abort request mạng đầu tiên.
  const isRootHtmlNavigation =
    req.mode === 'navigate' && (relPath === '/' || relPath === '/index.html');
  if (isRootHtmlNavigation) {
    const indexKey = new URL('./index.html', self.registration.scope).href;
    event.respondWith(
      (async () => {
        const cached = await caches.match(indexKey);
        if (!cached) {
          try {
            const networkRes = await fetch(req, { cache: 'no-cache' });
            if (networkRes && networkRes.ok && networkRes.type === 'basic') {
              const copy = networkRes.clone();
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(indexKey, copy))
                .catch(() => undefined);
            }
            return networkRes;
          } catch {
            return Response.error();
          }
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ROOT_NAV_TIMEOUT_MS);
        try {
          const networkRes = await fetch(req, {
            cache: 'no-cache',
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (networkRes && networkRes.ok && networkRes.type === 'basic') {
            const copy = networkRes.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(indexKey, copy))
              .catch(() => undefined);
          }
          return networkRes;
        } catch {
          clearTimeout(timer);
          return cached;
        }
      })(),
    );
    return;
  }

  const cleanPath = relPath.replace(/\?.*$/, '');
  const isHashedStaticAsset =
    cleanPath.startsWith('/assets/') && HASHED_ASSET_EXT_RE.test(cleanPath);
  const isAllowedRootStatic = STATIC_ROOT_FILES.has(cleanPath);

  if (!isHashedStaticAsset && !isAllowedRootStatic) {
    return;
  }

  // StaleWhileRevalidate cho các tệp gốc không gắn content hash (/theme-init.js, /manifest.webmanifest, icon...)
  if (isAllowedRootStatic) {
    const networkUpdate = fetch(req, { cache: 'no-cache' })
      .then((networkRes) => {
        if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
          const copy = networkRes.clone();
          return caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(req, copy))
            .catch(() => undefined)
            .then(() => networkRes);
        }
        return networkRes;
      })
      .catch(() => null);

    event.waitUntil(networkUpdate);
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return networkUpdate.then((networkRes) => networkRes || Response.error());
      }),
    );
    return;
  }

  // CacheFirst dành riêng cho tài sản tĩnh đã gắn content hash (/assets/*)
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
            const copy = networkRes.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(req, copy))
              .catch(() => undefined);
          }
          return networkRes;
        })
        .catch(() => Response.error());
    }),
  );
});
