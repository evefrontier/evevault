import type { HashedData } from '#/types/stores'
import { b64ToBytes } from '../base64'
import { deriveAesKey, deriveAesKeys } from './encrypt'

const cryptoApi =
  typeof crypto !== 'undefined' ? crypto : (window as Window).crypto

async function decryptWithKey(encryptedKey: HashedData, aesKey: CryptoKey) {
  const iv = b64ToBytes(encryptedKey.iv)
  const encryptedData = b64ToBytes(encryptedKey.data)

  const decryptedData = await cryptoApi.subtle.decrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    encryptedData,
  )

  return new TextDecoder().decode(decryptedData)
}

export async function decrypt(encryptedKey: HashedData, pin: string) {
  const salt = b64ToBytes(encryptedKey.salt)
  const aesKey = await deriveAesKey(pin, salt, ['decrypt'])
  return decryptWithKey(encryptedKey, aesKey)
}

/**
 * decrypt(), also returning an encrypt-only key derived from the same PIN and
 * salt, from a single Argon2id run. The keeper caches that key as its session
 * key, so unlocking costs one memory-hard derivation instead of two.
 */
export async function decryptAndKeepEncryptKey(
  encryptedKey: HashedData,
  pin: string,
): Promise<{ plaintext: string; encryptKey: CryptoKey }> {
  const salt = b64ToBytes(encryptedKey.salt)
  const [decryptKey, encryptKey] = await deriveAesKeys(pin, salt, [
    ['decrypt'],
    ['encrypt'],
  ])
  const plaintext = await decryptWithKey(encryptedKey, decryptKey)
  return { plaintext, encryptKey }
}
