import type { SuiChain } from '@mysten/wallet-standard'
import { Text } from '#/components'
import { useSignPopupAuth } from '#/hooks/useSignPopupAuth'
import type { DappRequestContext } from '#/types'
import { createLogger, toErrorMessage } from '#/utils'
import { SignRequestView } from './SignRequestView'
import { type ReportResult, useApprovalState } from './useApprovalState'

const log = createLogger()

export type ConnectApprovalRequest = {
  chain: SuiChain
  dapp: DappRequestContext
}

export type ConnectApprovalResult = { status: 'connected' }

type ConnectApprovalProps = {
  /** Null while the request loads. */
  request: ConnectApprovalRequest | null
  loadError?: string | null
  onResult: ReportResult<ConnectApprovalResult>
  onClose: () => void
}

export function ConnectApproval({
  request,
  loadError = null,
  onResult,
  onClose,
}: ConnectApprovalProps) {
  const auth = useSignPopupAuth()
  const { loading, setLoading, error, setError, handleReject } =
    useApprovalState({
      onResult,
      onClose,
      lock: auth.lock,
      canReject: !!request,
      rejectError: 'Connection rejected by user',
      rejectFailureError: 'Failed to reject connection',
      rejectLogMessage: 'Failed to reject connection',
    })

  const handleApprove = async () => {
    if (!request) return
    try {
      setLoading(true)
      setError(null)
      if (await onResult({ status: 'connected' })) {
        onClose()
      } else {
        setError('Failed to record the approval. Please try again.')
      }
    } catch (err) {
      log.error('Connect approval failed', err)
      setError(toErrorMessage(err, 'Unknown error occurred'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <SignRequestView
      auth={auth}
      title="Connect to site"
      hasPending={!!request}
      loading={loading}
      error={error ?? loadError}
      loadingMessage="Loading connection request..."
      chain={request?.chain}
      requestKind="Connect"
      onApprove={handleApprove}
      onReject={handleReject}
    >
      {request && (
        <div className="w-[320px] max-w-[88vw] border border-(--matter-05) p-3 text-left">
          <Text size="small" color="grey-neutral">
            Site
          </Text>
          {/* The whole origin is shown, never truncated. */}
          <Text className="mt-1 break-all" data-testid="connect-origin">
            {request.dapp.origin}
          </Text>
          <Text size="small" color="grey-neutral" className="mt-3">
            This site will see your wallet address and can ask you to approve
            transactions and messages.
          </Text>
        </div>
      )}
    </SignRequestView>
  )
}
