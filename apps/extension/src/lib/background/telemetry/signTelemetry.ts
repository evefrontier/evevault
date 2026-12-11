import { WalletStandardMessageTypes } from '@evevault/shared'
import {
  recordCount,
  type SIGN_ACTIONS,
  type SIGN_OUTCOMES,
} from '@evevault/shared/telemetry'
import { takeStalePendingAction } from '@/lib/background/handlers/approvalStorage'

type SignAction = (typeof SIGN_ACTIONS)[number]
type SignOutcome = (typeof SIGN_OUTCOMES)[number]

/** Maps a Wallet Standard action to its telemetry label. */
export function signActionFor(action: string): SignAction {
  switch (action) {
    case WalletStandardMessageTypes.SIGN_PERSONAL_MESSAGE:
      return 'sign_message'
    case WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION:
      return 'sign_exec_tx'
    case WalletStandardMessageTypes.EVEFRONTIER_SIGN_SPONSORED_TRANSACTION:
      return 'sign_sponsored_tx'
    case 'connect':
      return 'connect'
    default:
      return 'sign_tx'
  }
}

/** Maps a popup result status to a sign outcome, or null for other statuses. */
export function signOutcomeFor(status: unknown): SignOutcome | null {
  switch (status) {
    case 'signed':
    case 'signed_and_executed':
      return 'approved'
    case 'rejected':
      return 'rejected'
    case 'error':
      return 'error'
    default:
      return null
  }
}

export function recordSignOutcome(action: SignAction, outcome: SignOutcome) {
  recordCount('vault_sign_requests_total', { action, outcome })
}

/** Records a request left open when the worker stopped as abandoned. */
export async function recordStaleApprovalAbandoned(): Promise<void> {
  const stale = await takeStalePendingAction()
  if (stale && typeof stale.action === 'string') {
    recordSignOutcome(signActionFor(stale.action), 'abandoned')
  }
}
