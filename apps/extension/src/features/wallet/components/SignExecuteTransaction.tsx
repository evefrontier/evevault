import { ExecuteTransactionApproval } from '@evevault/shared/screens'
import { usePendingTransaction } from '@/features/wallet/hooks'

function SignAndExecuteTransaction() {
  const { pending, loadError, storeResult } = usePendingTransaction()

  return (
    <ExecuteTransactionApproval
      request={pending}
      loadError={loadError}
      onResult={(result) => storeResult(result)}
      onClose={() => window.close()}
    />
  )
}

export default SignAndExecuteTransaction
