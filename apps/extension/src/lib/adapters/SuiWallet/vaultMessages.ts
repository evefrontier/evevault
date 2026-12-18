import {
  DappError,
  DappErrorCode,
  toDappErrorCode,
} from '@evevault/shared/types'
import { toErrorMessage } from '@evevault/shared/utils'
import { trySettle } from '@/lib/util/timeoutGuard'
import { postToEveVaultBridge } from './bridgeTargetOrigin'

type VaultMessageOpts<T> = {
  id: string
  successType: string
  errorType: string
  outbound: Record<string, unknown>
  mapSuccess: (m: Record<string, unknown>) => T
  timeoutMessage: string
  /** The code for a timeout: `outcome_unknown` when the request can still run. */
  timeoutCode?: DappErrorCode
}

export const APPROVAL_TIMEOUT_MS = 2 * 60 * 1000 // 2 minutes
export const SILENT_CONNECT_TIMEOUT_MS = 15 * 1000 // 15 seconds

/**
 * Sends a single wallet request through the injected-page bridge and resolves
 * only the matching response id so overlapping dApp requests cannot settle each
 * other.
 */
export function waitForVaultMessage<T>({
  id,
  successType,
  errorType,
  outbound,
  mapSuccess,
  timeoutMessage,
  timeoutCode = DappErrorCode.TIMEOUT,
}: VaultMessageOpts<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const state = { settled: false }
    let timeoutId: ReturnType<typeof setTimeout> | undefined

    function onMsg(e: MessageEvent) {
      // The content-script bridge re-posts responses to the page with the page's
      // own origin (see content.ts / bridgeTargetOrigin). Require the message to
      // come from this same window object too: a same-origin iframe shares the
      // origin but is a different source, so the origin check alone wouldn't stop
      // it from spoofing a vault response.
      if (e.source !== window || e.origin !== window.location.origin) return
      const m: Record<string, unknown> = e.data || {}
      if (m.__from !== 'Eve Vault' || m.id !== id) return
      if (m.type === successType && trySettle(state, onMsg, timeoutId)) {
        resolve(mapSuccess(m))
        return
      }
      if (m.type === errorType && trySettle(state, onMsg, timeoutId)) {
        reject(
          new DappError(
            toDappErrorCode(m.code),
            toErrorMessage(m.error, 'Request failed'),
          ),
        )
      }
    }

    window.addEventListener('message', onMsg)
    timeoutId = setTimeout(() => {
      if (trySettle(state, onMsg))
        reject(new DappError(timeoutCode, timeoutMessage))
    }, APPROVAL_TIMEOUT_MS)
    postToEveVaultBridge(outbound)
  })
}
