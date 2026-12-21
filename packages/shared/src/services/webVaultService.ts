import { ZKWebCryptoSigner } from '@evefrontier/wallet-core/crypto'
import type { PublicKey } from '@mysten/sui/cryptography'
import type { SuiChain } from '@mysten/wallet-standard'
import type { ZkProofResponse } from '#/types/zkLogin'
import { VAULT_UNLOCK_MS } from '#/utils/constants'
import { del, get, set } from '#/utils/indexedDbKeyval'
import { createPinVerifier, verifyPin } from '#/utils/keys/pinVerifier'
import { createLogger } from '#/utils/logger'
import {
  afterUnlockFailure,
  toUnlockAttempts,
  type UnlockAttempts,
  unlockPausedMessage,
} from '#/utils/unlockThrottle'
import { VaultSession, type VaultSessionStorage } from '#/utils/vaultSession'

const log = createLogger()

const KEYPAIR_STORAGE_KEY = 'evevault:web-ephemeral-keypair'
const PIN_VERIFIER_STORAGE_KEY = 'evevault:web-pin-verifier'
const ZKPROOF_STORAGE_PREFIX = 'evevault:web-zkproof:'
const UNLOCK_EXPIRY_STORAGE_KEY = 'evevault:web-unlock-expiry'
const UNLOCK_ATTEMPTS_STORAGE_KEY = 'evevault:web-unlock-attempts'

// Wrong PINs in a row, shared by every tab of the origin.
function readUnlockAttempts(now: number): UnlockAttempts {
  try {
    return toUnlockAttempts(
      JSON.parse(localStorage.getItem(UNLOCK_ATTEMPTS_STORAGE_KEY) ?? 'null'),
      now,
    )
  } catch {
    return toUnlockAttempts(null, now)
  }
}

// Null forgets the attempts. A browser that blocks storage keeps no count.
function writeUnlockAttempts(attempts: UnlockAttempts | null): void {
  try {
    if (attempts) {
      localStorage.setItem(
        UNLOCK_ATTEMPTS_STORAGE_KEY,
        JSON.stringify(attempts),
      )
    } else {
      localStorage.removeItem(UNLOCK_ATTEMPTS_STORAGE_KEY)
    }
  } catch (error) {
    log.warn('[web-vault] Could not store unlock attempts', error)
  }
}

let unlockQueue: Promise<unknown> = Promise.resolve()

// Runs PIN checks one at a time, across every tab of the origin where the
// browser has Web Locks, so each sees the failures recorded by the ones
// before it.
async function oneUnlockAtATime(check: () => Promise<void>): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    await navigator.locks.request(UNLOCK_ATTEMPTS_STORAGE_KEY, check)
    return
  }
  const result = unlockQueue.then(check)
  unlockQueue = result.catch(() => {})
  return result
}

/**
 * Persists the unlock-window expiry in sessionStorage so the window survives
 * full-page navigations — e.g. OAuth sign-in redirect.
 * Scope is deliberately per-tab: a new tab or browser restart still prompts.
 *
 * The PIN verifier is a UX-level presence check.
 * The keypair handle already sits in IndexedDB independent of the PIN.
 */
const unlockExpiryStorage: VaultSessionStorage = {
  load(): number | null {
    if (typeof sessionStorage === 'undefined') return null
    const raw = sessionStorage.getItem(UNLOCK_EXPIRY_STORAGE_KEY)
    if (raw === null) return null
    const expiry = Number(raw)
    // Reject garbage and anything past the maximum window (clock changes,
    // hand-edited storage) rather than honoring an oversized unlock.
    if (!Number.isFinite(expiry) || expiry > Date.now() + VAULT_UNLOCK_MS) {
      sessionStorage.removeItem(UNLOCK_EXPIRY_STORAGE_KEY)
      return null
    }
    return expiry
  },
  save(expiry: number | null): void {
    if (typeof sessionStorage === 'undefined') return
    if (expiry === null) {
      sessionStorage.removeItem(UNLOCK_EXPIRY_STORAGE_KEY)
    } else {
      sessionStorage.setItem(UNLOCK_EXPIRY_STORAGE_KEY, String(expiry))
    }
  },
}

/**
 * Web-specific vault service using ZKWebCryptoSigner (Secp256r1).
 *
 * Security model:
 * - Keys are non-extractable CryptoKeys (hardware-backed security)
 * - The exported keypair handle is stored directly in IndexedDB (required by WebCryptoSigner)
 * - An Argon2id PIN verifier is stored separately for UX-level lock/unlock verification
 * - True security comes from the non-extractable nature of the CryptoKey
 */
