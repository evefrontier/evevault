/// <reference lib="webworker" />
import { ExpirationPlugin } from 'workbox-expiration'
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { NetworkFirst } from 'workbox-strategies'
import { openPath, readPush } from './features/push/pushHandlers'

declare const self: ServiceWorkerGlobalScope

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting()
})

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')))
registerRoute(
  /^https:\/\/graphql\.(mainnet|testnet|devnet)\.sui\.io\/graphql/,
  new NetworkFirst({
    cacheName: 'sui-graphql-cache',
    plugins: [new ExpirationPlugin({ maxEntries: 50, maxAgeSeconds: 5 * 60 })],
  }),
)

self.addEventListener('push', (event) => {
  const { title, body, path } = readPush(
    event.data?.text(),
    self.location.origin,
  )
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icon/favicon-192.png',
      data: { path },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(openPath(self.clients, event.notification.data.path))
})
