import { OPEN_PATH_MESSAGE } from '@/features/push/pushHandlers'

const SERVICE_WORKER_URL = '/sw.js'

type ScriptUrlPolicy = { createScriptURL(input: string): string }
type TrustedTypesFactory = {
  createPolicy(
    name: string,
    rules: { createScriptURL(input: string): string },
  ): ScriptUrlPolicy
}

// The service worker URL as the page's CSP accepts it. Under
// `require-trusted-types-for 'script'` it must come from a Trusted Types
// policy; this one passes only the service worker's own URL.
function serviceWorkerUrl(): string {
  const { trustedTypes } = window as { trustedTypes?: TrustedTypesFactory }
  if (!trustedTypes) return SERVICE_WORKER_URL
  return trustedTypes
    .createPolicy('evevault-service-worker', {
      createScriptURL: (input) => {
        if (input !== SERVICE_WORKER_URL) {
          throw new TypeError(`Unexpected script URL: ${input}`)
        }
        return input
      },
    })
    .createScriptURL(SERVICE_WORKER_URL)
}

/** Registers the PWA service worker once the page has loaded. */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(serviceWorkerUrl(), { scope: '/' })
  })
}

/** Calls back with the path of a notification clicked while the app is open. */
export function onNotificationPath(open: (path: string) => void): void {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.addEventListener('message', ({ data }) => {
    if (data?.type === OPEN_PATH_MESSAGE) open(data.path)
  })
}
