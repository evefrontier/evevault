import {
  ZKEd25519Keypair,
  type ZKProofData,
} from '@evefrontier/wallet-core/crypto'
import {
  decrypt,
  encrypt,
  type HashedData,
  KEEPER_EPH_SIGN_LOCKED_ERROR,
  KeeperMessageTypes,
} from '@evevault/shared'
import type { ZkProofResponse } from '@evevault/shared/types'
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'
import {
  SUI_DEVNET_CHAIN,
  SUI_MAINNET_CHAIN,
  SUI_TESTNET_CHAIN,
  type SuiChain,
} from '@mysten/wallet-standard'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createKeeperTestContext,
  setupKeeperSuite,
  TEST_PIN,
} from './keeperTestUtils'

const {
  mockEncrypt,
  mockEncryptAndKeepKey,
  mockEncryptWithKey,
  mockApplyZKProof,
  mockSignTransaction,
  mockSignPersonalMessage,
} = vi.hoisted(() => ({
  mockEncrypt: vi.fn(),
  mockEncryptAndKeepKey: vi.fn(),
  mockEncryptWithKey: vi.fn(),
  mockApplyZKProof: vi.fn(),
  mockSignTransaction: vi.fn(),
  mockSignPersonalMessage: vi.fn(),
}))

// Mock only the exports that need per-test control. Everything else uses real
// crypto.
vi.mock('@evevault/shared', async (importActual) => {
  const actual = await importActual<typeof import('@evevault/shared')>()
  return {
    ...actual,
    encrypt: mockEncrypt,
    encryptAndKeepKey: mockEncryptAndKeepKey,
    encryptWithKey: mockEncryptWithKey,
  }
})

// Patch keypair prototypes so every instance the keeper creates internally
// (via fromSecretKey/generate) routes through our mocks — the test never holds
// a reference to those instances, so there's no other intercept point. Each
// patch runs once when the module loads; vi.clearAllMocks() resets call history
// between tests but does not undo the prototype assignments.
// ZKEd25519Keypair — used for the main vault ephemeral key.
vi.mock('@evefrontier/wallet-core/crypto', async (importActual) => {
  const actual =
    await importActual<typeof import('@evefrontier/wallet-core/crypto')>()
  actual.ZKEd25519Keypair.prototype.applyZKProof = mockApplyZKProof
  actual.ZKEd25519Keypair.prototype.signTransaction = mockSignTransaction
  actual.ZKEd25519Keypair.prototype.signPersonalMessage =
    mockSignPersonalMessage
  return actual
})
// Ed25519Keypair — used for the localnet key (no zkLogin, plain signing).
vi.mock('@mysten/sui/keypairs/ed25519', async (importActual) => {
  const actual =
    await importActual<typeof import('@mysten/sui/keypairs/ed25519')>()
  actual.Ed25519Keypair.prototype.signTransaction = mockSignTransaction
  actual.Ed25519Keypair.prototype.signPersonalMessage = mockSignPersonalMessage
  return actual
})

// ── keeper loader ─────────────────────────────────────────────────────────────

const ctx = createKeeperTestContext()
const { dispatch, rawDispatch, unlockVault } = ctx
setupKeeperSuite(ctx)

const TEST_ZK_PROOF_DATA: ZKProofData = {
  maxEpoch: 100,
  partialZkLoginSignature: undefined,
  userSalt: 'test-salt',
  keyClaimName: 'sub',
  keyClaimValue: 'test-sub',
  aud: 'test-aud',
}

beforeEach(async () => {
  const actual =
    await vi.importActual<typeof import('@evevault/shared')>('@evevault/shared')
  mockEncrypt.mockImplementation(actual.encrypt)
  mockEncryptAndKeepKey.mockImplementation(actual.encryptAndKeepKey)
})

// ── CREATE_KEYPAIR rollback ──────────────────────────────────────────────────

describe('Keeper CREATE_KEYPAIR rollback', () => {
  it('leaves the vault locked when key encryption fails', async () => {
    mockEncryptAndKeepKey.mockRejectedValueOnce(new Error('encrypt failed'))

    const resp = await dispatch({
      type: KeeperMessageTypes.CREATE_KEYPAIR,
      pin: TEST_PIN,
    })
    expect(resp.ok).toBe(false)
    expect(resp.error).toBe('encrypt failed')

    const pubResp = await dispatch({ type: KeeperMessageTypes.GET_PUBLIC_KEY })
    expect(pubResp.error).toBe('LOCKED')
  })
})

