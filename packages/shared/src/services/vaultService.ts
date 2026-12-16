import type { ZKWebCryptoSigner } from '@evefrontier/wallet-core/crypto'
import type { PublicKey } from '@mysten/sui/cryptography'
import type { SuiChain } from '@mysten/wallet-standard'
import type { StoredSecretKey } from '#/types/stores'
import { createWebCryptoPlaceholder } from '#/types/wallet'
import type { ZkProofResponse } from '#/types/zkLogin'
import { isWeb } from '#/utils/environment'
import {
  ephKeyService as keeperEphKeyService,
  localnetKeyService as keeperLocalnetKeyService,
  zkProofService as keeperZkProofService,
} from './keeperService'
import { webVaultService } from './webVaultService'

/**
 * Unified vault service that routes to the appropriate implementation:
 * - Extension: Uses keeperService (offscreen keeper via chrome.runtime messages)
 * - Web: Uses webVaultService (WebCryptoSigner with IndexedDB)
 */
export const ephKeyService = {
  /**
   * Initialize the service (required for web, no-op for extension)
   */
  async initialize(): Promise<void> {
    if (isWeb()) {
      await webVaultService.initialize()
    }
    // Extension: keeperService doesn't need initialization
  },

  /**
   * Unlocks the vault by decrypting the stored secret key and loading it into memory
   */
  async unlockVault(
    hashedSecretKey: StoredSecretKey,
    password: string,
  ): Promise<PublicKey | null> {
    if (isWeb()) {
      if (!password || password.trim().length === 0) {
        throw new Error('PIN is required to unlock')
      }

      await webVaultService.initialize()

      const hasKeypair = await webVaultService.hasKeypair()
      if (!hasKeypair) {
        throw new Error(
          'No keypair exists. Use createEphemeralKeyPair() to create one first.',
        )
      }

      const success = await webVaultService.unlock(password)
      if (!success) {
        throw new Error('Failed to unlock vault')
      }
      return webVaultService.getPublicKey()
    }

    // Extension: delegate to keeperService
    return keeperEphKeyService.unlockVault(hashedSecretKey, password)
  },

  /**
   * Creates a new ephemeral key pair
   */
  async createEphemeralKeyPair(password: string): Promise<{
    hashedSecretKey: StoredSecretKey
    publicKey: PublicKey
  }> {
    if (isWeb()) {
      if (!password || password.trim().length === 0) {
        throw new Error('PIN is required to create keypair')
      }

      const publicKey = await webVaultService.createEphemeralKeyPair(password)
      const webPlaceholderKey = createWebCryptoPlaceholder()

      return { hashedSecretKey: webPlaceholderKey, publicKey }
    }

    // Extension: delegate to keeperService
    return keeperEphKeyService.createEphemeralKeyPair(password)
  },

  /**
   * Rotates the ephemeral key pair using the active unlocked session.
   */
  async rotateEphemeralKeyPair(): Promise<{
    hashedSecretKey: StoredSecretKey
    publicKey: PublicKey
  }> {
    if (isWeb()) {
      const publicKey = await webVaultService.rotateEphemeralKeyPair()
      const webPlaceholderKey = createWebCryptoPlaceholder()
      return { hashedSecretKey: webPlaceholderKey, publicKey }
    }

    return keeperEphKeyService.rotateEphemeralKeyPair()
  },

  /**
   * Gets the current ephemeral public key
   */
  async getEphemeralPublicKey(): Promise<PublicKey | null> {
    if (isWeb()) {
      await webVaultService.initialize()
      return webVaultService.getPublicKey()
    }

    // Extension: delegate to keeperService
    return keeperEphKeyService.getEphemeralPublicKey()
  },

  /**
   * Gets the public key bytes for storage/serialization
   */
  async getEphemeralPublicKeyBytes(): Promise<number[] | null> {
    const publicKey = await ephKeyService.getEphemeralPublicKey()
    if (!publicKey) return null
    return Array.from(publicKey.toRawBytes())
  },

  /**
   * Gets the signer for signing operations (web only)
   * Extension uses ZK_SIGN_BYTES message instead
   */
  getSigner(): ZKWebCryptoSigner | null {
    if (isWeb()) {
      return webVaultService.getSigner()
    }
    // Extension doesn't expose signer directly - use signBytes instead
    return null
  },

  /**
   * Checks if the vault is unlocked (web only)
   */
  isUnlocked(): boolean {
    if (isWeb()) {
      return webVaultService.isUnlocked()
    }
    // The extension's lock state lives in the keeper and can't be read
    // synchronously.
    throw new Error('isUnlocked is only available in the web app')
  },

  /**
   * Milliseconds left on the unlock window (used by useVaultAutoLock). Web
   * reads the in-process session; extension queries the offscreen keeper.
   * Returns 0 when there is no active window (locked, never unlocked, or
   * elapsed) — see VaultSession.remainingMs.
   */
  async getUnlockRemainingMs(): Promise<number> {
    if (isWeb()) {
      return webVaultService.getUnlockRemainingMs()
    }
    return keeperEphKeyService.getUnlockRemainingMs()
  },

  /**
   * Checks if a keypair exists
   */
  async hasKeypair(): Promise<boolean> {
    if (isWeb()) {
      await webVaultService.initialize()
      return webVaultService.hasKeypair()
    }
    // Extension: try to get public key via keeperService
    const publicKey = await keeperEphKeyService.getEphemeralPublicKey()
    return publicKey !== null
  },

  /**
   * Locks the vault (clears ephemeral key from memory)
   */
  async lock(): Promise<void> {
    if (isWeb()) {
      webVaultService.lock()
      return
    }

    // Extension: forward to keeper service
    await keeperEphKeyService.lock()
  },

  /**
   * Clears the keypair (use for logout)
   */
  async clear(): Promise<void> {
    if (isWeb()) {
      await webVaultService.clear()
    }
    // Extension: keypair is managed by offscreen keeper
  },
}

