import { Text } from '@evevault/shared/components'
import { createLogger, toErrorMessage } from '@evevault/shared/utils'
import { usePendingSignAction } from '@/features/wallet/hooks'
import {
  CONNECT_APPROVAL_ACTION,
  CONNECT_APPROVED_STATUS,
  type PendingConnect,
} from '@/lib/background/handlers/auth/connectApproval'
import { SignRequestView } from './SignRequestView'

const log = createLogger()

export function parsePendingConnect(pendingAction: unknown): PendingConnect {
  const pending = pendingAction as Partial<PendingConnect>
  if (pending.action !== CONNECT_APPROVAL_ACTION || !pending.dapp?.origin) {
    throw new Error('No pending connection request found')
  }
  return pending as PendingConnect
}

function ConnectRequest() {
  const {
    pending,
    loading,
    setLoading,
    error,
    setError,
    auth,
    handleReject,
    storeResult,
  } = usePendingSignAction({
    parsePending: parsePendingConnect,
    missingError: 'No pending connection request found',
    rejectError: 'Connection rejected by user',
    rejectFailureError: 'Failed to reject connection',
    rejectLogMessage: 'Failed to reject connection',
    getWindowId: (pendingConnect) => pendingConnect.windowId,
  })

  const handleApprove = async () => {
    if (!pending) return
    try {
      setLoading(true)
      setError(null)
      if (await storeResult({ status: CONNECT_APPROVED_STATUS })) {
        window.close()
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
      hasPending={!!pending}
      loading={loading}
      error={error}
      loadingMessage="Loading connection request..."
      chain={pending?.chain}
      requestKind="Connect"
      onApprove={handleApprove}
      onReject={handleReject}
    >
      {pending && (
        <div className="w-[320px] max-w-[88vw] border border-(--matter-05) p-3 text-left">
          <Text size="small" color="grey-neutral">
            Site
          </Text>
          {/* The whole origin is shown, never truncated. */}
          <Text className="mt-1 break-all" data-testid="connect-origin">
            {pending.dapp.origin}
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

export default ConnectRequest