// ── ROTATE_KEYPAIR ────────────────────────────────────────────────────────────

describe('Keeper ROTATE_KEYPAIR handler', () => {
  beforeEach(async () => {
    // Restore encryptWithKey to the real implementation for happy-path tests.
    const actual =
      await vi.importActual<typeof import('@evevault/shared')>(
        '@evevault/shared',
      )
    mockEncryptWithKey.mockImplementation(actual.encryptWithKey)
  })

  it('generates a new keypair and encrypts it using the cached session key', async () => {
    const { keypair: original } = await unlockVault()

    const rotateResp = await dispatch({
      type: KeeperMessageTypes.ROTATE_KEYPAIR,
    })

    expect(rotateResp.ok).toBe(true)
    expect(rotateResp.hashedSecretKey).toMatchObject({
      iv: expect.any(String),
      data: expect.any(String),
      salt: expect.any(String),
    })
    expect(rotateResp.publicKeyBytes).toEqual(expect.any(Array))

    // Public key must have changed
    const pkResp = await dispatch({ type: KeeperMessageTypes.GET_PUBLIC_KEY })
    const newAddress = Buffer.from(
      new Uint8Array(pkResp.publicKeyBytes as number[]),
    ).toString('hex')
    expect(newAddress).not.toBe(
      Buffer.from(original.getPublicKey().toRawBytes()).toString('hex'),
    )
  })

  it('only swaps the in-memory key after encryption succeeds', async () => {
    await unlockVault()

    // Capture the original public key bytes before the failed rotation
    const beforeResp = await dispatch({
      type: KeeperMessageTypes.GET_PUBLIC_KEY,
    })
    const originalPkBytes = beforeResp.publicKeyBytes as number[]

    // Make the next encryptWithKey call fail
    mockEncryptWithKey.mockRejectedValueOnce(new Error('encrypt failed'))

    const rotateResp = await dispatch({
      type: KeeperMessageTypes.ROTATE_KEYPAIR,
    })
    expect(rotateResp.ok).toBe(false)
    expect(rotateResp.error).toBe('encrypt failed')

    // The in-memory key must be unchanged — GET_PUBLIC_KEY returns the original key
    const afterResp = await dispatch({
      type: KeeperMessageTypes.GET_PUBLIC_KEY,
    })
    expect(afterResp.publicKeyBytes).toEqual(originalPkBytes)
  })

  it('does not install the new key when the vault locks during encryption', async () => {
    await unlockVault()
    const actual =
      await vi.importActual<typeof import('@evevault/shared')>(
        '@evevault/shared',
      )
    mockEncryptWithKey.mockImplementationOnce(async (...args) => {
      await dispatch({ type: KeeperMessageTypes.CLEAR_EPHKEY })
      return actual.encryptWithKey(
        ...(args as Parameters<typeof actual.encryptWithKey>),
      )
    })

    const rotateResp = await dispatch({
      type: KeeperMessageTypes.ROTATE_KEYPAIR,
    })

    expect(rotateResp.ok).toBe(false)
    expect(rotateResp.error).toBe(
      'Vault must be unlocked again before rotating keypair',
    )
    const after = await dispatch({ type: KeeperMessageTypes.GET_PUBLIC_KEY })
    expect(after.error).toBe('LOCKED')
  })

  it('returns an unlock-required error when the vault is locked', async () => {
    // Vault is already cleared (afterEach ensures this), so no unlockVault call
    const resp = await dispatch({ type: KeeperMessageTypes.ROTATE_KEYPAIR })

    expect(resp.ok).toBe(false)
    expect(resp.error).toBe(
      'Vault must be unlocked again before rotating keypair',
    )
  })

  it('does not extend the vault expiry after a successful rotation', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const T0 = 1_000_000_000_000
    vi.setSystemTime(T0)

    await unlockVault() // _vaultUnlockExpiry = T0 + 10 min

    // Advance 9 minutes and rotate — expiry stays at T0 + 10 min
    vi.setSystemTime(T0 + 9 * 60 * 1000)
    const rotResp = await dispatch({ type: KeeperMessageTypes.ROTATE_KEYPAIR })
    expect(rotResp.ok).toBe(true)

    // Past the original expiry (T0 + 10min): vault locks despite recent rotation
    vi.setSystemTime(T0 + 10 * 60 * 1000 + 1000)
    const nowLocked = await dispatch({
      type: KeeperMessageTypes.GET_PUBLIC_KEY,
    })
    expect(nowLocked.error).toBe('LOCKED')
  })
})

