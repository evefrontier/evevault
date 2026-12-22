import { Transaction } from '@mysten/sui/transactions'
import { MIST_PER_SUI } from '@mysten/sui/utils'

/** Gas budgets above this, in MIST, need the user's acknowledgement. */
export const HIGH_GAS_BUDGET_MIST = MIST_PER_SUI

/**
 * The gas budget the dApp set on a serialized transaction, in SUI, when it is
 * above HIGH_GAS_BUDGET_MIST; null otherwise, including when the dApp set none
 * or the transaction can't be read. The budget caps what gas can cost the user.
 */
export function highGasBudgetSui(transaction: string): string | null {
  try {
    const budget = Transaction.from(transaction).getData().gasData.budget
    if (budget == null || BigInt(budget) <= HIGH_GAS_BUDGET_MIST) return null
    return (Number(BigInt(budget)) / Number(MIST_PER_SUI)).toLocaleString(
      'en-US',
      { maximumFractionDigits: 2 },
    )
  } catch {
    return null
  }
}
