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

/** Stores the action the approval popup will load. */
export function setPendingAction(pendingAction: unknown): Promise<void> {
  return serialize(() => browser.storage.local.set({ pendingAction }))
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