// ── EPH_SIGN ──────────────────────────────────────────────────────────────────

describe('Keeper EPH_SIGN handler', () => {
  beforeEach(async () => {
    await unlockVault()
    mockSignTransaction.mockResolvedValue({
      bytes: 'signed-bytes',
      signature: 'user-signature',
    })
    mockSignPersonalMessage.mockResolvedValue({
      bytes: 'signed-bytes',
      signature: 'user-signature',
    })
  })

  it('returns LOCKED when the vault is locked', async () => {
    // Lock first, then attempt to sign
    await dispatch({ type: KeeperMessageTypes.CLEAR_EPHKEY })

    const resp = await dispatch({
      type: KeeperMessageTypes.EPH_SIGN,
      msgBytes: [1],
    })

    expect(resp.error).toBe(KEEPER_EPH_SIGN_LOCKED_ERROR)
  })

  it('returns no signature when the vault locks while signing', async () => {
    mockSignTransaction.mockImplementationOnce(async () => {
      await dispatch({ type: KeeperMessageTypes.CLEAR_EPHKEY })
      return { bytes: 'signed-bytes', signature: 'user-signature' }
    })

    const resp = await dispatch({
      type: KeeperMessageTypes.EPH_SIGN,
      msgBytes: [1, 2, 3],
      scope: 'TransactionData',
      zkProofData: TEST_ZK_PROOF_DATA,
    })

    expect(resp.error).toBe(KEEPER_EPH_SIGN_LOCKED_ERROR)
    expect(resp.userSignature).toBeUndefined()
  })

  it('returns no signature when the vault locks and unlocks again while signing', async () => {
    mockSignTransaction.mockImplementationOnce(async () => {
      await dispatch({ type: KeeperMessageTypes.CLEAR_EPHKEY })
      await unlockVault()
      return { bytes: 'signed-bytes', signature: 'user-signature' }
    })

    const resp = await dispatch({
      type: KeeperMessageTypes.EPH_SIGN,
      msgBytes: [1, 2, 3],
      scope: 'TransactionData',
      zkProofData: TEST_ZK_PROOF_DATA,
    })

    expect(resp.error).toBe(KEEPER_EPH_SIGN_LOCKED_ERROR)
    expect(resp.userSignature).toBeUndefined()
  })

  it('returns the signature when the key is rotated while signing', async () => {
    const actual =
      await vi.importActual<typeof import('@evevault/shared')>(
        '@evevault/shared',
      )
    mockEncryptWithKey.mockImplementation(actual.encryptWithKey)
    mockSignTransaction.mockImplementationOnce(async () => {
      await dispatch({ type: KeeperMessageTypes.ROTATE_KEYPAIR })
      return { bytes: 'signed-bytes', signature: 'user-signature' }
    })

    const resp = await dispatch({
      type: KeeperMessageTypes.EPH_SIGN,
      msgBytes: [1, 2, 3],
      scope: 'TransactionData',
      zkProofData: TEST_ZK_PROOF_DATA,
    })

    expect(resp.ok).toBe(true)
    expect(resp.userSignature).toBe('user-signature')
  })

  it('converts msgBytes to Uint8Array and calls signTransaction for TransactionData scope', async () => {
    const resp = await dispatch({
      type: KeeperMessageTypes.EPH_SIGN,
      msgBytes: [1, 2, 3],
      scope: 'TransactionData',
      zkProofData: TEST_ZK_PROOF_DATA,
    })

    expect(resp.ok).toBe(true)
    expect(resp.bytes).toBe('signed-bytes')
    expect(resp.userSignature).toBe('user-signature')

    expect(mockSignTransaction).toHaveBeenCalledOnce()
    expect(mockSignTransaction).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]))
    expect(mockSignPersonalMessage).not.toHaveBeenCalled()
  })

  it('calls signPersonalMessage for non-TransactionData scope', async () => {
    const resp = await dispatch({
      type: KeeperMessageTypes.EPH_SIGN,
      msgBytes: [1, 2, 3],
      scope: 'PersonalMessage',
      zkProofData: TEST_ZK_PROOF_DATA,
    })

    expect(resp.ok).toBe(true)
    expect(mockSignPersonalMessage).toHaveBeenCalledOnce()
    expect(mockSignPersonalMessage).toHaveBeenCalledWith(
      new Uint8Array([1, 2, 3]),
    )
    expect(mockSignTransaction).not.toHaveBeenCalled()
  })

  it('returns an error when signing throws', async () => {
    mockSignTransaction.mockRejectedValue(new Error('sign failed'))

    const resp = await dispatch({
      type: KeeperMessageTypes.EPH_SIGN,
      msgBytes: [1, 2, 3],
      scope: 'TransactionData',
      zkProofData: TEST_ZK_PROOF_DATA,
    })

    expect(resp.ok).toBe(false)
    expect(resp.error).toBe('sign failed')
  })

  it('returns an error when zkProofData is missing', async () => {
    const resp = await dispatch({
      type: KeeperMessageTypes.EPH_SIGN,
      msgBytes: [1, 2, 3],
      scope: 'TransactionData',
    })

    expect(resp.ok).toBe(false)
    expect(resp.error).toBe('[KEEPER_EPH_SIGN] zkProofData is required')
  })

  it('returns false without responding for non-KEEPER targets', () => {
    const { returnValue, sendResponse } = rawDispatch({
      target: 'OTHER',
      type: KeeperMessageTypes.EPH_SIGN,
    })

    expect(returnValue).toBe(false)
    expect(sendResponse).not.toHaveBeenCalled()
  })
})