class WebVaultService {
  private signer: ZKWebCryptoSigner | null = null
  // Unlock-window timing lives in the shared VaultSession (see
  // utils/vaultSession). The extension keeper (keeperState) uses the same class,
  // so the expiry rule stays identical across both surfaces. Web additionally
  // persists the expiry per-tab (see unlockExpiryStorage above) so the window
  // survives page loads.
  private session = new VaultSession(unlockExpiryStorage)
  private initPromise: Promise<void> | null = null

  /**
   * Initialize the service. Recovers the keypair from IndexedDB when the
   * persisted unlock window is still open (so a page load within the window
   * does not re-prompt for the PIN); otherwise recovery happens in unlock().
   * Concurrent callers share the one in-flight initialization, so none of
   * them can observe the pre-restore (locked) state.
   */
  async initialize(): Promise<void> {
    this.initPromise ??= this.restoreUnlockedSession().then(() => {
      log.debug('[web-vault] Initialized')
    })
    return this.initPromise
  }

  /**
   * Re-loads the signer for a still-active unlock window after a page load.
   * The window's remaining time is preserved, never extended.
   */
  private async restoreUnlockedSession(): Promise<void> {
    if (this.signer || !this.session.isActive()) return

    try {
      const exported =
        await get<ReturnType<ZKWebCryptoSigner['export']>>(KEYPAIR_STORAGE_KEY)
      if (!exported) {
        this.session.clear()
        return
      }

      this.signer = new ZKWebCryptoSigner(
        exported.privateKey,
        exported.publicKey,
      )
      log.info(
        `[web-vault] Restored unlock session (${Math.round(this.session.remainingMs() / 1000)}s remaining)`,
      )
    } catch (error) {
      log.error('[web-vault] Failed to restore unlock session:', error)
      this.session.clear()
    }
  }

  /**
   * Creates a new Secp256r1 ephemeral keypair and stores it with a PIN verifier.
   */
  async createEphemeralKeyPair(pin: string): Promise<PublicKey> {
    if (!pin || pin.trim().length === 0) {
      throw new Error('PIN is required to create keypair')
    }

    // Generate new keypair
    this.signer = await ZKWebCryptoSigner.generate()

    // Store the keypair directly in IndexedDB (required by ZKWebCryptoSigner)
    const exported = this.signer.export()
    await set(KEYPAIR_STORAGE_KEY, exported)

    // Store an Argon2id PIN verifier (salt + params embedded) for unlock checks
    const pinVerifier = await createPinVerifier(pin)
    await set(PIN_VERIFIER_STORAGE_KEY, pinVerifier)

    this.session.unlock()

    log.info(
      '[web-vault] Created new Secp256r1 ephemeral keypair (PIN verifier stored)',
    )
    return this.signer.getPublicKey()
  }

  /**
   * Unlocks the vault by verifying the PIN and recovering the keypair.
   */
  async unlock(pin: string, durationMs = VAULT_UNLOCK_MS): Promise<boolean> {
    if (!pin || pin.trim().length === 0) {
      throw new Error('PIN is required to unlock')
    }

    // Verify PIN against the stored Argon2id verifier. This must happen even
    // when a session is already active — otherwise unlock(wrongPin) would
    // succeed and extend the unlock window indefinitely.
    const storedPinVerifier = await get<string>(PIN_VERIFIER_STORAGE_KEY)
    if (!storedPinVerifier) {
      log.error('[web-vault] No PIN verifier found')
      return false
    }

    await oneUnlockAtATime(async () => {
      const now = Date.now()
      const attempts = readUnlockAttempts(now)
      const pausedMs = attempts.pausedUntil - now
      if (pausedMs > 0) throw new Error(unlockPausedMessage(pausedMs))

      if (!(await verifyPin(pin, storedPinVerifier))) {
        log.error('[web-vault] Invalid PIN')
        writeUnlockAttempts(afterUnlockFailure(attempts, Date.now()))
        throw new Error('Invalid PIN')
      }
      writeUnlockAttempts(null)
    })

    // If already unlocked with valid signer, just extend the expiry
    if (this.signer && this.session.isActive()) {
      this.session.unlock(durationMs)
      log.debug('[web-vault] Vault already unlocked, extended expiry')
      return true
    }

    // Recover keypair from IndexedDB
    try {
      const exported =
        await get<ReturnType<ZKWebCryptoSigner['export']>>(KEYPAIR_STORAGE_KEY)
      if (!exported) {
        log.error('[web-vault] No keypair found in IndexedDB')
        return false
      }

      this.signer = new ZKWebCryptoSigner(
        exported.privateKey,
        exported.publicKey,
      )
      this.session.unlock(durationMs)

      log.info(
        `[web-vault] Vault unlocked for ${durationMs / 1000 / 60} minutes`,
      )
      return true
    } catch (error) {
      log.error('[web-vault] Failed to recover keypair:', error)
      throw new Error('Failed to recover keypair')
    }
  }

