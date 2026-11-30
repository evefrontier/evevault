import { isRecord } from '@evevault/shared/utils'
import { browser } from 'wxt/browser'

// Removes the popup's pending state unless a newer request has replaced it.
export async function clearApprovalStateFor(requestId: string): Promise<void> {
  const { pendingAction } = await browser.storage.local.get('pendingAction')
  if (isRecord(pendingAction) && pendingAction.requestId !== requestId) return
  await browser.storage.local.remove(['pendingAction', 'transactionResult'])
}