// ── zkProof handlers ──────────────────────────────────────────────────────────

describe('Keeper zkProof handlers', () => {
  const proof = {
    data: { proofPoints: { a: [], b: [], c: [] } },
    error: undefined,
  } as unknown as ZkProofResponse

  beforeEach(async () => {
    await unlockVault()
  })

  it('SET_ZKPROOF rejects when the vault is locked', async () => {
    await dispatch({ type: KeeperMessageTypes.CLEAR_EPHKEY })

    const resp = await dispatch({
      type: KeeperMessageTypes.SET_ZKPROOF,
      chain: SUI_TESTNET_CHAIN,
      zkProof: proof,
    })

    expect(resp.error).toBe(
      '[KEEPER_SET_ZKPROOF] No ephemeral key found, vault LOCKED',
    )
  })

  it('SET_ZKPROOF rejects after the unlock window elapses', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 11 * 60 * 1000)

    const resp = await dispatch({
      type: KeeperMessageTypes.SET_ZKPROOF,
      chain: SUI_TESTNET_CHAIN,
      zkProof: proof,
    })

    expect(resp.error).toBe(
      '[KEEPER_SET_ZKPROOF] No ephemeral key found, vault LOCKED',
    )
  })

  it('SET_ZKPROOF rejects when chain is missing', async () => {
    const resp = await dispatch({
      type: KeeperMessageTypes.SET_ZKPROOF,
      zkProof: proof,
    })

    expect(resp.error).toBe('Chain is required')
  })

  it('SET_ZKPROOF stores proof per chain and GET_ZKPROOF retrieves it', async () => {
    const setResp = await dispatch({
      type: KeeperMessageTypes.SET_ZKPROOF,
      chain: SUI_TESTNET_CHAIN as SuiChain,
      zkProof: proof,
    })
    expect(setResp.ok).toBe(true)

    const getResp = await dispatch({
      type: KeeperMessageTypes.GET_ZKPROOF,
      chain: SUI_TESTNET_CHAIN as SuiChain,
    })
    expect(getResp.ok).toBe(true)
    expect(getResp.zkProof).toEqual(proof)

    // Other chains unaffected
    const devResp = await dispatch({
      type: KeeperMessageTypes.GET_ZKPROOF,
      chain: SUI_DEVNET_CHAIN as SuiChain,
    })
    expect(devResp.zkProof).toBeNull()
  })

  it('GET_ZKPROOF rejects when the vault is locked', async () => {
    await dispatch({ type: KeeperMessageTypes.CLEAR_EPHKEY })

    const resp = await dispatch({
      type: KeeperMessageTypes.GET_ZKPROOF,
      chain: SUI_TESTNET_CHAIN as SuiChain,
    })

    expect(resp.error).toBe('LOCKED')
  })

  it('GET_ZKPROOF rejects after the unlock window elapses', async () => {
    await dispatch({
      type: KeeperMessageTypes.SET_ZKPROOF,
      chain: SUI_TESTNET_CHAIN as SuiChain,
      zkProof: proof,
    })

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 11 * 60 * 1000)

    const resp = await dispatch({
      type: KeeperMessageTypes.GET_ZKPROOF,
      chain: SUI_TESTNET_CHAIN as SuiChain,
    })

    expect(resp.error).toBe('LOCKED')
  })

  it('GET_ZKPROOF rejects when chain is missing', async () => {
    const resp = await dispatch({ type: KeeperMessageTypes.GET_ZKPROOF })

    expect(resp.error).toBe('Chain is required')
  })

  it('GET_ZKPROOF returns null for an unset chain', async () => {
    const resp = await dispatch({
      type: KeeperMessageTypes.GET_ZKPROOF,
      chain: SUI_TESTNET_CHAIN as SuiChain,
    })

    expect(resp.ok).toBe(true)
    expect(resp.zkProof).toBeNull()
  })

  it('CLEAR_ZKPROOF resets every chain regardless of lock state', async () => {
    // Populate proofs on all chains while unlocked
    for (const chain of [
      SUI_DEVNET_CHAIN,
      SUI_TESTNET_CHAIN,
      SUI_MAINNET_CHAIN,
    ] as SuiChain[]) {
      await dispatch({
        type: KeeperMessageTypes.SET_ZKPROOF,
        chain,
        zkProof: proof,
      })
    }

    // Lock the vault — CLEAR_ZKPROOF must work regardless of lock state
    await dispatch({ type: KeeperMessageTypes.CLEAR_EPHKEY })

    const clearResp = await dispatch({
      type: KeeperMessageTypes.CLEAR_ZKPROOF,
    })
    expect(clearResp.ok).toBe(true)

    // Re-unlock so GET_ZKPROOF's ephemeral-key guard passes, then verify proofs are gone
    await unlockVault()
    for (const chain of [
      SUI_DEVNET_CHAIN,
      SUI_TESTNET_CHAIN,
      SUI_MAINNET_CHAIN,
    ] as SuiChain[]) {
      const getResp = await dispatch({
        type: KeeperMessageTypes.GET_ZKPROOF,
        chain,
      })
      expect(getResp.zkProof).toBeNull()
    }
  })

  it('unknown keeper message type sends a standard error', async () => {
    const resp = await dispatch({ type: 'UNKNOWN_MESSAGE' })

    expect(resp.error).toBe('Unknown message type')
  })
})

