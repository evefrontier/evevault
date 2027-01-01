import { SUI_DEVNET_CHAIN } from '@mysten/wallet-standard'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as authConfig from '#/auth/authConfig'
import { useAuthStore } from '#/auth/stores/authStore'
import * as vaultService from '#/services/vaultService'
import { useContextStore } from '#/stores/contextStore'
import { useDeviceStore } from '#/stores/deviceStore'
import * as utils from '#/utils/authCleanup'
import { unsubscribeFromPush } from '#/utils/pushSubscription'
import { DEFAULT_TENANT_ID } from '#/utils/tenantConfig'

// Mock dependencies
vi.mock('#/services/vaultService', () => ({
  ephKeyService: {
    lock: vi.fn(),
  },
  zkProofService: {
    clear: vi.fn(),
  },
}))

vi.mock('#/auth/authConfig', () => {
  const mockUserManager = {
    removeUser: vi.fn(),
    signoutRedirect: vi.fn(),
    events: {
      addUserLoaded: vi.fn(),
      addUserUnloaded: vi.fn(),
      addSilentRenewError: vi.fn(),
    },
  }
  return {
    getUserManager: vi.fn(() => mockUserManager),
    redirectToFusionAuthLogout: vi.fn(),
  }
})

vi.mock('#/stores/contextStore', () => ({
  useContextStore: {
    getState: vi.fn(),
  },
  getCurrentContextTenantId: vi.fn(() => 'stillness'),
}))

vi.mock('#/utils/authCleanup', () => ({
  performFullCleanup: vi.fn(),
}))

vi.mock('#/utils/environment', () => ({
  isExtension: vi.fn(() => false),
  isWeb: vi.fn(() => true),
}))

vi.mock('#/utils/pushSubscription', () => ({
  unsubscribeFromPush: vi.fn(async () => true),
}))

