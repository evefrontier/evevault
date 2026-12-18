export type SignAuth = {
  user: unknown
  ephemeralPublicKey: unknown
  maxEpoch: unknown
}

/** Throws when the signer is missing the user, key or epoch a signature needs. */
export function assertCanSign(auth: SignAuth, isLocalnet: boolean) {
  if (!auth.user) {
    throw new Error('No user found')
  }

  if (isLocalnet) return

  if (!auth.ephemeralPublicKey) {
    throw new Error('Ephemeral public key not found')
  }
  if (!auth.maxEpoch) {
    throw new Error('Max epoch is not set')
  }
}
