import type {
  ParsedTransactionWithDisplay,
  PendingTransaction,
} from '@evevault/shared/types'
import { parseTransactionBytes } from '@evevault/shared/utils'
import { usePendingAction } from './usePendingSignAction'

// Signs only what was reviewed: never falls back to the raw dApp value.
export async function parsePendingTransaction(
  pendingAction: unknown,
): Promise<ParsedTransactionWithDisplay> {
  const pending = pendingAction as Partial<PendingTransaction>
  if (!pending.transaction) {
    throw new Error('No transaction found')
  }

  const parsedTx = await parseTransactionBytes(pending.transaction)
  return {
    ...(pendingAction as PendingTransaction),
    transaction: parsedTx.transactionForSigning ?? null,
    displayValue: parsedTx.displayValue,
    ...(parsedTx.reviewValue !== undefined && {
      reviewValue: parsedTx.reviewValue,
    }),
  }
}

/** Loads this popup's pending transaction and writes its result to storage. */
export function usePendingTransaction() {
  return usePendingAction({
    parsePending: parsePendingTransaction,
    missingError: 'No pending transaction found',
    getWindowId: (pending) => pending.windowId,
  })
}
