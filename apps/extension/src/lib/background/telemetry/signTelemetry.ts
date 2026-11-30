import { WalletStandardMessageTypes } from '@evevault/shared'
import {
  recordCount,
  recordDuration,
  type SIGN_ACTIONS,
  type SIGN_OUTCOMES,
} from '@evevault/shared/telemetry'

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

/** Records a landed transaction and the time since the dApp asked for it. */
export function recordTxConfirmed(
  source: 'dapp' | 'sponsored',
  requestedAt: number,
) {
  recordCount('vault_tx_submit_total', { source, outcome: 'success' })
  recordDuration(
    'vault_tx_confirm_seconds',
    { source },
    Date.now() - requestedAt,
  )
}
