import { isRecord } from '@evevault/shared/utils'
import { browser } from 'wxt/browser'

/** How long an approval popup waits for the user before the request is abandoned. */
export const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000

let queue: Promise<unknown> = Promise.resolve()

// Runs pending-state changes one at a time, so a cleanup's check and remove
// can't interleave with another request's write.
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task)
  queue = run.catch(() => undefined)
  return run
}

/** Sent to the dApp when it asks for an approval while another is open. */
export const APPROVAL_ALREADY_OPEN_ERROR =
  'Another approval request is already open in EVE Vault. Answer or close it, then try again.'

// True between a request claiming the approval slot and its pending action
// being stored.
let opening = false

async function isWindowOpen(windowId: unknown): Promise<boolean> {
  if (typeof windowId !== 'number') return false
  return browser.windows.get(windowId).then(
    () => true,
    () => false,
  )
}

/**
 * Claims the single approval slot for a new request. Resolves false when
 * another request is opening its popup, or has one open that hasn't timed out.
 * A claim ends with setPendingAction or releaseApproval.
 */
export function beginApproval(now = Date.now()): Promise<boolean> {
  return serialize(async () => {
    if (opening) return false
    const { pendingAction } = await browser.storage.local.get('pendingAction')
    if (
      isRecord(pendingAction) &&
      typeof pendingAction.timestamp === 'number' &&
      now - pendingAction.timestamp < APPROVAL_TIMEOUT_MS &&
      (await isWindowOpen(pendingAction.windowId))
    ) {
      return false
    }
    opening = true
    return true
  })
}

/** Gives up a claim made with beginApproval whose popup never opened. */
export function releaseApproval(): void {
  opening = false
}

/** Stores the action the approval popup will load. */
export function setPendingAction(pendingAction: unknown): Promise<void> {
  return serialize(async () => {
    await browser.storage.local.set({ pendingAction })
    opening = false
  })
}

// Removes the popup's pending state unless a newer request has replaced it.
export function clearApprovalStateFor(requestId: string): Promise<void> {
  return serialize(async () => {
    const { pendingAction } = await browser.storage.local.get('pendingAction')
    if (isRecord(pendingAction) && pendingAction.requestId !== requestId) return
    await browser.storage.local.remove(['pendingAction', 'transactionResult'])
  })
}

// Removes and returns a pending action older than the approval timeout. Its
// timer was lost if the worker stopped while the request was open.
export function takeStalePendingAction(
  now = Date.now(),
): Promise<Record<string, unknown> | null> {
  return serialize(async () => {
    const { pendingAction } = await browser.storage.local.get('pendingAction')
    if (
      !isRecord(pendingAction) ||
      typeof pendingAction.timestamp !== 'number' ||
      now - pendingAction.timestamp < APPROVAL_TIMEOUT_MS
    ) {
      return null
    }
    await browser.storage.local.remove(['pendingAction', 'transactionResult'])
    return pendingAction
  })
}
