import { TenantId } from '@evefrontier/wallet-core/tenant'
import {
  SUI_DEVNET_CHAIN,
  SUI_MAINNET_CHAIN,
  SUI_TESTNET_CHAIN,
} from '@mysten/wallet-standard'
import { browser } from '@wxt-dev/browser'
import { ephKeyService, zkProofService } from '#/services/vaultService'
import { useContextStore } from '#/stores'
import {
  createEmptyLocalnetDeviceData,
  createEmptyNetworkDataEntry,
  useDeviceStore,
} from '#/stores/deviceStore'
import { getCurrentTenantId } from '#/stores/tenantStore'
import { useTokenListStore } from '#/stores/tokenListStore'
import type { NetworkDataMap } from '#/types'
import { DEFAULT_TOKENS_BY_CHAIN } from '#/types/networks'
import {
  cleanupExtensionStorage,
  cleanupOidcStorage,
} from '#/utils/authCleanup'
import { isExtension, isWeb } from '#/utils/environment'
import { createLogger } from '#/utils/logger'
import { unsubscribeFromPush } from '#/utils/pushSubscription'
import {
  EVEVAULT_STORAGE_KEYS,
  EXTENSION_EXTRA_KEYS,
  SESSION_STORAGE_REDIRECT_KEY,
  WEB_DAPP_PERMISSIONS_KEY_PREFIX,
  WEB_EXTRA_KEYS,
} from '#/utils/storageKeys'
import { getUserManager } from './authConfig'
import { clearZkLoginAddressCache } from './getZkLoginAddress'
import { clearAllJwts } from './storageService'
import { useAuthStore } from './stores/authStore'

const log = createLogger()

async function clearWebStorage(): Promise<void> {
  if (typeof window === 'undefined') return

  for (const key of [...EVEVAULT_STORAGE_KEYS, ...WEB_EXTRA_KEYS]) {
    window.localStorage.removeItem(key)
  }
  for (const key of Object.keys(window.localStorage)) {
    if (key.startsWith(WEB_DAPP_PERMISSIONS_KEY_PREFIX)) {
      window.localStorage.removeItem(key)
    }
  }
  cleanupOidcStorage()
  window.sessionStorage.removeItem(SESSION_STORAGE_REDIRECT_KEY)
  log.info(
    '[resetVaultOnDevice] Cleared web localStorage, sessionStorage, and OIDC',
  )
}

async function clearExtensionStorage(): Promise<void> {
  await cleanupExtensionStorage()
  if (browser?.storage?.local) {
    await browser.storage.local.remove([...EXTENSION_EXTRA_KEYS])
    log.info('[resetVaultOnDevice] Cleared extension-only local storage')
  }
}

function resetStoresToInitial(): void {
  useAuthStore.setState({
    user: null,
    loading: false,
    error: null,
  })

  const emptyNetworkData: NetworkDataMap = {
    [SUI_DEVNET_CHAIN]: createEmptyNetworkDataEntry(),
    [SUI_TESTNET_CHAIN]: createEmptyNetworkDataEntry(),
    [SUI_MAINNET_CHAIN]: createEmptyNetworkDataEntry(),
  }

  useDeviceStore.setState({
    isLocked: true,
    ephemeralPublicKey: null,
    ephemeralPublicKeyBytes: null,
    ephemeralPublicKeyFlag: null,
    ephemeralKeyPairSecretKey: null,
    networkData: emptyNetworkData,
    localnet: createEmptyLocalnetDeviceData(),
    loading: false,
    error: null,
  })

  useContextStore.setState({
    tenantId: TenantId.STILLNESS,
    devMode: false,
    chain: SUI_TESTNET_CHAIN,
    loading: false,
  })

  useTokenListStore.setState({
    tokens: { ...DEFAULT_TOKENS_BY_CHAIN },
  })

  log.info('[resetVaultOnDevice] Reset in-memory stores to initial state')
}

/**
 * Resets EVE Vault on this device: clears all local/extension storage,
 * vault keypair, JWTs, OIDC state, and in-memory stores. Caller should
 * redirect to `/` after this so the user sees the Create PIN screen.
 */
export async function resetVaultOnDevice(): Promise<void> {
  log.info('[resetVaultOnDevice] Starting full device reset')

  try {
    await zkProofService.clear()
    await ephKeyService.clear()

    if (isExtension()) {
      await useDeviceStore.getState().lock()
    }

    await clearAllJwts()

    const userManager = getUserManager(getCurrentTenantId())
    await userManager.removeUser()

    if (isWeb()) {
      await clearWebStorage()
    } else {
      await clearExtensionStorage()
    }

    clearZkLoginAddressCache()
    resetStoresToInitial()
    await unsubscribeFromPush()

    log.info('[resetVaultOnDevice] Full device reset complete')
  } catch (error) {
    log.error('[resetVaultOnDevice] Reset failed', error)
    throw error
  }
}
