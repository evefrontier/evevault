import { rehydrateDeviceStore, useDeviceStore } from '@evevault/shared/stores'
import { isZkLoginSuiChain } from '@evevault/shared/types'
import { createLogger } from '@evevault/shared/utils'
import { Ed25519PublicKey } from '@mysten/sui/keypairs/ed25519'
import { generateNonce } from '@mysten/sui/zklogin'
import type { SuiChain } from '@mysten/wallet-standard'

const log = createLogger()

/**
 * The popup creates the vault and each chain's nonce, but this worker's store
 * may have hydrated from storage before that. Login handlers re-read it first:
 * their next setState would otherwise persist the stale copy over the popup's,
 * and the login would pay for an epoch fetch and a fresh nonce it does not
 * need. A failed re-read is logged and the login carries on with what it has.
 */
export async function refreshDeviceStoreFromStorage(): Promise<void> {
  try {
    await rehydrateDeviceStore()
  } catch (error) {
    log.warn('Could not re-read device store before login', error)
  }
}

/**
 * A stored nonce is reused only while its max epoch has not passed and it is
 * still bound to the keeper's current ephemeral key (recomputed from the
 * stored epoch and randomness). Returns null when the caller should
 * regenerate it.
 */
export function reusableStoredNonce(
  chain: SuiChain,
  keeperPublicKeyBytes: number[] | undefined,
): string | null {
  if (!isZkLoginSuiChain(chain)) return null
  const entry = useDeviceStore.getState().networkData[chain]
  if (
    !entry?.nonce ||
    !entry.maxEpoch ||
    !entry.jwtRandomness ||
    entry.maxEpochTimestampMs == null ||
    Date.now() >= entry.maxEpochTimestampMs
  ) {
    return null
  }
  if (!keeperPublicKeyBytes?.length) return entry.nonce
  try {
    const bound = generateNonce(
      new Ed25519PublicKey(new Uint8Array(keeperPublicKeyBytes)),
      Number(entry.maxEpoch),
      entry.jwtRandomness,
    )
    return bound === entry.nonce ? entry.nonce : null
  } catch {
    return null
  }
}
