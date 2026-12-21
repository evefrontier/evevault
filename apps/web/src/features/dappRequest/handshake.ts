import { isRecord } from '@evevault/shared/utils'

export const HELLO_TYPE = 'evevault:hello'
export const HELLO_ACK_TYPE = 'evevault:hello-ack'
export const HANDSHAKE_TIMEOUT_MS = 10_000

/**
 * Checks that the window that opened this popup is on the site the request
 * names. The hello is addressed to that site's origin, so the browser drops it
 * anywhere else; only an answer from the opener, at that origin, echoing the
 * request id and nonce, confirms the request.
 */
export function confirmOpener({
  appUrl,
  requestId,
}: {
  appUrl: string
  requestId: string
}): Promise<boolean> {
  const opener: Window | null = window.opener
  if (!opener) return Promise.resolve(false)

  const origin = new URL(appUrl).origin
  const nonce = crypto.randomUUID()

  return new Promise((resolve) => {
    const finish = (confirmed: boolean) => {
      window.removeEventListener('message', onMessage)
      clearTimeout(timer)
      resolve(confirmed)
    }
    const onMessage = (event: MessageEvent) => {
      const { data } = event
      if (
        event.source === opener &&
        event.origin === origin &&
        isRecord(data) &&
        data.type === HELLO_ACK_TYPE &&
        data.requestId === requestId &&
        data.nonce === nonce
      ) {
        finish(true)
      }
    }
    const timer = setTimeout(() => finish(false), HANDSHAKE_TIMEOUT_MS)

    window.addEventListener('message', onMessage)
    opener.postMessage({ type: HELLO_TYPE, requestId, nonce }, origin)
  })
}
