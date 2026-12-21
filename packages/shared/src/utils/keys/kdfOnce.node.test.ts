import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decrypt, decryptAndKeepEncryptKey } from './decrypt'
import { encrypt, encryptAndKeepKey, encryptWithKey } from './encrypt'

// Count real Argon2id runs; each is the dominant cost of a PIN unlock.
const { argon2 } = vi.hoisted(() => ({ argon2: { calls: 0 } }))
vi.mock('hash-wasm', async (importActual) => {
  const actual = await importActual<typeof import('hash-wasm')>()
  return {
    ...actual,
    argon2id: (options: Parameters<typeof actual.argon2id>[0]) => {
      argon2.calls++
      return actual.argon2id(options)
    },
  }
})

const PIN = '123456'
const SECRET = 'vault secret'

beforeEach(() => {
  argon2.calls = 0
})

describe('single-derivation key helpers', () => {
  it('encryptAndKeepKey derives once and returns the key that encrypted', async () => {
    const { encrypted, key } = await encryptAndKeepKey(SECRET, PIN)
    expect(argon2.calls).toBe(1)
    expect(key.usages).toEqual(['encrypt'])
    expect(key.extractable).toBe(false)
    expect(await decrypt(encrypted, PIN)).toBe(SECRET)

    // The kept key re-encrypts under the same salt, still opened by the PIN.
    const again = await encryptWithKey('rotated', key, encrypted.salt)
    expect(await decrypt(again, PIN)).toBe('rotated')
  })

  it('decryptAndKeepEncryptKey derives once and yields a matching encrypt-only key', async () => {
    const encrypted = await encrypt(SECRET, PIN)
    argon2.calls = 0

    const { plaintext, encryptKey } = await decryptAndKeepEncryptKey(
      encrypted,
      PIN,
    )
    expect(argon2.calls).toBe(1)
    expect(plaintext).toBe(SECRET)
    expect(encryptKey.usages).toEqual(['encrypt'])
    expect(encryptKey.extractable).toBe(false)

    const reEncrypted = await encryptWithKey('next', encryptKey, encrypted.salt)
    expect(await decrypt(reEncrypted, PIN)).toBe('next')
  })

  it('decryptAndKeepEncryptKey rejects a wrong PIN', async () => {
    const encrypted = await encrypt(SECRET, PIN)
    await expect(
      decryptAndKeepEncryptKey(encrypted, '000000'),
    ).rejects.toThrow()
  })
})
