import { ZKEd25519Keypair } from '@evefrontier/wallet-core/crypto'
import {
  decrypt,
  decryptAndKeepEncryptKey,
  type HashedData,
} from '@evevault/shared'
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'
import type { BackgroundMessage } from '@/lib/background/types'
import {
  localnetState,
  setSessionKey,
  unlockVaultWithKeypair,
} from './keeperState'

export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error'
}

export function publicKeyBytes(keypair: ZKEd25519Keypair | null): number[] {
  return Array.from(keypair?.getPublicKey().toRawBytes() ?? [])
}

/**
 * Caches the encrypt-only key derived during vault creation as the session key
 * (for re-encrypting rotated keys without the PIN). The key comes from the
 * same Argon2id run that encrypted the vault secret.
 */
export function cacheSessionKey(
  encryptKey: CryptoKey,
  hashedSecretKey: HashedData,
): void {
  setSessionKey(encryptKey, hashedSecretKey.salt)
}

export async function restoreLocalnetKeyIfPresent(
  message: BackgroundMessage,
  pin: string,
): Promise<void> {
  /*
   * Older unlock paths may include an encrypted localnet key alongside the
   * zkLogin secret. Failure to restore it should not block the main vault
   * unlock because localnet is a dev-only capability.
   */
  const encLocalnet = (message as { encryptedLocalnetKey?: unknown })
    .encryptedLocalnetKey

  if (
    !encLocalnet ||
    typeof encLocalnet !== 'object' ||
    !('data' in encLocalnet)
  ) {
    return
  }

  try {
    const localnetPrivKey = await decrypt(encLocalnet as HashedData, pin)
    localnetState.localnetKey = Ed25519Keypair.fromSecretKey(localnetPrivKey)
  } catch {
    localnetState.localnetKey = null
  }
}

/**
 * Decrypts the vault secret and derives the encrypt-only session key from one
 * Argon2id run (previously two: one in decrypt, one for the session key, over
 * the same PIN and salt).
 */
export async function decryptVaultSecret(
  hashedSecretKey: HashedData,
  pin: string,
): Promise<{ secretKey: string; sessionKey: CryptoKey }> {
  const { plaintext, encryptKey } = await decryptAndKeepEncryptKey(
    hashedSecretKey,
    pin,
  )
  return { secretKey: plaintext, sessionKey: encryptKey }
}

export async function restoreUnlockedVault(
  message: BackgroundMessage,
  secretKey: string,
  sessionKey: CryptoKey,
  hashedSecretKey: HashedData,
  pin: string,
): Promise<void> {
  const keypair = ZKEd25519Keypair.fromSecretKey(secretKey)

  // Commit unlock state only after all required crypto setup has succeeded.
  setSessionKey(sessionKey, hashedSecretKey.salt)
  unlockVaultWithKeypair(keypair)
  await restoreLocalnetKeyIfPresent(message, pin)
}
