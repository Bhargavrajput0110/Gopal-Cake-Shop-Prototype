self.addEventListener('install', function() {
  self.skipWaiting();
});

self.addEventListener('activate', function(event) {
  event.waitUntil(
    (async function() {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map(function(k) { return caches.delete(k); }));
      } catch (e) {}
      await self.clients.claim();
    })()
  );
});

self.addEventListener('push', function(event) {
  if (event.data) {
    try {
      const payload = event.data.json();
      const title = payload.title || 'Gopal Bakery';
      const options = {
        body: payload.body || 'Your order status has changed.',
        icon: payload.icon || '/icon-192x192.png',
        badge: payload.badge || '/icon-192x192.png',
        data: { ...(payload.data || {}), url: payload.url || (payload.data && payload.data.url) || null }
      };
      event.waitUntil(self.registration.showNotification(title, options));
    } catch (e) {
      const options = {
        body: event.data.text()
      };
      event.waitUntil(self.registration.showNotification('Gopal Bakery Update', options));
    }
  }
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  const data = event.notification.data || {};
  const orderId = data.orderId || null;
  const urlToOpen = data.url || (orderId ? '/customer/orders' : '/');
  
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(windowClients) {
      let targetPath = urlToOpen;
      try {
        targetPath = new URL(urlToOpen, self.location.origin).pathname;
      } catch (e) {}

      for (var i = 0; i < windowClients.length; i++) {
        var client = windowClients[i];
        try {
          if (new URL(client.url).pathname === targetPath && 'focus' in client) {
            return client.focus();
          }
        } catch (e) {}
      }
      if (clients.openWindow) {
        return clients.openWindow(urlToOpen);
      }
    })
  );
});
