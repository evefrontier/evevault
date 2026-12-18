import type { ConnectApprovalResult } from '@evevault/shared/screens'
import type { DappRequestContext } from '@evevault/shared/types'
import { createLogger } from '@evevault/shared/utils'
import type { SuiChain } from '@mysten/wallet-standard'
import { openPopupWindow } from '@/lib/background/services/popupWindow'
import {
  beginApproval,
  releaseApproval,
  setPendingAction,
} from '../approvalStorage'
import { waitForApproval } from '../approvalWait'

const log = createLogger()

/** Popup page and pending-action name for a connect approval. */
export const CONNECT_APPROVAL_ACTION = 'connect'

/** Result status the connect popup writes when the user approves. */
export const CONNECT_APPROVED_STATUS: ConnectApprovalResult['status'] =
  'connected'

/** The pending action the connect popup loads. */
export type PendingConnect = {
  action: typeof CONNECT_APPROVAL_ACTION
  timestamp: number
  windowId: number
  requestId: string
  chain: SuiChain
  dapp: DappRequestContext
}

/**
 * - `rejected`: the user rejected, or closed the popup without answering
 * - `busy`: another approval popup is open, so the user was not asked
 * - `failed`: the popup could not be shown, so the user was not asked
 * - `timeout`: the user did not answer in time
 */
export type ConnectAnswer =
  | 'approved'
  | 'rejected'
  | 'busy'
  | 'failed'
  | 'timeout'

// One open approval per origin and chain; repeat requests share its answer.
const openApprovals = new Map<string, Promise<ConnectAnswer>>()

// Opens the connect popup and resolves with the user's answer.
async function openConnectApproval(
  dapp: DappRequestContext,
  chain: SuiChain,
): Promise<ConnectAnswer> {
  if (!(await beginApproval())) return 'busy'

  let windowId: number | undefined
  try {
    windowId = await openPopupWindow(CONNECT_APPROVAL_ACTION)
  } finally {
    if (!windowId) releaseApproval()
  }
  if (!windowId) {
    log.warn('Failed to open connect approval popup')
    return 'failed'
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

  return new Promise<ConnectAnswer>((resolve) => {
    waitForApproval({
      windowId,
      requestId,
      onResult: (result) => {
        resolve(
          result.status === CONNECT_APPROVED_STATUS ? 'approved' : 'rejected',
        )
        return true
      },
      onAbandoned: (reason) =>
        resolve(reason === 'timeout' ? 'timeout' : 'rejected'),
    })
  })
}

/**
 * Asks the user whether the site may connect on this chain. Resolves
 * 'approved' only on an explicit approval in the connect popup.
 */
export function requestConnectApproval(
  dapp: DappRequestContext,
  chain: SuiChain,
): Promise<ConnectAnswer> {
  const key = `${dapp.origin}|${chain}`
  const open = openApprovals.get(key)
  if (open) return open

  const approval = openConnectApproval(dapp, chain)
    .catch((error) => {
      log.error('Connect approval failed', error)
      return 'failed' as const
    })
    .finally(() => {
      openApprovals.delete(key)
    })
  openApprovals.set(key, approval)
  return approval
}
