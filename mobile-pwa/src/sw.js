import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching'

self.skipWaiting()
clientsClaim()
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

self.addEventListener('push', (event) => {
  event.waitUntil(deliverPush(event))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(openApp())
})

async function deliverPush(event) {
  let payload = {}
  try {
    const parsed = event.data ? event.data.json() : {}
    if (parsed && typeof parsed === 'object') payload = parsed
  } catch {
    payload = { title: 'Sipariş hazır', body: '' }
  }

  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const visible = windows.find((client) => client.visibilityState === 'visible')
  if (visible) {
    visible.postMessage({ type: 'orderReadyToServe', payload })
    return
  }

  await self.registration.showNotification(payload.title || 'Sipariş hazır', {
    body: payload.body || '',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.id || 'order-ready',
    data: { url: '/' }
  })
}

async function openApp() {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const client of windows) {
    if ('focus' in client) return client.focus()
  }
  if (self.clients.openWindow) return self.clients.openWindow('/')
}
