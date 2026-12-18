import { useSignPopupAuth } from '@evevault/shared/hooks'
import { useApprovalState } from '@evevault/shared/screens'
import { DappError, DappErrorCode } from '@evevault/shared/types'
import { createLogger } from '@evevault/shared/utils'
import { isAliasEnforcementError } from '@evevault/shared/wallet'
import { useEffect, useState } from 'react'
import { browser } from 'wxt/browser'

const log = createLogger()

/**
 * The shapes a popup may write as its result. `storeResult` stamps `windowId`
 * and `requestId` on top of these, so call sites never spell those out — and a
 * typo'd `status` or a missing field is now a compile error rather than a value
 * the background silently fails to recognize.
 */
export type PopupResultPayload =
  | { status: 'signed'; bytes: string; signature: string }
  | { status: 'signed'; zkSignature: string; preparationId: string }
  | {
      status: 'signed_and_executed'
      bytes: string
      signature: string
      digest: string
      effects: string
    }
  | { status: 'connected' }
  | { status: 'error'; error: string; code: DappErrorCode }
  | { status: 'rejected'; error: string }
  // Interim: the popup is submitting the signed transaction itself.
  | { status: 'submitting' }

/** Resolves true when the result was written, false when it was refused. */
export type StoreResult = (result: PopupResultPayload) => Promise<boolean>

type PendingParser<TPending> = (
  pendingAction: unknown,
) => TPending | Promise<TPending>

type UsePendingSignActionOptions<TPending> = {
  parsePending: PendingParser<TPending>
  missingError: string
  rejectError: string
  rejectFailureError: string
  rejectLogMessage: string
  getWindowId: (pending: TPending) => number
}

/** The code for a signing failure the popup reports to the dApp. */
export function signingErrorCode(error: unknown): DappErrorCode {
  if (error instanceof DappError) return error.code
  return isAliasEnforcementError(error)
    ? DappErrorCode.ALIAS_REQUIRED
    : DappErrorCode.INTERNAL_ERROR
}

function errorMessageFrom(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error occurred'
}

// Reads and parses the popup's pending action; rejects when there is none or
// it was opened for another popup window.
async function loadPendingAction<TPending>(
  parsePending: PendingParser<TPending>,
  missingError: string,
  getWindowId: (pending: TPending) => number,
): Promise<TPending> {
  const { pendingAction } = await browser.storage.local.get('pendingAction')
  if (!pendingAction) throw new Error(missingError)
  const pending = await parsePending(pendingAction)
  const { id } = await browser.windows.getCurrent()
  if (getWindowId(pending) !== id) throw new Error(missingError)
  return pending
}

// Writes the popup's result to storage, always stamping the windowId and the
// per-request id so the background can bind the result to the request that
// opened this popup.
async function writePopupResult<TPending extends { requestId?: string }>(
  result: PopupResultPayload,
  targetPending: TPending | null,
  getWindowId: (pending: TPending) => number,
): Promise<boolean> {
  if (!targetPending) return false

  const { requestId } = targetPending
  if (!requestId) {
    // The background drops any result whose requestId doesn't match the
    // request, so writing one without a requestId would leave the request
    // hanging forever with no error. Fail loud instead of failing silently.
    log.error('Refusing to store sign result: pending action has no requestId')
    return false
  }

  await browser.storage.local.set({
    transactionResult: {
      ...result,
      windowId: getWindowId(targetPending),
      requestId,
    },
  })
  return true
}

type UsePendingActionOptions<TPending> = Pick<
  UsePendingSignActionOptions<TPending>,
  'parsePending' | 'missingError' | 'getWindowId'
>

/**
 * Loads this popup's pending action and writes its result to storage, for
 * screens that keep their own approval state.
 */
export function usePendingAction<TPending extends { requestId?: string }>({
  parsePending,
  missingError,
  getWindowId,
}: UsePendingActionOptions<TPending>) {
  const [pending, setPending] = useState<TPending | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    loadPendingAction(parsePending, missingError, getWindowId)
      .then(setPending)
      .catch((err) => {
        setLoadError(errorMessageFrom(err))
      })
  }, [missingError, parsePending])

  // All result writers must go through here.
  const storeResult = (
    result: PopupResultPayload,
    targetPending = pending,
  ): Promise<boolean> => writePopupResult(result, targetPending, getWindowId)

  const storeErrorResult = (
    errorMessage: string,
    code: DappErrorCode,
    targetPending = pending,
  ): Promise<boolean> =>
    storeResult({ status: 'error', error: errorMessage, code }, targetPending)

  return { pending, loadError, storeResult, storeErrorResult }
}

export function usePendingSignAction<TPending extends { requestId?: string }>({
  parsePending,
  missingError,
  rejectError,
  rejectFailureError,
  rejectLogMessage,
  getWindowId,
}: UsePendingSignActionOptions<TPending>) {
  const { pending, loadError, storeResult, storeErrorResult } =
    usePendingAction({ parsePending, missingError, getWindowId })
  const auth = useSignPopupAuth()

  const approval = useApprovalState<PopupResultPayload>({
    onResult: (result) => storeResult(result),
    onClose: () => window.close(),
    lock: auth.lock,
    canReject: !!pending,
    rejectError,
    rejectFailureError,
    rejectLogMessage,
  })

  return {
    pending,
    ...approval,
    error: approval.error ?? loadError,
    auth,
    storeResult,
    storeErrorResult,
  }
}