  getPublicKey(): PublicKey | null {
    return this.signer?.getPublicKey() ?? null
  }

  getPublicKeyBytes(): number[] | null {
    const publicKey = this.signer?.getPublicKey()
    if (!publicKey) return null
    return Array.from(publicKey.toRawBytes())
  }

  getSigner(): ZKWebCryptoSigner | null {
    if (!this.isUnlocked()) return null
    return this.signer
  }

  isUnlocked(): boolean {
    if (!this.signer) return false

    // Lazily lock (and drop the signer) the moment the window has elapsed.
    if (!this.session.isActive()) {
      this.lock()
      return false
    }

    return true
  }

  lock(): void {
    this.session.clear()
    this.signer = null
    log.debug('[web-vault] Vault locked')
  }

  /** Milliseconds left on the unlock window; 0 when locked. */
  getUnlockRemainingMs(): number {
    return this.signer ? this.session.remainingMs() : 0
  }

  /**
   * Checks if a keypair exists in IndexedDB.
   */
  async hasKeypair(): Promise<boolean> {
    const exported =
      await get<ReturnType<ZKWebCryptoSigner['export']>>(KEYPAIR_STORAGE_KEY)
    return exported !== null && exported !== undefined
  }

  async clear(): Promise<void> {
    this.signer = null
    this.session.clear()
    await del(KEYPAIR_STORAGE_KEY)
    await del(PIN_VERIFIER_STORAGE_KEY)
    writeUnlockAttempts(null)
    log.info('[web-vault] Cleared keypair and PIN verifier')
  }

  async rotateEphemeralKeyPair(): Promise<PublicKey> {
    if (!this.isUnlocked()) {
      throw new Error('Vault must be unlocked again before rotating keypair')
    }

    // Generate a new keypair. The PIN verifier in IndexedDB is unchanged — the
    // user's PIN hasn't changed, only the ephemeral key has been rotated.
    const newSigner = await ZKWebCryptoSigner.generate()
    const exported = newSigner.export()
    await set(KEYPAIR_STORAGE_KEY, exported)

    // Only swap the in-memory keypair after successful write
    this.signer = newSigner

    log.info('[web-vault] Rotated Secp256r1 ephemeral keypair')
    return this.signer.getPublicKey()
  }

  async signTransaction(txBytes: Uint8Array): Promise<{
    bytes: string
    signature: string
  }> {
    const signer = this.getSigner()
    if (!signer) throw new Error('Vault is locked or no keypair exists')
    return signer.signTransaction(txBytes)
  }

  async signPersonalMessage(message: Uint8Array): Promise<{
    bytes: string
    signature: string
  }> {
    const signer = this.getSigner()
    if (!signer) throw new Error('Vault is locked or no keypair exists')
    return signer.signPersonalMessage(message)
  }

  async sign(data: Uint8Array): Promise<Uint8Array> {
    const signer = this.getSigner()
    if (!signer) throw new Error('Vault is locked or no keypair exists')
    return signer.sign(data)
  }

  /**
   * Stores a zkProof for a specific chain in IndexedDB.
   */
  async setZkProof(chain: SuiChain, zkProof: ZkProofResponse): Promise<void> {
    const key = `${ZKPROOF_STORAGE_PREFIX}${chain}`
    await set(key, zkProof)
    log.debug('[web-vault] zkProof stored for chain', chain)
  }

  /**
   * Gets the zkProof for a specific chain from IndexedDB.
   */
  async getZkProof(chain: SuiChain): Promise<ZkProofResponse | null> {
    const key = `${ZKPROOF_STORAGE_PREFIX}${chain}`
    const zkProof = await get<ZkProofResponse>(key)
    return zkProof ?? null
  }

  /**
   * Clears zkProof for a specific chain.
   */
  async clearZkProof(chain: SuiChain): Promise<void> {
    const key = `${ZKPROOF_STORAGE_PREFIX}${chain}`
    await del(key)
    log.debug('[web-vault] zkProof cleared for chain', chain)
  }
}

export const webVaultService = new WebVaultService()
