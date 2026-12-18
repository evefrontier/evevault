import { buildTransactionBytes } from '@evefrontier/wallet-core/crypto'
import type { ParsedTransactionWithDisplay } from '@evevault/shared/types'
import { assertCanSign, type SignAuth } from '@evevault/shared/wallet'
import type { SuiGrpcClient } from '@mysten/sui/grpc'
import { Transaction } from '@mysten/sui/transactions'

type SignTransactionData = (
  scope: 'TransactionData',
  msgBytes: Uint8Array,
) => Promise<{ bytes: string; signature: string }>

export async function prepareAndSignTransaction({
  pendingTransaction,
  auth,
  getSenderAddress,
  isLocalnet,
  sign,
  suiClient,
}: {
  pendingTransaction: ParsedTransactionWithDisplay
  auth: SignAuth
  getSenderAddress: () => Promise<string | null>
  isLocalnet: boolean
  sign: SignTransactionData
  suiClient: SuiGrpcClient
}) {
  assertCanSign(auth, isLocalnet)

  const { transaction } = pendingTransaction
  if (transaction === null) {
    throw new Error('Transaction could not be read for signing')
  }

  const senderAddress = await getSenderAddress()
  if (!senderAddress) {
    throw new Error(
      isLocalnet
        ? 'No localnet keypair loaded. Enter your private key in the network selector.'
        : 'User address not found',
    )
  }

  const txb = await buildTransactionBytes(
    Transaction.from(transaction),
    senderAddress,
    suiClient,
  )
  const { bytes, signature } = await sign('TransactionData', txb)

  return {
    txb,
    bytes,
    signature,
    windowId: pendingTransaction.windowId,
  }
}
