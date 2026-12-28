import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthStoreMockHandles } from './authStoreTestMocks'
import {
  makeAdaptersMock,
  makeAuthConfigMock,
  makeAuthStoreUtilsMock,
  makeGetZkLoginAddressMock,
  makeJoseMock,
  makeOAuthTokenResponseMock,
  makeStorageServiceMock,
  makeStoresMock,
  makeTenantConfigMock,
  makeTenantStoreMock,
  makeUserJwtSyncMock,
  makeUserToJwtResponseMock,
  makeUtilsMock,
  makeVaultServiceMock,
  makeVerifyJwtMock,
  setupAuthStoreMocks,
} from './authStoreTestMocks'

const h: AuthStoreMockHandles = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockStoreUser: vi.fn(),
  mockRemoveUser: vi.fn(),
  mockSigninRedirect: vi.fn(),
  mockSigninSilent: vi.fn(),
  mockGetJwt: vi.fn(),
  mockClearAllJwts: vi.fn(),
  mockEnrichUser: vi.fn(),
  mockSyncPrimaryJwt: vi.fn(),
  mockUserToJwtResponse: vi.fn(),
  mockResolveExpiresAt: vi.fn(),
  mockClearZkLoginAddressCache: vi.fn(),
  mockParseOAuthTokenResponse: vi.fn(),
  mockZkProofClear: vi.fn(),
  mockInitializeForChain: vi.fn(),
  mockDeviceLock: vi.fn(),
  mockGetCurrentTenantId: vi.fn(),
  mockSetCurrentTenantId: vi.fn(),
  mockPerformFullCleanup: vi.fn(),
  mockIsExtension: vi.fn(),
  mockDecodeJwt: vi.fn(),
  mockVerifyIdTokenForTenant: vi.fn(),
}))

vi.mock('#/auth/authConfig', () => makeAuthConfigMock(h))
vi.mock('#/auth/storageService', () => makeStorageServiceMock(h))
vi.mock('#/auth/userJwtSync', () => makeUserJwtSyncMock(h))
vi.mock('#/auth/userToJwtResponse', () => makeUserToJwtResponseMock(h))
vi.mock('#/auth/utils/authStoreUtils', () => makeAuthStoreUtilsMock(h))
vi.mock('#/auth/getZkLoginAddress', () => makeGetZkLoginAddressMock(h))
vi.mock('#/auth/oauthTokenResponse', () => makeOAuthTokenResponseMock(h))
vi.mock('#/services/vaultService', () => makeVaultServiceMock(h))
vi.mock('#/stores', () => makeStoresMock(h))
vi.mock('#/stores/tenantStore', () => makeTenantStoreMock(h))
vi.mock('#/utils', () => makeUtilsMock(h))
vi.mock('#/utils/pushSubscription', () => ({
  unsubscribeFromPush: vi.fn(async () => true),
}))
vi.mock('#/utils/tenantConfig', () => makeTenantConfigMock())
vi.mock('#/adapters', () => makeAdaptersMock())
vi.mock('jose', () => makeJoseMock(h))
vi.mock('#/auth/verifyJwt', () => makeVerifyJwtMock(h))

import {
  runTenantSwitchCleanup,
  switchTenantAndReload,
  useAuthStore,
} from '#/auth/stores/authStore'
import { setWindowLocation } from '#/testing'
import { unsubscribeFromPush } from '#/utils/pushSubscription'

describe('tenant switch auth cleanup', () => {
  beforeEach(() => {
    setupAuthStoreMocks(h)
    useAuthStore.setState({ user: { id_token: 'token' } as never })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  const originalLocation = window.location

  it('runTenantSwitchCleanup clears JWTs, removes OIDC user, and clears zkLogin address cache', async () => {
    await runTenantSwitchCleanup('stillness' as never)
    expect(h.mockRemoveUser).toHaveBeenCalledOnce()
    expect(h.mockPerformFullCleanup).toHaveBeenCalledOnce()
    expect(h.mockClearAllJwts).toHaveBeenCalledOnce()
    expect(h.mockClearZkLoginAddressCache).toHaveBeenCalledOnce()
    expect(h.mockZkProofClear).toHaveBeenCalledOnce()
    expect(useAuthStore.getState().user).toBeNull()
  })

  it('runTenantSwitchCleanup clears the session before the push unsubscribe', async () => {
    vi.mocked(unsubscribeFromPush).mockImplementationOnce(async () => {
      expect(h.mockZkProofClear).toHaveBeenCalledOnce()
      return true
    })

    await runTenantSwitchCleanup('stillness' as never)

    expect(unsubscribeFromPush).toHaveBeenCalledOnce()
  })

  it('runTenantSwitchCleanup does not lock the vault', async () => {
    await runTenantSwitchCleanup('stillness' as never)

    expect(h.mockDeviceLock).not.toHaveBeenCalled()
  })

  it('switchTenantAndReload updates currentTenantId then reloads the page', async () => {
    const reload = vi.fn()
    setWindowLocation({ reload })

    try {
      await switchTenantAndReload('tauceti' as never)

      expect(h.mockSetCurrentTenantId).toHaveBeenCalledWith('tauceti')
      expect(reload).toHaveBeenCalledOnce()
    } finally {
      setWindowLocation(originalLocation)
    }
  })

  it('switchTenantAndReload is a no-op when the new tenant ID matches the current one', async () => {
    const reload = vi.fn()
    setWindowLocation({ reload })

    try {
      // mockGetCurrentTenantId returns "stillness" and we pass "stillness" — early return
      await switchTenantAndReload('stillness' as never)

      expect(h.mockSetCurrentTenantId).not.toHaveBeenCalled()
      expect(reload).not.toHaveBeenCalled()
    } finally {
      setWindowLocation(originalLocation)
    }
  })

  it('runTenantSwitchCleanup does not throw when a cleanup step rejects (error is caught internally)', async () => {
    h.mockClearAllJwts.mockRejectedValue(new Error('storage unavailable'))

    await expect(
      runTenantSwitchCleanup('stillness' as never),
    ).resolves.toBeUndefined()
  })
})
