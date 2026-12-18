import { ConnectApproval } from '@evevault/shared/screens'
import { usePendingAction } from '@/features/wallet/hooks'
import {
  CONNECT_APPROVAL_ACTION,
  type PendingConnect,
} from '@/lib/background/handlers/auth/connectApproval'

export function parsePendingConnect(pendingAction: unknown): PendingConnect {
  const pending = pendingAction as Partial<PendingConnect>
  if (pending.action !== CONNECT_APPROVAL_ACTION || !pending.dapp?.origin) {
    throw new Error('No pending connection request found')
  }
  return pending as PendingConnect
}

function ConnectRequest() {
  const { pending, loadError, storeResult } = usePendingAction({
    parsePending: parsePendingConnect,
    missingError: 'No pending connection request found',
    getWindowId: (pendingConnect) => pendingConnect.windowId,
  })

  return (
    <ConnectApproval
      request={pending}
      loadError={loadError}
      onResult={(result) => storeResult(result)}
      onClose={() => window.close()}
    />
  )
}

export default ConnectRequest
