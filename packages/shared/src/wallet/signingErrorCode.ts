import { DappErrorCode, dappErrorCodeOf } from '#/types'
import { isAliasEnforcementError } from './aliasEnforcement'

/** The code for a signing failure the popup reports to the dApp. */
export function signingErrorCode(error: unknown): DappErrorCode {
  return dappErrorCodeOf(
    error,
    isAliasEnforcementError(error)
      ? DappErrorCode.ALIAS_REQUIRED
      : DappErrorCode.INTERNAL_ERROR,
  )
}
