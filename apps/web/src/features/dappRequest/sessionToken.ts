import { DAPP_SESSION_KEY_STORAGE_KEY } from '@evevault/shared/utils'
import { fromBase64, toBase64 } from '@mysten/sui/utils'
import type { SuiChain } from '@mysten/wallet-standard'
import { createJwtSession } from '@mysten/window-wallet-core'

// A random key made once per browser. It signs the session tokens sent to
// connected sites; the stored permission, not the token, decides what a site
// may ask for.
function getSessionKey(): Uint8Array {
  const stored = localStorage.getItem(DAPP_SESSION_KEY_STORAGE_KEY)
  if (stored) return fromBase64(stored)

  const key = crypto.getRandomValues(new Uint8Array(32))
  localStorage.setItem(DAPP_SESSION_KEY_STORAGE_KEY, toBase64(key))
  return key
}

// The token carries no authority, so it outlives the login rather than
// making a site look disconnected each time the login renews.
const SESSION_LIFETIME = '30d'

/** The connect reply's session token: the account, for the site's origin. */
export function createSessionToken({
  address,
  publicKey,
  chain,
  audience,
}: {
  address: string
  publicKey: string
  chain: SuiChain
  /** The connected site's origin. */
  audience: string
}): Promise<string> {
  return createJwtSession(
    { accounts: [{ address, publicKey, chains: [chain] }] },
    {
      secretKey: getSessionKey(),
      expirationTime: SESSION_LIFETIME,
      issuer: window.location.origin,
      audience,
    },
  )
}
