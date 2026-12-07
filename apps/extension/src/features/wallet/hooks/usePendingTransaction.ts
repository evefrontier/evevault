import type {
  ParsedTransactionWithDisplay,
  PendingTransaction,
} from '@evevault/shared/types'
import { parseTransactionBytes } from '@evevault/shared/utils'
import { usePendingSignAction } from './usePendingSignAction'

/** Shown in the approval popup when the transaction can't be restored for signing. */
export const UNREADABLE_TRANSACTION_BLOCKED =
  'Unable to complete signing: Eve Vault could not read this transaction.'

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

export function usePendingTransaction() {
  const pendingAction = usePendingSignAction({
    parsePending: parsePendingTransaction,
    missingError: 'No pending transaction found',
    rejectError: 'Transaction rejected by user',
    rejectFailureError: 'Failed to reject transaction',
    rejectLogMessage: 'Failed to reject transaction',
    getWindowId: (pending) => pending.windowId,
  })

  return {
    ...pendingAction,
    pendingTransaction: pendingAction.pending,
  }
}
