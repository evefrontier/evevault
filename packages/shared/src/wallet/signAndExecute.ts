import type { SuiGrpcClient } from '@mysten/sui/grpc'
import type { SuiChain } from '@mysten/wallet-standard'
import { timedSuiRpc } from '#/telemetry/dependency'
import { recordCount, recordDuration } from '#/telemetry/record'
import { createLogger } from '#/utils/logger'
import { withZkLoginEpochRetry } from './zkEpochRetry'

const log = createLogger()

/** Thrown when the network accepts the submission but reports a failed transaction. */
export class TransactionFailedError extends Error {
  constructor() {
    super('Transaction failed')
    this.name = 'TransactionFailedError'
  }
}

type SignTransactionFn = (
  scope: 'TransactionData',
  bytes: Uint8Array,
) => Promise<{ bytes: string; signature: string }>

/**
 * Signs pre-built transaction bytes and submits them, returning the digest.
 *
 * Handles zkLogin proof expiry transparently: proofs are valid for at most one
 * epoch (see withZkLoginEpochRetry), so the fullnode may reject the signature
 * with a "zkLogin expired at epoch N" error. When that happens, the ephemeral
 * key is rotated (fresh nonce, fresh JWT, fresh proof) and the SAME txBytes
 * are re-signed and resubmitted — once. Rotation does not change the zkLogin
 * address, so bytes built before the retry stay valid. Any other error, or a
 * second expiry rejection, propagates to the caller.
 *
 * Throws TransactionFailedError when the chain executes the transaction but
 * reports it as failed, or when a successful response is missing a digest
 * (this is never retried).
 *
 * Records submission and Sui RPC telemetry unless `recordTelemetry` is false.
 */
export const signAndExecuteTransaction = async ({
  chain,
  suiClient,
  txBytes,
  sign,
  recordTelemetry = true,
}: {
  chain: SuiChain
  suiClient: SuiGrpcClient
  txBytes: Uint8Array
  sign: SignTransactionFn
  recordTelemetry?: boolean
}): Promise<string> => {
  // Set at submission, so signing and proof fetching are not timed.
  let submittedAt = 0
  // Signing failures (e.g. a locked vault) are not submission failures.
  let phase = 'sign' as 'sign' | 'execute'
  try {
    const digest = await withZkLoginEpochRetry(chain, async () => {
      phase = 'sign'
      const { signature } = await sign('TransactionData', txBytes)
      phase = 'execute'

      log.debug('Transaction signed', {
        bytesLength: txBytes.length,
        signatureLength: signature.length,
      })

      submittedAt = Date.now()
      const execute = () =>
        suiClient.core.executeTransaction({
          transaction: txBytes,
          signatures: [signature],
        })
      const result = await (recordTelemetry ? timedSuiRpc(execute) : execute())

      // @mysten/sui 2.x: discriminated union Transaction | FailedTransaction
      if ('$kind' in result && result.$kind === 'FailedTransaction') {
        throw new TransactionFailedError()
      }

      const digest = (result as { Transaction: { digest?: string | null } })
        .Transaction?.digest
      if (!digest) {
        throw new TransactionFailedError()
      }
      log.info('Transaction executed', { digest })
      return digest
    })
    if (recordTelemetry) {
      recordCount('vault_tx_submit_total', {
        source: 'wallet',
        outcome: 'success',
      })
      recordDuration(
        'vault_tx_confirm_seconds',
        { source: 'wallet' },
        Date.now() - submittedAt,
      )
    }
    return digest
  } catch (error) {
    if (recordTelemetry) {
      if (error instanceof TransactionFailedError) {
        recordCount('vault_tx_submit_total', {
          source: 'wallet',
          outcome: 'onchain_failure',
        })
      } else if (phase === 'execute') {
        recordCount('vault_tx_submit_total', {
          source: 'wallet',
          outcome: 'rpc_error',
        })
      }
    }
    throw error
  }
}
