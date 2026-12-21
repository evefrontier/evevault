import { ZKEd25519Keypair } from '@evefrontier/wallet-core/crypto'
import {
  decrypt,
  encrypt,
  type HashedData,
  KeeperMessageTypes,
} from '@evevault/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createKeeperTestContext,
  setupKeeperSuite,
  TEST_PIN,
} from './keeperTestUtils'

// Count PIN key derivations. Each of these exports runs Argon2id exactly once
// (~100 ms on a fast desktop, several times that on low-end hardware), and the
// user waits on every run at vault creation and unlock. Wrapping the exports
// the keeper imports keeps this independent of node_modules layout.
const { argon2 } = vi.hoisted(() => ({ argon2: { calls: 0 } }))
vi.mock('@evevault/shared', async (importActual) => {
  const actual = await importActual<Record<string, unknown>>()
  const wrapped: Record<string, unknown> = { ...actual }
  for (const name of [
    'decrypt',
    'decryptAndKeepEncryptKey',
    'deriveAesKey',
    'deriveAesKeys',
    'encrypt',
    'encryptAndKeepKey',
  ]) {
    const fn = actual[name] as (...args: unknown[]) => unknown
    wrapped[name] = (...args: unknown[]) => {
      argon2.calls++
      return fn(...args)
    }
  }
  return wrapped
})

const ctx = createKeeperTestContext()
const { dispatch } = ctx
setupKeeperSuite(ctx)

beforeEach(() => {
  argon2.calls = 0
})

/** Rotating re-encrypts with the cached session key; the PIN must open it. */
async function expectSessionKeyMatchesPin() {
  argon2.calls = 0
  const rotated = await dispatch({ type: KeeperMessageTypes.ROTATE_KEYPAIR })
  expect(rotated.ok).toBe(true)
  // Rotation reuses the cached session key: no PIN derivation at all.
  expect(argon2.calls).toBe(0)
  const secret = await decrypt(rotated.hashedSecretKey as HashedData, TEST_PIN)
  expect(
    Array.from(
      ZKEd25519Keypair.fromSecretKey(secret).getPublicKey().toRawBytes(),
    ),
  ).toEqual(rotated.publicKeyBytes)
}

describe('Keeper PIN key derivation', () => {
  it('runs Argon2id once to create a vault, and its session key opens with the PIN', async () => {
    const resp = await dispatch({
      type: KeeperMessageTypes.CREATE_KEYPAIR,
      pin: TEST_PIN,
    })
    expect(resp.ok).toBe(true)
    expect(argon2.calls).toBe(1)

    await expectSessionKeyMatchesPin()
  })

  it('runs Argon2id once to unlock, and its session key opens with the PIN', async () => {
    const hashedSecretKey = await encrypt(
      ZKEd25519Keypair.generate().getSecretKey(),
      TEST_PIN,
    )
    argon2.calls = 0

    const resp = await dispatch({
      type: KeeperMessageTypes.UNLOCK_VAULT,
      hashedSecretKey,
      pin: TEST_PIN,
    })
    expect(resp.ok).toBe(true)
    expect(argon2.calls).toBe(1)

    await expectSessionKeyMatchesPin()
  })

  it('still rejects a wrong PIN', async () => {
    const hashedSecretKey = await encrypt(
      ZKEd25519Keypair.generate().getSecretKey(),
      TEST_PIN,
    )
    const resp = await dispatch({
      type: KeeperMessageTypes.UNLOCK_VAULT,
      hashedSecretKey,
      pin: '000000',
    })
    expect(resp.ok).toBe(false)
    const pub = await dispatch({ type: KeeperMessageTypes.GET_PUBLIC_KEY })
    expect(pub.error).toBe('LOCKED')
  })
})
