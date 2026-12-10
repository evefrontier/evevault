import {
  recordCount,
  recordDuration,
  timedSuiRpc,
} from '@evevault/shared/telemetry'
import { useWalletSigningContext } from '@evevault/shared/wallet'
import { useQueryClient } from '@tanstack/react-query'
import { parseExecResult } from './parseExecResult'
import { SignTransactionFlow } from './SignTransactionFlow'

function SignAndExecuteTransaction() {
  const { suiClient } = useWalletSigningContext()
  const queryClient = useQueryClient()

  return (
    <SignTransactionFlow
      title="Sign and Execute Transaction"
      onSign={async ({ bytes, signature, txb }, storeResult) => {
        // Lets the background tell a window closed mid-submission from one
        // closed without an answer.
        await storeResult({ status: 'submitting' })
        const submittedAt = Date.now()
        const execResult = await timedSuiRpc(() =>
          suiClient.executeTransaction({
            transaction: txb,
            signatures: [signature],
            include: { effects: true },
          }),
        ).catch((error: unknown) => {
          recordCount('vault_tx_submit_total', {
            source: 'dapp',
            outcome: 'rpc_error',
          })
          throw error
        })

        let parsed: ReturnType<typeof parseExecResult>
        try {
          parsed = parseExecResult(execResult)
        } catch (error) {
          recordCount('vault_tx_submit_total', {
            source: 'dapp',
            outcome:
              execResult.$kind === 'FailedTransaction'
                ? 'onchain_failure'
                : 'rpc_error',
          })
          throw error
        }
        const { digest, effects } = parsed
        recordCount('vault_tx_submit_total', {
          source: 'dapp',
          outcome: 'success',
        })
        recordDuration(
          'vault_tx_confirm_seconds',
          { source: 'dapp' },
          Date.now() - submittedAt,
        )

        const stored = await storeResult({
          status: 'signed_and_executed',
          bytes,
          signature,
          digest,
          effects,
        })
        // A refused write (e.g. missing requestId) must surface as an error.
        if (!stored) {
          throw new Error(
            'Failed to record the signing result. Please try again.',
          )
        }

        // Don't await so close isn't delayed
        queryClient.invalidateQueries({ queryKey: ['coin-balance'] })
        queryClient.invalidateQueries({ queryKey: ['transactions'] })
      }}
    />
  )
}

export default SignAndExecuteTransaction
