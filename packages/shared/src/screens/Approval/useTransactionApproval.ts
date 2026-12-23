import { useSignPopupAuth } from '#/hooks/useSignPopupAuth'
import type {
  DappErrorCode,
  DappRequestContext,
  ParsedTransactionWithDisplay,
} from '#/types'
import { createLogger } from '#/utils'
import { useWalletSigningContext } from '#/wallet'
import { prepareAndSignTransaction } from '#/wallet/prepareAndSignTransaction'
import { signingErrorCode } from '#/wallet/signingErrorCode'
import { type ReportResult, useApprovalState } from './useApprovalState'

const log = createLogger()

/** The transaction a site asked to sign, as the approval screen shows it. */
export type TransactionApprovalRequest = Pick<
  ParsedTransactionWithDisplay,
  'transaction' | 'displayValue' | 'reviewValue' | 'chain' | 'account'
> & { dapp?: DappRequestContext }

export type TransactionApprovalResult =
  | { status: 'signed'; bytes: string; signature: string }
  | {
      status: 'signed_and_executed'
      bytes: string
      signature: string
      digest: string
      effects: string
    }
  // Interim: the screen is submitting the signed transaction itself.
  | { status: 'submitting' }
  | { status: 'error'; error: string; code: DappErrorCode }

export type SignResult = Awaited<ReturnType<typeof prepareAndSignTransaction>>

export type TransactionApprovalProps = {
  /** Null while the request loads. */
  request: TransactionApprovalRequest | null
  loadError?: string | null
  onResult: ReportResult<TransactionApprovalResult>
  onClose: () => void
}

export function useTransactionApproval({
  request,
  loadError = null,
  onResult,
  onClose,
}: TransactionApprovalProps) {
  const { getSenderAddress, isLocalnet, sign, suiClient } =
    useWalletSigningContext()
  const auth = useSignPopupAuth()
  const {
    loading,
    setLoading,
    error,
    setError,
    handleReject,
    recoverIfLocked,
  } = useApprovalState<TransactionApprovalResult>({
    onResult,
    onClose,
    lock: auth.lock,
    canReject: !!request,
    rejectError: 'Transaction rejected by user',
    rejectFailureError: 'Failed to reject transaction',
    rejectLogMessage: 'Failed to reject transaction',
  })

  const withSigning = async (
    onSigned: (result: SignResult) => Promise<void>,
  ) => {
    if (!request) {
      log.error('No pending transaction found')
      return
    }
    try {
      setLoading(true)
      setError(null)
      const result = await prepareAndSignTransaction({
        pendingTransaction: request,
        auth,
        getSenderAddress,
        isLocalnet,
        sign,
        suiClient,
      })
      await onSigned(result)
      onClose()
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Unknown error occurred'
      if (await recoverIfLocked(errorMessage)) return
      log.error('Transaction signing failed', err)
      setError(errorMessage)
      await onResult({
        status: 'error',
        error: errorMessage,
        code: signingErrorCode(err),
      })
    } finally {
      setLoading(false)
    }
  }

  return {
    pendingTransaction: request,
    loading,
    error: error ?? loadError,
    auth,
    handleReject,
    withSigning,
    storeResult: onResult,
    suiClient,
  }
}
