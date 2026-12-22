import { useQueryClient } from '@tanstack/react-query'
import { recordCount, recordDuration, timedSuiRpc } from '#/telemetry'
import { DappError, DappErrorCode } from '#/types'
import { toErrorMessage } from '#/utils'
import { useWalletSigningContext } from '#/wallet'
import { parseExecResult } from './parseExecResult'
import { TransactionApprovalFlow } from './TransactionApprovalFlow'
import type { TransactionApprovalProps } from './useTransactionApproval'

export function ExecuteTransactionApproval(props: TransactionApprovalProps) {
  const { suiClient } = useWalletSigningContext()
  const queryClient = useQueryClient()

  return (
    <TransactionApprovalFlow
      {...props}
      title="Sign and Execute Transaction"
      onSign={async ({ bytes, signature, txb }, storeResult) => {
        // Lets the receiver tell a window closed mid-submission from one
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
          // The transaction may have reached the network before the error.
          throw new DappError(
            DappErrorCode.OUTCOME_UNKNOWN,
            toErrorMessage(error, 'Transaction submission failed'),
          )
        })

        let parsed: ReturnType<typeof parseExecResult>
        try {
          parsed = parseExecResult(execResult)
        } catch (error) {
          const failedOnChain = execResult.$kind === 'FailedTransaction'
          recordCount('vault_tx_submit_total', {
            source: 'dapp',
            outcome: failedOnChain ? 'onchain_failure' : 'rpc_error',
          })
          // A transaction that failed on chain ran; any other unreadable
          // result leaves the outcome unknown.
          if (failedOnChain) throw error
          throw new DappError(
            DappErrorCode.OUTCOME_UNKNOWN,
            toErrorMessage(error, 'Unreadable transaction result'),
          )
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
        }).catch(() => false)
        // A refused write (e.g. missing requestId) must surface as an error.
        // The transaction has already run, so the dApp must not retry it.
        if (!stored) {
          throw new DappError(
            DappErrorCode.OUTCOME_UNKNOWN,
            `Transaction ${digest} was submitted, but its result could not be recorded. Check it before retrying.`,
          )
        }

        // Don't await so close isn't delayed
        queryClient.invalidateQueries({ queryKey: ['coin-balance'] })
        queryClient.invalidateQueries({ queryKey: ['transactions'] })
      }}
    />
  )
}
