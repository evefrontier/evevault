/** Message the service worker sends an open Vault window to change its page. */
export const OPEN_PATH_MESSAGE = 'evevault:open-path'

const DEFAULT_PATH = '/wallet'
// A site's approval popup and the sign-in callback, which a notification must
// never take over.
const BUSY_PATHS = new Set(['/dapp-request', '/callback'])

interface PushContent {
  title: string
  body: string
  path: string
}

/** Returns the path if it stays on this origin, else the wallet page. */
function toLocalPath(path: unknown, origin: string): string {
  if (typeof path !== 'string' || !URL.canParse(path, origin)) {
    return DEFAULT_PATH
  }
  const url = new URL(path, origin)
  // A path starting with `//` would open another site.
  const isLocal = url.origin === origin && !url.pathname.startsWith('//')
  return isLocal ? url.pathname + url.search : DEFAULT_PATH
}

/**
 * Reads a push payload. Browsers require every push to show a notification, so
 * an unreadable payload falls back to generic text.
 */
export function readPush(
  text: string | undefined,
  origin: string,
): PushContent {
  let payload: Record<string, unknown> = {}
  try {
    payload = Object(JSON.parse(text ?? ''))
  } catch {
    // Keep the generic text.
  }
  return {
    title: typeof payload.title === 'string' ? payload.title : 'EVE Vault',
    body:
      typeof payload.body === 'string'
        ? payload.body
        : 'Open EVE Vault for details.',
    path: toLocalPath(payload.path, origin),
  }
}

/**
 * Shows a path in an open Vault window, or in a new one. An open window is
 * messaged rather than reloaded, since a reload locks the vault.
 */
export async function openPath(clients: Clients, path: string): Promise<void> {
  const windows = await clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  })
  const open = windows.find(
    (client) => !BUSY_PATHS.has(new URL(client.url).pathname),
  )
  if (!open) {
    await clients.openWindow(path)
    return
  }
  open.postMessage({ type: OPEN_PATH_MESSAGE, path })
  await open.focus()
}
