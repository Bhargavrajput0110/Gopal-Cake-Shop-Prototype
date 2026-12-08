/**
 * Self-destructing kill-switch Service Worker for legacy /sw.js registrations.
 *
 * Older installs of the Gopal Cake Shop PWA registered a Workbox / next-pwa
 * service worker at /sw.js that cached old HTML & JS bundles (such as the old
 * "Master Bakery Inventory" dashboard). Serving a 404 for /sw.js leaves those
 * stale CacheStorage entries and zombie workers stuck on mobile devices.
 *
 * Returning this 200 OK kill-switch forces browsers to immediately replace the
 * legacy worker, wipe every stale CacheStorage bucket, unregister /sw.js, and
 * refresh open PWA windows to the latest live deployment.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cacheNames = await caches.keys();
        await Promise.all(cacheNames.map((name) => caches.delete(name)));
      } catch (e) {
        // Ignore cache cleanup failures
      }

      try {
        await self.registration.unregister();
      } catch (e) {
        // Ignore unregister failures
      }

      try {
        const windowClients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of windowClients) {
          if (client && 'navigate' in client) {
            client.navigate(client.url).catch(() => {});
          }
        }
      } catch (e) {
        // Ignore client navigation failures
      }
    })()
  );
});

