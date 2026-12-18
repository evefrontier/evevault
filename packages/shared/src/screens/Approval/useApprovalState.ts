import { useState } from 'react'
import { isKeeperLockedError } from '#/types/messages'
import { createLogger } from '#/utils/logger'

const log = createLogger()

/** The result an approval screen reports when the user rejects. */
export type RejectedResult = { status: 'rejected'; error: string }

/** Resolves true when the result was recorded, false when it was refused. */
export type ReportResult<TResult> = (
  result: TResult | RejectedResult,
) => Promise<boolean>

type UseApprovalStateOptions<TResult> = {
  onResult: ReportResult<TResult>
  onClose: () => void
  lock: () => Promise<void>
  canReject: boolean
  rejectError: string
  rejectFailureError: string
  rejectLogMessage: string
}

/**
 * Loading, error, reject and locked-keeper recovery for an approval screen.
 * Results go out through `onResult`; `onClose` runs once a rejection is
 * recorded.
 */
export function useApprovalState<TResult>({
  onResult,
  onClose,
  lock,
  canReject,
  rejectError,
  rejectFailureError,
  rejectLogMessage,
}: UseApprovalStateOptions<TResult>) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // If a sign attempt reaches the keeper after its unlock window expired, flip
  // to the lock screen and keep the request pending instead of failing the
  // dApp. The same request continues to approval after unlock.
  // Returns true when the error was the recoverable locked-vault signal.
  const recoverIfLocked = async (errorMessage: string): Promise<boolean> => {
    if (!isKeeperLockedError(errorMessage)) return false
    log.info('Sign request hit locked keeper; showing unlock screen for retry')
    setError(null)
    await lock()
    return true
  }

  const handleReject = async () => {
    if (!canReject) return

    try {
      // Only close once the rejection is actually recorded; closing on a
      // refused write would leave the dApp request hanging with no response.
      if (await onResult({ status: 'rejected', error: rejectError })) {
        onClose()
      } else {
        setError(rejectFailureError)
      }
    } catch (err) {
      log.error(rejectLogMessage, err)
      setError(rejectFailureError)
    }
  }

  return {
    loading,
    setLoading,
    error,
    setError,
    handleReject,
    recoverIfLocked,
  }
}
