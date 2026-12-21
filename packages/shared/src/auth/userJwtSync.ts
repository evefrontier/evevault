import { decodeJwt } from 'jose'
import { type IdTokenClaims, User } from 'oidc-client-ts'
import type { OAuthTokenResponse } from '#/types/authTypes'
import { createLogger } from '#/utils/logger'
import { getZkLoginAddress } from './getZkLoginAddress'
import { storeJwt } from './storageService'
import { userToJwtResponse } from './userToJwtResponse'
import {
  cacheZkLoginIdentity,
  readCachedZkLoginIdentity,
} from './zkLoginIdentityCache'

const log = createLogger()

/**
 * Ensures `profile.sui_address` (and `salt`) exist by calling the zkLogin
 * address endpoint only when `sui_address` is missing on the user profile.
 */
export async function enrichUserWithZkLoginIfNeeded(user: User): Promise<User> {
  const idToken = user.id_token
  if (!idToken) {
    return user
  }

  const sui = user.profile?.sui_address
  const profile = user.profile as Record<string, unknown> | undefined
  const existingSalt = profile?.salt
  const existingPublicKey = profile?.sui_public_key
  // Require address, salt and public key — salt is stripped from
  // sessionStorage so a user loaded from storage may have sui_address but no
  // salt, and a renewed session has fresh claims without any of them.
  if (
    typeof sui === 'string' &&
    sui.trim() &&
    typeof existingSalt === 'string' &&
    existingSalt.trim() &&
    typeof existingPublicKey === 'string' &&
    existingPublicKey.trim()
  ) {
    return user
  }

  // Extension: rendering needs only the address and public key, cached in
  // session storage after the first lookup (see zkLoginIdentityCache). The
  // salt is not cached; signing fetches it through getUserForNetwork.
  const cached = await readCachedZkLoginIdentity(idToken)
  if (cached) {
    return withZkLoginProfile(user, idToken, cached)
  }

  const { salt, address, publicKey } = await getZkLoginAddress({
    jwt: idToken,
  })
  await cacheZkLoginIdentity(idToken, { address, publicKey })
  return withZkLoginProfile(user, idToken, { address, publicKey, salt })
}

function withZkLoginProfile(
  user: User,
  idToken: string,
  {
    address,
    publicKey,
    salt,
  }: { address: string; publicKey: string; salt?: string },
): User {
  const decodedJwt = decodeJwt(idToken) as IdTokenClaims
  return new User({
    ...user,
    profile: {
      ...(typeof user.profile === 'object' && user.profile !== null
        ? user.profile
        : {}),
      ...decodedJwt,
      sui_address: address,
      sui_public_key: publicKey,
      ...(salt ? { salt } : {}),
    } as User['profile'],
  })
}

/**
 * Looks up the zkLogin address for a freshly issued token and caches the
 * address and public key (not the salt) for the popup. Best effort: on failure
 * the popup makes the same request itself, as it did before.
 */
export async function primeZkLoginIdentity(idToken: string): Promise<void> {
  if (await readCachedZkLoginIdentity(idToken)) return
  try {
    const { address, publicKey } = await getZkLoginAddress({ jwt: idToken })
    await cacheZkLoginIdentity(idToken, { address, publicKey })
  } catch (error) {
    log.warn('Could not prefetch zkLogin identity; popup will retry', error)
  }
}

/** Mirrors the canonical OIDC `User` into persisted JWT storage. */
export async function syncPrimaryJwtFromUser(user: User): Promise<void> {
  const jwt = userToJwtResponse(user)
  if (!jwt?.refresh_token?.trim()) {
    log.warn(
      '[syncPrimaryJwtFromUser] no refresh token, skipping evevault:jwt mirror',
    )
    return
  }
  await storeJwt(jwt as OAuthTokenResponse)
}
