// Service worker da Áurea: recebe as notificações push e abre o app quando a pessoa toca nelas.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  // Todo push precisa virar uma notificação visível; o iPhone cancela a inscrição de quem não mostra.
  event.waitUntil(
    self.registration.showNotification(data.title || 'Áurea', {
      body: data.body || '',
      tag: data.tag,
      icon: '/icons/icon-192.png',
      // No Android, o selo é o ícone pequeno da barra de status; sem ele aparece o do navegador.
      badge: '/icons/badge-96.png',
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) await client.navigate(target).catch(() => undefined);
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
