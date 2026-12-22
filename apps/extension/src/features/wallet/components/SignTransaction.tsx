import { TransactionApproval } from '@evevault/shared/screens'
import { usePendingTransaction } from '@/features/wallet/hooks'

function SignTransaction() {
  const { pending, loadError, storeResult } = usePendingTransaction()

  return (
    <TransactionApproval
      request={pending}
      loadError={loadError}
      onResult={(result) => storeResult(result)}
      onClose={() => window.close()}
    />
  )
}

export default SignTransaction
