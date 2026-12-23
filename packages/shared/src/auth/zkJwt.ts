import type { SuiChain } from '@mysten/wallet-standard'
import { decodeJwt } from 'jose'
import type { IdTokenClaims } from 'oidc-client-ts'
import {
  getZkLoginJwtForNetwork,
  storeZkLoginJwtForNetwork,
} from '#/auth/storageService'
import { decodeJwtSafely } from '#/auth/utils/jwtUtils'
import { vendJwt } from '#/auth/vendToken'
import { verifyIdTokenForTenant } from '#/auth/verifyJwt'
import { getCurrentTenantId } from '#/stores/tenantStore'
import type { JwtResponse } from '#/types/authTypes'
import { createLogger } from '#/utils/logger'

const log = createLogger()

type StoredZkLoginJwt = {
  expires_at: number
  id_token: string
}

const getStaleReuseReasons = ({
  isEpochValid,
  isJwtValid,
  nonceMatches,
}: {
  isEpochValid: boolean
  isJwtValid: boolean
  nonceMatches: boolean
}) =>
  [
    !isJwtValid ? 'jwt_expired' : null,
    !nonceMatches ? 'nonce_mismatch' : null,
    !isEpochValid ? 'epoch_expired_or_missing' : null,
  ].filter((reason): reason is string => reason !== null)

/**
 * Whether a stored vended token was issued for the same account (issuer and
 * subject) as the primary token. The nonce alone does not say so: it is bound
 * to the device's ephemeral key, which outlives a logout, and the extension
 * reuses it across logins.
 */
const isSameAccount = (
  stored: IdTokenClaims,
  primaryIdToken: string | undefined,
): boolean => {
  const primary = primaryIdToken
    ? decodeJwtSafely<IdTokenClaims>(primaryIdToken)
    : null
  return Boolean(
    stored.iss &&
      stored.sub &&
      stored.iss === primary?.iss &&
      stored.sub === primary?.sub,
  )
}

const getReusableStoredIdToken = ({
  chain,
  deviceNonce,
  isEpochValid,
  maxEpochTimestampMs,
  now,
  primaryIdToken,
  stored,
}: {
  chain: SuiChain
  deviceNonce: string
  isEpochValid: boolean
  maxEpochTimestampMs: number | null
  now: number
  primaryIdToken: string | undefined
  stored: StoredZkLoginJwt | null
}) => {
  if (!stored?.id_token) return null

  const decoded = decodeJwtSafely<IdTokenClaims>(stored.id_token)
  if (!decoded) {
    log.info('Re-vending zkLogin JWT due to decode failure', { chain })
    return null
  }

  const isJwtValid = now < stored.expires_at
  const nonceMatches = decoded.nonce === deviceNonce
  if (isJwtValid && nonceMatches && isEpochValid) {
    if (isSameAccount(decoded, primaryIdToken)) return stored.id_token
    log.info('Re-vending zkLogin JWT issued for another account', { chain })
    return null
  }

  log.info('Re-vending zkLogin JWT due to stale reuse candidate', {
    chain,
    reasons: getStaleReuseReasons({
      isEpochValid,
      isJwtValid,
      nonceMatches,
    }),
    maxEpochTimestampMs,
  })
  return null
}

/**
 * Returns a vended zkLogin JWT matching current device nonce, reusing stored token when valid,
 * issued for the primary token's account, and max epoch has not expired.
 */
export async function resolveVendedIdTokenForZkProof(
  chain: SuiChain,
  primaryJwt: JwtResponse,
  deviceNonce: string,
  maxEpochTimestampMs: number | null,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const stored = await getZkLoginJwtForNetwork(chain)
  const isEpochValid =
    maxEpochTimestampMs != null && Date.now() < maxEpochTimestampMs

  const reusableToken = getReusableStoredIdToken({
    chain,
    deviceNonce,
    isEpochValid,
    maxEpochTimestampMs,
    now,
    primaryIdToken: primaryJwt.id_token,
    stored,
  })
  if (reusableToken) return reusableToken

  const newIdToken = await vendJwt(primaryJwt.id_token as string, {
    nonce: deviceNonce,
  })
  await verifyIdTokenForTenant(newIdToken, getCurrentTenantId())
  const decodedNew = decodeJwt<IdTokenClaims>(newIdToken)
  const epochExpirySeconds =
    maxEpochTimestampMs != null ? Math.floor(maxEpochTimestampMs / 1000) : null
  const jwtExpirySeconds = decodedNew.exp ?? null
  const expiresAt =
    epochExpirySeconds != null && jwtExpirySeconds != null
      ? Math.min(epochExpirySeconds, jwtExpirySeconds)
      : (epochExpirySeconds ?? jwtExpirySeconds ?? now + 3600)
  const newJwt = {
    id_token: newIdToken,
    expires_at: expiresAt,
  }
  await storeZkLoginJwtForNetwork(newJwt, chain)
  return newIdToken
}
