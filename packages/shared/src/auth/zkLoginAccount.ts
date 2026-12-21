import type { IdTokenClaims } from 'oidc-client-ts'
import { clearAllZkLoginJwts, getJwt } from '#/auth/storageService'
import { decodeJwtSafely } from '#/auth/utils/jwtUtils'
import { zkProofService } from '#/services/vaultService'
import { createLogger } from '#/utils/logger'

const log = createLogger()

/** The account an id_token was issued for (issuer and subject), or null. */
function accountOf(idToken: string | undefined): string | null {
  const claims = idToken ? decodeJwtSafely<IdTokenClaims>(idToken) : null
  return claims?.iss && claims.sub ? `${claims.iss}|${claims.sub}` : null
}

/**
 * Call before storing a newly issued primary token at login.
 *
 * The per-network vended JWTs and the keeper's ZK proofs belong to the account
 * they were made for. The device nonce does not: it is bound to the ephemeral
 * key, which survives logout, and login reuses it while its epoch lasts. So a
 * nonce match cannot tell one account's derived state from another's. Keep
 * that state only when the previous primary token was issued for the same
 * account (a re-login after expiry keeps its proof); otherwise clear it, so a
 * different account never starts with the previous one's JWTs or proofs.
 *
 * Failures are logged and the login continues. A proof made for another
 * account cannot sign for this one (its address seed differs), so the worst
 * case is a failed transaction, never a signature for the wrong account.
 */
export async function resetZkLoginStateUnlessSameAccount(
  newIdToken: string,
): Promise<void> {
  let previousIdToken: string | undefined
  try {
    previousIdToken = (await getJwt())?.id_token
  } catch (error) {
    log.warn('Could not read the previous JWT before login', error)
  }
  const account = accountOf(newIdToken)
  if (account !== null && account === accountOf(previousIdToken)) return

  const results = await Promise.allSettled([
    clearAllZkLoginJwts(),
    zkProofService.clear(),
  ])
  for (const result of results) {
    if (result.status === 'rejected') {
      log.warn('Could not clear zkLogin state before login', result.reason)
    }
  }
}