// ── LOCALNET_SET_KEYPAIR ──────────────────────────────────────────────────────

describe('Keeper LOCALNET_SET_KEYPAIR handler', () => {
  beforeEach(async () => {
    const actual =
      await vi.importActual<typeof import('@evevault/shared')>(
        '@evevault/shared',
      )
    mockEncryptWithKey.mockImplementation(actual.encryptWithKey)
    await unlockVault()
  })

  it('loads keypair into RAM and returns encrypted blob when vault is unlocked', async () => {
    const keypair = Ed25519Keypair.generate()
    const bech32 = keypair.getSecretKey()

    const resp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_SET_KEYPAIR,
      privateKey: bech32,
    })

    expect(resp.ok).toBe(true)
    expect(resp.address).toBe(keypair.getPublicKey().toSuiAddress())
    const enc = resp.encryptedKey as HashedData
    expect(enc).toMatchObject({
      iv: expect.any(String),
      data: expect.any(String),
      salt: expect.any(String),
    })
    expect(enc.data).not.toBe(bech32)
  })

  it('encrypted blob is recoverable with the vault PIN (session key is PIN-derived)', async () => {
    // LOCALNET_SET_KEYPAIR stores the key via encryptWithKey(privateKey, sessionDerivedKey, sessionSalt).
    // sessionDerivedKey is derived from TEST_PIN + sessionSalt during UNLOCK_VAULT, so the
    // resulting ciphertext is compatible with decrypt(blob, TEST_PIN) which re-derives the
    // same key internally. If session key derivation ever changes to use a different source,
    // this round-trip test will catch it.
    const keypair = Ed25519Keypair.generate()
    const bech32 = keypair.getSecretKey()

    const resp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_SET_KEYPAIR,
      privateKey: bech32,
    })

    const decrypted = await decrypt(resp.encryptedKey as HashedData, TEST_PIN)
    expect(decrypted).toBe(bech32)
  })

  it('after CLEAR_EPHKEY, LOCALNET_SET_KEYPAIR fails until vault is unlocked again', async () => {
    // Simulates locked keeper: unlock sets sessionDerivedKey/sessionSalt;
    // CLEAR_EPHKEY clears them (same branch as never unlocked for this handler).
    await dispatch({ type: KeeperMessageTypes.CLEAR_EPHKEY })
    const keypair = Ed25519Keypair.generate()

    const resp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_SET_KEYPAIR,
      privateKey: keypair.getSecretKey(),
    })

    expect(resp.ok).toBe(false)
    expect(resp.error).toBe('Vault must be unlocked to store localnet key')
  })

  it('after expiry, LOCALNET_SET_KEYPAIR fails until vault is unlocked again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 11 * 60 * 1000)

    const resp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_SET_KEYPAIR,
      privateKey: Ed25519Keypair.generate().getSecretKey(),
    })

    expect(resp.ok).toBe(false)
    expect(resp.error).toBe('Vault must be unlocked to store localnet key')
  })

  it('after expiry, LOCALNET_GET_ADDRESS clears and hides a loaded key', async () => {
    const keypair = Ed25519Keypair.generate()
    await dispatch({
      type: KeeperMessageTypes.LOCALNET_SET_KEYPAIR,
      privateKey: keypair.getSecretKey(),
    })

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 11 * 60 * 1000)

    const resp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_GET_ADDRESS,
    })

    expect(resp.ok).toBe(true)
    expect(resp.address).toBeNull()
  })

  it('after expiry, LOCALNET_SIGN rejects a loaded key', async () => {
    const keypair = Ed25519Keypair.generate()
    await dispatch({
      type: KeeperMessageTypes.LOCALNET_SET_KEYPAIR,
      privateKey: keypair.getSecretKey(),
    })

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 11 * 60 * 1000)

    const resp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_SIGN,
      msgBytes: [1],
      scope: 'TransactionData',
      suiAddress: keypair.getPublicKey().toSuiAddress(),
    })

    expect(resp.ok).toBe(false)
    expect(resp.error).toBe('No localnet keypair loaded')
    expect(mockSignTransaction).not.toHaveBeenCalled()
  })

  it('signs transaction bytes with TransactionData scope', async () => {
    const keypair = Ed25519Keypair.generate()
    await dispatch({
      type: KeeperMessageTypes.LOCALNET_SET_KEYPAIR,
      privateKey: keypair.getSecretKey(),
    })
    mockSignTransaction.mockResolvedValue({
      bytes: 'txBytes',
      signature: 'txSig',
    })

    const resp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_SIGN,
      msgBytes: [1, 2, 3],
      scope: 'TransactionData',
      suiAddress: keypair.getPublicKey().toSuiAddress(),
    })

    expect(resp.ok).toBe(true)
    expect(resp.bytes).toBe('txBytes')
    expect(resp.signature).toBe('txSig')
    expect(mockSignTransaction).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]))
  })

  it('signs personal message bytes with PersonalMessage scope', async () => {
    const keypair = Ed25519Keypair.generate()
    await dispatch({
      type: KeeperMessageTypes.LOCALNET_SET_KEYPAIR,
      privateKey: keypair.getSecretKey(),
    })
    mockSignPersonalMessage.mockResolvedValue({
      bytes: 'msgBytes',
      signature: 'msgSig',
    })

    const resp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_SIGN,
      msgBytes: [4, 5, 6],
      scope: 'PersonalMessage',
      suiAddress: keypair.getPublicKey().toSuiAddress(),
    })

    expect(resp.ok).toBe(true)
    expect(resp.bytes).toBe('msgBytes')
    expect(resp.signature).toBe('msgSig')
    expect(mockSignPersonalMessage).toHaveBeenCalledWith(
      new Uint8Array([4, 5, 6]),
    )
  })

  it('returns error when privateKey is missing', async () => {
    const resp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_SET_KEYPAIR,
    })

    expect(resp.ok).toBe(false)
    expect(resp.error).toBe('privateKey required')
  })

  it('returns error when private key does not start with suiprivkey1', async () => {
    const resp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_SET_KEYPAIR,
      privateKey: 'not-a-valid-key',
    })

    expect(resp.ok).toBe(false)
    expect(resp.error).toBe('Invalid private key')
  })
})