/**
 * Unified zkProof service that routes to the appropriate implementation:
 * - Extension: Uses keeperService (offscreen keeper via chrome.runtime messages)
 * - Web: Uses webVaultService (in-memory + IndexedDB)
 */
export const zkProofService = {
  /**
   * Stores a zkProof for a specific chain
   */
  async setZkProof(chain: SuiChain, zkProof: ZkProofResponse): Promise<void> {
    if (isWeb()) {
      await webVaultService.setZkProof(chain, zkProof)
      return
    }

    // Extension: delegate to keeperService
    return keeperZkProofService.setZkProof(chain, zkProof)
  },

  /**
   * Gets the zkProof for a specific chain
   */
  async getZkProof(chain: SuiChain): Promise<ZkProofResponse | null> {
    if (isWeb()) {
      return webVaultService.getZkProof(chain)
    }

    // Extension: delegate to keeperService
    return keeperZkProofService.getZkProof(chain)
  },

  /**
   * Clears all zkProofs
   */
  async clear(): Promise<void> {
    if (isWeb()) {
      // Web: clear zkProofs from in-memory/IndexedDB storage
      await webVaultService.clearZkProof('sui:devnet' as SuiChain)
      await webVaultService.clearZkProof('sui:testnet' as SuiChain)
      await webVaultService.clearZkProof('sui:mainnet' as SuiChain)
      return
    }

    // Extension: delegate to keeperService
    return keeperZkProofService.clear()
  },
}

/**
 * Extension-only: localnet dev keypair management.
 * Throws at runtime if called from the web app (localnet is extension-only).
 */
export const localnetKeyService = {
  async setKeypairFromPrivateKey(
    privateKey: string,
  ): Promise<{ address: string }> {
    if (isWeb()) throw new Error('localnetKeyService is extension-only')
    return keeperLocalnetKeyService.setKeypairFromPrivateKey(privateKey)
  },

  async getAddress(): Promise<string | null> {
    if (isWeb()) throw new Error('localnetKeyService is extension-only')
    return keeperLocalnetKeyService.getAddress()
  },
}
