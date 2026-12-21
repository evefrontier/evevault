import { browser } from '@wxt-dev/browser'
import { decodeJwt } from 'jose'
import { isExtension } from '#/utils/environment'
import { createLogger } from '#/utils/logger'
import { ZKLOGIN_IDENTITY_STORAGE_KEY as IDENTITY_STORAGE_KEY } from '#/utils/storageKeys'

const log = createLogger()

/** What the wallet shows for a login: the zkLogin address and public key. */
export type ZkLoginIdentity = { address: string; publicKey: string }

/**
 * The zkLogin address is a function of (iss, aud, sub, salt), and the salt is
 * fixed per subject, so the identity is keyed by the token's issuer, audience
 * and subject rather than by the token itself (which changes on every refresh).
 */
function identityKey(idToken: string): string | null {
  try {
    const { iss, aud, sub } = decodeJwt(idToken)
    const audience = Array.isArray(aud) ? aud.join(',') : aud
    return iss && audience && sub ? `${iss}|${audience}|${sub}` : null
  } catch {
    return null
  }
}

function extensionSessionStorage() {
  return isExtension() ? (browser?.storage?.session ?? null) : null
}

/**
 * Extension only. Opening the popup used to wait on GET /auth/zklogin every
 * time, because the salt is never persisted and the OIDC user lives in the
 * popup's own sessionStorage, which starts empty on each open. The popup only
 * needs the address and public key to render, so those are cached here; the
 * salt still is not stored anywhere and signing fetches it on demand
 * (getUserForNetwork), as before.
 *
 * chrome.storage.session is held in memory, cleared when the browser exits,
 * and readable only from extension pages and the service worker (not content
 * scripts). It already holds the OAuth access and refresh tokens, which are
 * far more sensitive than a public on-chain address.
 */
export async function readCachedZkLoginIdentity(
  idToken: string,
): Promise<ZkLoginIdentity | null> {
  const session = extensionSessionStorage()
  const key = identityKey(idToken)
  if (!session || !key) return null
  try {
    const stored = (await session.get(IDENTITY_STORAGE_KEY))[
      IDENTITY_STORAGE_KEY
    ] as Record<string, ZkLoginIdentity> | undefined
    const entry = stored?.[key]
    return typeof entry?.address === 'string' &&
      typeof entry?.publicKey === 'string'
      ? entry
      : null
  } catch (error) {
    log.warn('Failed to read cached zkLogin identity', error)
    return null
  }
}

export async function cacheZkLoginIdentity(
  idToken: string,
  identity: ZkLoginIdentity,
): Promise<void> {
  const session = extensionSessionStorage()
  const key = identityKey(idToken)
  if (!session || !key) return
  try {
    const stored = ((await session.get(IDENTITY_STORAGE_KEY))[
      IDENTITY_STORAGE_KEY
    ] ?? {}) as Record<string, ZkLoginIdentity>
    await session.set({
      [IDENTITY_STORAGE_KEY]: {
        ...stored,
        [key]: { address: identity.address, publicKey: identity.publicKey },
      },
    })
  } catch (error) {
    log.warn('Failed to cache zkLogin identity', error)
  }
}

/** Called wherever tokens are cleared: logout, vault reset, tenant switch. */
export async function clearCachedZkLoginIdentities(): Promise<void> {
  const session = extensionSessionStorage()
  if (!session) return
  try {
    await session.remove(IDENTITY_STORAGE_KEY)
  } catch (error) {
    log.warn('Failed to clear cached zkLogin identities', error)
  }
}
