import { DappErrorCode, toDappErrorCode } from '@evevault/shared/types'
import { isRecord } from '@evevault/shared/utils'
import { type Browser, browser } from 'wxt/browser'
import { APPROVAL_TIMEOUT_MS, clearApprovalStateFor } from './approvalStorage'

/**
 * The code for a popup result that is not a success: `user_rejected` when the
 * player rejected, the popup's own code on an error, otherwise
 * `internal_error`.
 */
export function popupErrorCode(result: Record<string, unknown>): DappErrorCode {
  if (result.status === 'rejected') return DappErrorCode.USER_REJECTED
  if (result.status === 'error') return toDappErrorCode(result.code)
  return DappErrorCode.INTERNAL_ERROR
}

/** Sent to the dApp when the user closes the approval window without answering. */
export const APPROVAL_WINDOW_CLOSED_ERROR =
  'The approval window was closed without a response'

/**
 * Sent to the dApp when the window closed while the popup was submitting the
 * approved transaction, which may still execute.
 */
export const APPROVAL_WINDOW_CLOSED_WHILE_SUBMITTING_ERROR =
  'The approval window was closed while the transaction was being submitted. It may still execute; check before retrying.'

/**
 * Why a request ended without a final answer from the popup:
 * - `timeout`: no answer within APPROVAL_TIMEOUT_MS
 * - `closed`: the window closed without an answer
 * - `closed_while_submitting`: the window closed after the user approved,
 *   while the popup was submitting the transaction
 */
export type ApprovalAbandonReason =
  | 'timeout'
  | 'closed'
  | 'closed_while_submitting'

type StorageChanges = { [key: string]: Browser.storage.StorageChange }

export interface WaitForApprovalOptions {
  windowId: number
  requestId: string
  /**
   * Handles the popup's result for this request. Returns true when it settles
   * the request, or false to keep waiting.
   */
  onResult: (result: Record<string, unknown>) => boolean
  /** Called once when the popup closes without a result or the wait times out. */
  onAbandoned: (reason: ApprovalAbandonReason) => void
}

// The popup echoes the windowId and the requestId minted when it was opened,
// so a stale or forged result for a reused windowId can't settle the request.
function isResultForRequest(
  result: unknown,
  windowId: number,
  requestId: string,
): result is Record<string, unknown> {
  return (
    isRecord(result) &&
    result.windowId === windowId &&
    result.requestId === requestId
  )
}

/**
 * Waits for the approval popup to answer one request. The request ends when
 * `onResult` settles it, when the popup window closes without a result, or
 * after APPROVAL_TIMEOUT_MS. Either way its pending state is cleared.
 */
export function waitForApproval({
  windowId,
  requestId,
  onResult,
  onAbandoned,
}: WaitForApprovalOptions): void {
  let done = false

  const finish = () => {
    done = true
    clearTimeout(timeoutId)
    browser.storage.onChanged.removeListener(onStorageChanged)
    browser.windows?.onRemoved?.removeListener(onWindowRemoved)
    void clearApprovalStateFor(requestId)
  }

  const handleResult = (result: unknown): boolean => {
    if (done || !isResultForRequest(result, windowId, requestId)) return false
    if (!onResult(result)) return false
    finish()
    return true
  }

  const abandon = (reason: ApprovalAbandonReason) => {
    if (done) return
    finish()
    onAbandoned(reason)
  }

  function onStorageChanged(changes: StorageChanges) {
    handleResult(changes.transactionResult?.newValue)
  }

  // The popup stores its result and then closes itself, so a result may land
  // just before the close is seen. Read it before treating the close as
  // abandoned.
  function onWindowRemoved(removedWindowId: number) {
    if (done || removedWindowId !== windowId) return
    void browser.storage.local
      .get('transactionResult')
      .catch(() => ({}) as Record<string, unknown>)
      .then(({ transactionResult }) => {
        if (handleResult(transactionResult)) return
        const submitting =
          isResultForRequest(transactionResult, windowId, requestId) &&
          transactionResult.status === 'submitting'
        abandon(submitting ? 'closed_while_submitting' : 'closed')
      })
  }

  const timeoutId = setTimeout(() => abandon('timeout'), APPROVAL_TIMEOUT_MS)
  browser.storage.onChanged.addListener(onStorageChanged)
  browser.windows?.onRemoved?.addListener(onWindowRemoved)
}
