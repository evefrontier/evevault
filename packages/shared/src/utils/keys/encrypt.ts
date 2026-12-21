import { argon2id } from 'hash-wasm'
import { bytesToB64 } from '../base64'
import { AES_IV_LENGTH, ARGON2_PARAMS, KDF_SALT_LENGTH } from './constants'

const cryptoApi =
  typeof crypto !== 'undefined' ? crypto : (window as Window).crypto

/**
 * Derives a non-extractable AES-GCM key from a PIN and salt using Argon2id.
 * Argon2id is memory-hard, so each guess is expensive even on GPUs — the key
 * defense for a low-entropy PIN. The returned CryptoKey is an opaque handle.
 */
export async function deriveAesKey(
  pin: string,
  salt: Uint8Array<ArrayBuffer>,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  const [key] = await deriveAesKeys(pin, salt, [usage])
  return key
}

/**
 * Runs Argon2id once and imports the result as one non-extractable AES-GCM key
 * per entry in `usages`. A caller that needs the same PIN-derived key for two
 * purposes (vault unlock decrypts the stored key, then keeps an encrypt-only
 * session key) pays for one memory-hard derivation instead of two. The key
 * material, salt and Argon2id parameters are exactly those of deriveAesKey.
 */
export async function deriveAesKeys(
  pin: string,
  salt: Uint8Array<ArrayBuffer>,
  usages: KeyUsage[][],
): Promise<CryptoKey[]> {
  const rawKey = await argon2id({
    password: pin,
    salt,
    ...ARGON2_PARAMS,
    outputType: 'binary',
  })
  // Copy into a fresh ArrayBuffer-backed view so the type is BufferSource
  // (hash-wasm returns Uint8Array<ArrayBufferLike>).
  const keyBytes = new Uint8Array(rawKey)
  try {
    // importKey copies the bytes into the opaque CryptoKey, so once it resolves
    // we zero our copies to minimise how long raw key material lives in JS
    // memory (best-effort defense-in-depth).
    return await Promise.all(
      usages.map((usage) =>
        cryptoApi.subtle.importKey('raw', keyBytes, 'AES-GCM', false, usage),
      ),
    )
  } finally {
    keyBytes.fill(0)
    rawKey.fill(0)
  }
}

export async function encrypt(string: string, pin: string) {
  const { encrypted } = await encryptAndKeepKey(string, pin)
  return encrypted
}

/**
 * encrypt(), also returning the encrypt-only key it derived. The keeper caches
 * that key as the session key for later re-encryption, which would otherwise
 * need a second Argon2id run over the same PIN and salt.
 */
export async function encryptAndKeepKey(string: string, pin: string) {
  // Generate a random salt for Argon2id key derivation
  const salt = cryptoApi.getRandomValues(new Uint8Array(KDF_SALT_LENGTH))
  const aesKey = await deriveAesKey(pin, salt, ['encrypt'])
  const encrypted = await encryptWithKey(string, aesKey, bytesToB64(salt))
  return { encrypted, key: aesKey }
}

/**
 * Encrypts using a pre-derived CryptoKey, skipping the Argon2id step.
 * The original salt is preserved in the output so that decrypt(result, pin)
 * can re-derive the same key on next unlock.
 */
export async function encryptWithKey(
  string: string,
  key: CryptoKey,
  salt: string,
) {
  const iv = cryptoApi.getRandomValues(new Uint8Array(AES_IV_LENGTH))
  const encryptedData = await cryptoApi.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(string),
  )

  return {
    iv: bytesToB64(iv),
    data: bytesToB64(new Uint8Array(encryptedData)),
    salt,
  }
}
