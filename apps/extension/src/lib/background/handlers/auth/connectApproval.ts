import type { DappRequestContext } from '@evevault/shared/types'
import { createLogger } from '@evevault/shared/utils'
import type { SuiChain } from '@mysten/wallet-standard'
import { openPopupWindow } from '@/lib/background/services/popupWindow'
import { setPendingAction } from '../approvalStorage'
import { waitForApproval } from '../approvalWait'

const log = createLogger()

/** Popup page and pending-action name for a connect approval. */
export const CONNECT_APPROVAL_ACTION = 'connect'

/** Result status the connect popup writes when the user approves. */
export const CONNECT_APPROVED_STATUS = 'connected'

/** The pending action the connect popup loads. */
export type PendingConnect = {
  action: typeof CONNECT_APPROVAL_ACTION
  timestamp: number
  windowId: number
  requestId: string
  chain: SuiChain
  dapp: DappRequestContext
}

// One open approval per origin and chain; repeat requests share its answer.
const openApprovals = new Map<string, Promise<boolean>>()

// Opens the connect popup and resolves with the user's answer. Closing the
// popup, a timeout, or a popup that fails to open all count as a refusal.
async function openConnectApproval(
  dapp: DappRequestContext,
  chain: SuiChain,
): Promise<boolean> {
  const windowId = await openPopupWindow(CONNECT_APPROVAL_ACTION)
  if (!windowId) {
    log.warn('Failed to open connect approval popup')
    return false
  }

  const requestId = crypto.randomUUID()
  const pending: PendingConnect = {
    action: CONNECT_APPROVAL_ACTION,
    timestamp: Date.now(),
    windowId,
    requestId,
    chain,
    dapp,
  }
  await setPendingAction(pending)

  return new Promise<boolean>((resolve) => {
    waitForApproval({
      windowId,
      requestId,
      onResult: (result) => {
        resolve(result.status === CONNECT_APPROVED_STATUS)
        return true
      },
      onAbandoned: () => resolve(false),
    })
  })
}

/**
 * Asks the user whether the site may connect on this chain. Resolves true only
 * on an explicit approval in the connect popup.
 */
export function requestConnectApproval(
  dapp: DappRequestContext,
  chain: SuiChain,
): Promise<boolean> {
  const key = `${dapp.origin}|${chain}`
  const open = openApprovals.get(key)
  if (open) return open

  const approval = openConnectApproval(dapp, chain)
    .catch((error) => {
      log.error('Connect approval failed', error)
      return false
    })
    .finally(() => {
      openApprovals.delete(key)
    })
  openApprovals.set(key, approval)
  return approval
}