vi.mock('#/utils/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}))

// Also mock the utils index to catch imports from components that use createLogger
vi.mock('#/utils', async () => {
  const actual = await vi.importActual<typeof import('#/utils')>('#/utils')
  return {
    ...actual,
    createLogger: () => ({
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    }),
  }
})

vi.mock('#/stores/deviceStore', () => ({
  useDeviceStore: {
    getState: vi.fn(),
  },
}))

describe('authStore.logout()', () => {
  let mockUserManager: ReturnType<typeof vi.fn> & {
    removeUser: ReturnType<typeof vi.fn>
    signoutRedirect: ReturnType<typeof vi.fn>
    events: {
      addUserLoaded: ReturnType<typeof vi.fn>
      addUserUnloaded: ReturnType<typeof vi.fn>
      addSilentRenewError: ReturnType<typeof vi.fn>
    }
  }
  let mockDeviceStoreLock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    // Get the mock user manager from the mocked function
    mockUserManager = vi.mocked(authConfig.getUserManager)(
      DEFAULT_TENANT_ID,
      // biome-ignore lint/suspicious/noExplicitAny: Test mocking requires any type
    ) as any
    vi.mocked(utils.performFullCleanup).mockResolvedValue(undefined)
    vi.mocked(vaultService.ephKeyService.lock).mockResolvedValue(undefined)
    vi.mocked(vaultService.zkProofService.clear).mockResolvedValue(undefined)
    vi.mocked(useContextStore.getState).mockReturnValue({
      chain: SUI_DEVNET_CHAIN,
      // biome-ignore lint/suspicious/noExplicitAny: Test mocking requires any type
    } as any)

    // Mock deviceStore.lock() - it calls ephKeyService.lock() internally
    mockDeviceStoreLock = vi.fn().mockImplementation(async () => {
      await vi.mocked(vaultService.ephKeyService.lock)()
    })
    vi.mocked(useDeviceStore.getState).mockReturnValue({
      reset: vi.fn(),
      initializeForChain: vi.fn().mockResolvedValue(undefined),
      lock: mockDeviceStoreLock,
      // biome-ignore lint/suspicious/noExplicitAny: Test mocking requires any type
    } as any)

    // Reset auth store state
    useAuthStore.setState({
      user: null,
      loading: false,
      error: null,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('calls zkProofService.clear() during logout', async () => {
    const mockClear = vi.mocked(vaultService.zkProofService.clear)

    await useAuthStore.getState().logout()

    expect(mockClear).toHaveBeenCalledOnce()
  })

  it('calls deviceStore.lock() during logout', async () => {
    await useAuthStore.getState().logout()

    expect(mockDeviceStoreLock).toHaveBeenCalledOnce()
    // deviceStore.lock() internally calls ephKeyService.lock()
    expect(vi.mocked(vaultService.ephKeyService.lock)).toHaveBeenCalledOnce()
  })

  it('calls zkProofService.clear() before deviceStore.lock()', async () => {
    const mockClear = vi.mocked(vaultService.zkProofService.clear)

    // Track call order
    const callOrder: string[] = []
    mockClear.mockImplementation(async () => {
      callOrder.push('clear')
      return Promise.resolve()
    })
    mockDeviceStoreLock.mockImplementation(async () => {
      callOrder.push('lock')
      // deviceStore.lock() internally calls ephKeyService.lock()
      await vi.mocked(vaultService.ephKeyService.lock)()
      return Promise.resolve()
    })

    await useAuthStore.getState().logout()

    expect(callOrder).toEqual(['clear', 'lock'])
  })

  it('locks the vault before waiting for the push unsubscribe', async () => {
    vi.mocked(unsubscribeFromPush).mockImplementationOnce(async () => {
      expect(mockDeviceStoreLock).toHaveBeenCalledOnce()
      return true
    })

    await useAuthStore.getState().logout()

    expect(unsubscribeFromPush).toHaveBeenCalledOnce()
  })

  it('locks the vault and removes the push subscription when an earlier step fails', async () => {
    vi.mocked(utils.performFullCleanup).mockRejectedValueOnce(
      new Error('Cleanup failed'),
    )

    await useAuthStore.getState().logout()

    expect(mockDeviceStoreLock).toHaveBeenCalledOnce()
    expect(unsubscribeFromPush).toHaveBeenCalledOnce()
    expect(useAuthStore.getState().error).toBe('Cleanup failed')
  })

  it('removes the push subscription when locking fails', async () => {
    mockDeviceStoreLock.mockRejectedValueOnce(new Error('Lock failed'))

    await useAuthStore.getState().logout()

    expect(unsubscribeFromPush).toHaveBeenCalledOnce()
  })

  it('calls performFullCleanup() during logout', async () => {
    const mockCleanup = vi.mocked(utils.performFullCleanup)

    await useAuthStore.getState().logout()

    expect(mockCleanup).toHaveBeenCalledOnce()
  })

  it('calls userManager.removeUser() before cleanup', async () => {
    const mockRemoveUser = vi.mocked(mockUserManager.removeUser)
    const mockCleanup = vi.mocked(utils.performFullCleanup)

    // Track call order
    const callOrder: string[] = []
    mockRemoveUser.mockImplementation(async () => {
      callOrder.push('removeUser')
      return Promise.resolve()
    })
    mockCleanup.mockImplementation(async () => {
      callOrder.push('cleanup')
      return Promise.resolve()
    })

    await useAuthStore.getState().logout()

    expect(mockRemoveUser).toHaveBeenCalledOnce()
    expect(callOrder[0]).toBe('removeUser')
    expect(callOrder[1]).toBe('cleanup')
  })

  it('handles errors gracefully and still attempts redirect for web', async () => {
    const error = new Error('Lock failed')
    mockDeviceStoreLock.mockRejectedValueOnce(error)

    await useAuthStore.getState().logout()

    expect(useAuthStore.getState().error).toBe('Lock failed')
    expect(
      vi.mocked(authConfig.redirectToFusionAuthLogout),
    ).toHaveBeenCalledOnce()
  })

  it('calls redirectToFusionAuthLogout() only when logout throws (fallback)', async () => {
    const mockRedirect = vi.mocked(authConfig.redirectToFusionAuthLogout)

    await useAuthStore.getState().logout()

    // On success, web uses window.location.href (not redirect); redirect is only used in catch block
    expect(mockRedirect).not.toHaveBeenCalled()
  })
})
