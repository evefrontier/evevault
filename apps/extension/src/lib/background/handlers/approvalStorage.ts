import { isRecord } from '@evevault/shared/utils'
import { browser } from 'wxt/browser'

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