// ── UNLOCK_VAULT — localnet key restoration ───────────────────────────────────

describe('Keeper UNLOCK_VAULT — localnet key restoration', () => {
  it('restores localnet keypair from encrypted blob on unlock', async () => {
    const localnetKeypair = Ed25519Keypair.generate()
    const bech32 = localnetKeypair.getSecretKey()
    const encrypted = await encrypt(bech32, TEST_PIN)

    const resp = await dispatch({
      type: KeeperMessageTypes.UNLOCK_VAULT,
      hashedSecretKey: await encrypt(
        ZKEd25519Keypair.generate().getSecretKey(),
        TEST_PIN,
      ),
      pin: TEST_PIN,
      encryptedLocalnetKey: encrypted,
    })

    expect(resp.ok).toBe(true)

    // Verify the localnet key was restored by requesting its address
    const addrResp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_GET_ADDRESS,
    })
    expect(addrResp.ok).toBe(true)
    expect(addrResp.address).toBe(localnetKeypair.getPublicKey().toSuiAddress())
  })

  it('leaves localnetKey null when no encrypted blob is passed', async () => {
    const ephKeypair = ZKEd25519Keypair.generate()
    const hashedSecretKey = await encrypt(ephKeypair.getSecretKey(), TEST_PIN)

    const resp = await dispatch({
      type: KeeperMessageTypes.UNLOCK_VAULT,
      hashedSecretKey,
      pin: TEST_PIN,
    })

    expect(resp.ok).toBe(true)

    const addrResp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_GET_ADDRESS,
    })
    expect(addrResp.ok).toBe(true)
    expect(addrResp.address).toBeNull()
  })

  it('leaves localnetKey null and does not throw when blob is malformed', async () => {
    const ephKeypair = ZKEd25519Keypair.generate()
    const hashedSecretKey = await encrypt(ephKeypair.getSecretKey(), TEST_PIN)

    const resp = await dispatch({
      type: KeeperMessageTypes.UNLOCK_VAULT,
      hashedSecretKey,
      pin: TEST_PIN,
      encryptedLocalnetKey: { iv: 'bad', data: 'bad', salt: 'bad' },
    })

    expect(resp.ok).toBe(true)

    const addrResp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_GET_ADDRESS,
    })
    expect(addrResp.address).toBeNull()
  })

  it('leaves localnetKey null when wrong PIN is used to decrypt', async () => {
    const localnetKeypair = Ed25519Keypair.generate()
    const encrypted = await encrypt(localnetKeypair.getSecretKey(), TEST_PIN)
    const ephKeypair = ZKEd25519Keypair.generate()
    const hashedSecretKey = await encrypt(
      ephKeypair.getSecretKey(),
      'wrong-pin',
    )

    const resp = await dispatch({
      type: KeeperMessageTypes.UNLOCK_VAULT,
      hashedSecretKey,
      pin: 'wrong-pin',
      encryptedLocalnetKey: encrypted, // encrypted with TEST_PIN, not wrong-pin
    })

    // The ephemeral key unlock itself may fail (wrong PIN), but localnet key should be null
    expect(resp.ok).toBe(true)
    const addrResp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_GET_ADDRESS,
    })
    expect(addrResp.address).toBeNull()
  })

  it("ignores a plain string (old unencrypted format) — no 'data' property", async () => {
    const ephKeypair = ZKEd25519Keypair.generate()
    const hashedSecretKey = await encrypt(ephKeypair.getSecretKey(), TEST_PIN)

    const resp = await dispatch({
      type: KeeperMessageTypes.UNLOCK_VAULT,
      hashedSecretKey,
      pin: TEST_PIN,
      encryptedLocalnetKey: 'suiprivkey1abc', // plain string, not a HashedData object
    })

    expect(resp.ok).toBe(true)

    const addrResp = await dispatch({
      type: KeeperMessageTypes.LOCALNET_GET_ADDRESS,
    })
    expect(addrResp.address).toBeNull()
  })
})
