import { storeJwt } from '@evevault/shared'
import { exchangeCodeForToken } from '@evevault/shared/auth'
import { useDeviceStore } from '@evevault/shared/stores'
import type { OAuthTokenResponse } from '@evevault/shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'wxt/browser'
import { getAuthRequest } from '@/lib/background/services/oauthService'
import { openPopupWindow } from '@/lib/background/services/popupWindow'
import type { MessageWithId } from '@/lib/background/types'
import {
  getCurrentChainFromStorage,
  sendAuthError,
  sendExtensionAuthSuccess,
} from '../authHelpers'
import { handleExtLogin } from '../extLogin'
import { checkKeeperUnlocked } from '../keeperHelpers'
import { setPendingAuthAfterUnlock } from '../pendingAuth'

const { mocks, logger } = vi.hoisted(() => {
  const deviceState = {
    ephemeralKeyPairSecretKey: undefined as unknown,
    ephemeralPublicKey: undefined as unknown,
    networkData: {} as Record<string, { nonce?: string }>,
    initializeForChain: vi.fn(),
  }
  const useDeviceStoreMock = Object.assign(vi.fn(), {
    getState: vi.fn(() => deviceState),
    setState: vi.fn((partial: Record<string, unknown>) => {
      Object.assign(deviceState, partial)
    }),
  })

  return {
    logger: {
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      debug: vi.fn(),
    },
    mocks: {
      deviceState,
      useDeviceStoreMock,
      storeJwt: vi.fn(),
      exchangeCodeForToken: vi.fn(),
      getCurrentTenantId: vi.fn(),
      isAvailableTenantId: vi.fn(),
      createLogger: vi.fn(),
      getAuthRequest: vi.fn(),
      openPopupWindow: vi.fn(),
      ensureMessageId: vi.fn(),
      extractAuthCode: vi.fn(),
      getCurrentChain: vi.fn(),
      getCurrentChainFromStorage: vi.fn(),
      sendAuthError: vi.fn(),
      sendExtensionAuthSuccess: vi.fn(),
      checkKeeperUnlocked: vi.fn(),
      getEphemeralKeyPairSecretKeyFromStorage: vi.fn(),
      setPendingAuthAfterUnlock: vi.fn(),
      isAuthFlowCancelled: vi.fn(),
      recordLoginSuccess: vi.fn(),
      recordLoginFailure: vi.fn(),
      prefetchIdTokenVerification: vi.fn(),
      warmApiConnection: vi.fn(),
    },
  }
})

vi.mock('@evevault/shared', () => ({
  getTenantConfig: () => ({ tier: 'live' }),
  storeJwt: mocks.storeJwt,
}))

vi.mock('@evevault/shared/auth', () => ({
  exchangeCodeForToken: mocks.exchangeCodeForToken,
  prefetchIdTokenVerification: mocks.prefetchIdTokenVerification,
  warmApiConnection: mocks.warmApiConnection,
}))

vi.mock('@evevault/shared/telemetry', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@evevault/shared/telemetry')>()
  return {
    loginStepOf: actual.loginStepOf,
    recordLoginSuccess: mocks.recordLoginSuccess,
    recordLoginFailure: mocks.recordLoginFailure,
  }
})

vi.mock('@evevault/shared/stores', () => ({
  getCurrentTenantId: mocks.getCurrentTenantId,
  isAvailableTenantId: mocks.isAvailableTenantId,
  useDeviceStore: mocks.useDeviceStoreMock,
}))

vi.mock('@evevault/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@evevault/shared/utils')>()
  return {
    ...actual,
    createLogger: () => logger,
  }
})

vi.mock('@/lib/background/services/oauthService', () => ({
  getAuthRequest: mocks.getAuthRequest,
}))

vi.mock('@/lib/background/services/popupWindow', () => ({
  openPopupWindow: mocks.openPopupWindow,
}))

vi.mock('../authHelpers', () => ({
  ensureMessageId: mocks.ensureMessageId,
  extractAuthCode: mocks.extractAuthCode,
  extractState: (url: string) => new URL(url).searchParams.get('state'),
  getCurrentChain: mocks.getCurrentChain,
  getCurrentChainFromStorage: mocks.getCurrentChainFromStorage,
  isAuthAccessDenied: (url: string) =>
    new URL(url).searchParams.get('error') === 'access_denied',
  isAuthFlowCancelled: mocks.isAuthFlowCancelled,
  sendAuthError: mocks.sendAuthError,
  sendExtensionAuthSuccess: mocks.sendExtensionAuthSuccess,
}))

vi.mock('../keeperHelpers', () => ({
  checkKeeperUnlocked: mocks.checkKeeperUnlocked,
  getEphemeralKeyPairSecretKeyFromStorage:
    mocks.getEphemeralKeyPairSecretKeyFromStorage,
}))

vi.mock('../pendingAuth', () => ({
  KEEPER_RETRY_DELAY_MS: 1,
  setPendingAuthAfterUnlock: mocks.setPendingAuthAfterUnlock,
}))

const TOKEN_RESPONSE: OAuthTokenResponse = {
  access_token: 'access-token',
  id_token: 'id-token',
  expires_in: 3600,
  scope: 'openid',
  token_type: 'Bearer',
  refresh_token: 'refresh-token',
  expires_at: 0,
}

const mockStoreJwt = vi.mocked(storeJwt)
const mockExchangeCodeForToken = vi.mocked(exchangeCodeForToken)
const mockUseDeviceStore = vi.mocked(useDeviceStore)
const mockGetAuthRequest = vi.mocked(getAuthRequest)
const mockOpenPopupWindow = vi.mocked(openPopupWindow)
const mockGetCurrentChainFromStorage = vi.mocked(getCurrentChainFromStorage)
const mockSendAuthError = vi.mocked(sendAuthError)
const mockSendExtensionAuthSuccess = vi.mocked(sendExtensionAuthSuccess)
const mockCheckKeeperUnlocked = vi.mocked(checkKeeperUnlocked)
const mockSetPendingAuthAfterUnlock = vi.mocked(setPendingAuthAfterUnlock)

function installChromeIdentityMock(responseUrl: string | undefined) {
  vi.stubGlobal('browser', {
    runtime: {
      lastError: undefined,
    },
    identity: {
      getRedirectURL: vi.fn(() => 'https://extension.example/callback'),
      launchWebAuthFlow: vi.fn(async () => responseUrl),
    },
  } as unknown as typeof browser)
}

function resetDeviceState() {
  mocks.deviceState.ephemeralKeyPairSecretKey = undefined
  mocks.deviceState.ephemeralPublicKey = undefined
  mocks.deviceState.networkData = {}
  mocks.deviceState.initializeForChain = vi.fn()
}

function makeMessage(overrides: Partial<MessageWithId> = {}): MessageWithId {
  return {
    id: 'message-id',
    ...overrides,
  }
}

describe('handleExtLogin', () => {
  beforeEach(() => {
    resetDeviceState()
    mocks.getCurrentTenantId.mockReturnValue('tenant-default')
    mocks.isAvailableTenantId.mockReturnValue(false)
    mocks.ensureMessageId.mockReturnValue('message-id')
    mocks.getCurrentChain.mockReturnValue('sui:testnet')
    mockGetCurrentChainFromStorage.mockResolvedValue('sui:testnet')
    mockOpenPopupWindow.mockResolvedValue(77)
    mockGetAuthRequest.mockResolvedValue({
      authUrl: new URL('https://auth.example/login'),
      codeVerifier: 'verifier',
      state: 'test-state',
    })
    mocks.extractAuthCode.mockReturnValue('auth-code')
    mockExchangeCodeForToken.mockResolvedValue(TOKEN_RESPONSE)
    mockStoreJwt.mockResolvedValue(undefined)
    installChromeIdentityMock(
      'https://extension.example/callback?code=auth-code&state=test-state',
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('opens the vault and sends an auth error when there is no stored device data', async () => {
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })
    mockOpenPopupWindow.mockResolvedValue(undefined)

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    expect(mockUseDeviceStore.setState).toHaveBeenCalledWith({
      isLocked: true,
    })
    expect(mockOpenPopupWindow).toHaveBeenCalledWith('popup')
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to open vault popup window',
    )
    expect(mockSendAuthError).toHaveBeenCalledWith('message-id', {
      message:
        'Please set up or unlock the vault in the window we opened, then try again.',
      vaultOpened: true,
    })
    expect(mockSetPendingAuthAfterUnlock).not.toHaveBeenCalled()
  })

  it('stores pending auth after retrying a locked vault with stored device data', async () => {
    vi.useFakeTimers()
    mocks.deviceState.ephemeralKeyPairSecretKey = { iv: 'iv', data: 'data' }
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })

    const promise = handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )
    await vi.advanceTimersByTimeAsync(301)
    await promise

    expect(mockOpenPopupWindow).toHaveBeenCalledWith('popup')
    expect(mockCheckKeeperUnlocked).toHaveBeenCalledTimes(3)
    expect(mockSetPendingAuthAfterUnlock).toHaveBeenCalledWith({
      id: 'message-id',
      type: 'ext',
      windowId: 77,
      tenantId: 'tenant-default',
    })
    expect(mockSendAuthError).not.toHaveBeenCalled()
  })

  it('sends an auth error when keeper is unlocked but no public key exists', async () => {
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: true })

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    expect(mockSendAuthError).toHaveBeenCalledWith('message-id', {
      message: 'Vault state is inconsistent. Please unlock the vault again.',
    })
    expect(mockGetAuthRequest).not.toHaveBeenCalled()
  })

  it('syncs public key bytes from keeper before starting OAuth', async () => {
    const publicKeyBytes = Array.from({ length: 32 }, (_, index) => index + 1)
    const storedSecretKey = { iv: 'iv', data: 'data' }
    mockCheckKeeperUnlocked.mockResolvedValue({
      unlocked: true,
      publicKeyBytes,
    })
    mocks.getEphemeralKeyPairSecretKeyFromStorage.mockResolvedValue(
      storedSecretKey,
    )
    mocks.deviceState.networkData = {
      'sui:testnet': { nonce: 'nonce-value' },
    }

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() => {
      expect(mockSendExtensionAuthSuccess).toHaveBeenCalledWith(
        'message-id',
        TOKEN_RESPONSE,
      )
    })
    expect(mockUseDeviceStore.setState).toHaveBeenCalledWith(
      expect.objectContaining({
        ephemeralPublicKeyBytes: publicKeyBytes,
        ephemeralKeyPairSecretKey: storedSecretKey,
        isLocked: false,
      }),
    )
    expect(mockGetAuthRequest).toHaveBeenCalledWith({
      tenantId: 'tenant-default',
      nonce: 'nonce-value',
    })
  })

  it('sends an auth error when keeper public key bytes are invalid', async () => {
    mockCheckKeeperUnlocked.mockResolvedValue({
      unlocked: true,
      publicKeyBytes: [1, 2, 3],
    })
    mocks.deviceState.networkData = {
      'sui:testnet': { nonce: 'nonce-value' },
    }

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    expect(mockSendAuthError).toHaveBeenCalledWith('message-id', {
      message: 'Failed to sync vault state. Please try unlocking again.',
    })
    expect(mockGetAuthRequest).not.toHaveBeenCalled()
  })

  it('uses an explicitly available tenant and completes OAuth successfully', async () => {
    mocks.isAvailableTenantId.mockReturnValue(true)
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = {
      'sui:testnet': { nonce: 'nonce-value' },
    }

    await handleExtLogin(
      makeMessage({ tenantId: 'tenant-explicit' }),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() => {
      expect(mockSendExtensionAuthSuccess).toHaveBeenCalledWith(
        'message-id',
        TOKEN_RESPONSE,
      )
    })
    expect(mockGetAuthRequest).toHaveBeenCalledWith({
      tenantId: 'tenant-explicit',
      nonce: 'nonce-value',
    })
    expect(mockExchangeCodeForToken).toHaveBeenCalledWith(
      'auth-code',
      'https://extension.example/callback',
      'tenant-explicit',
      { codeVerifier: 'verifier', nonce: 'nonce-value' },
    )
    expect(mockStoreJwt).toHaveBeenCalledWith(TOKEN_RESPONSE)
    expect(mocks.recordLoginSuccess).toHaveBeenCalledWith(
      'ext_popup',
      expect.any(Number),
    )
    expect(mocks.recordLoginFailure).not.toHaveBeenCalled()
  })

  it('initializes device data when the current chain has no nonce yet', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = { 'sui:testnet': {} }
    mocks.deviceState.initializeForChain = vi.fn(async (chain: string) => {
      mocks.deviceState.networkData[chain] = { nonce: 'initialized-nonce' }
    })

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() => {
      expect(mockGetAuthRequest).toHaveBeenCalledWith({
        tenantId: 'tenant-default',
        nonce: 'initialized-nonce',
      })
    })
  })

  it('aborts OAuth when the network changes before token storage', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = {
      'sui:testnet': { nonce: 'nonce-value' },
    }
    mockGetCurrentChainFromStorage
      .mockResolvedValueOnce('sui:testnet')
      .mockResolvedValueOnce('sui:devnet')

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() => {
      expect(mockSendAuthError).toHaveBeenCalledWith('message-id', {
        message:
          'Network was switched during login. Please try logging in again.',
      })
    })
    expect(mockStoreJwt).not.toHaveBeenCalled()
    expect(mockSendExtensionAuthSuccess).not.toHaveBeenCalled()
    expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
      'ext_popup',
      'done',
      'error',
    )
  })

  it('sends auth error when launchWebAuthFlow rejects', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = { 'sui:testnet': { nonce: 'nonce-value' } }
    const rejection = { message: 'User cancelled' }
    vi.stubGlobal('browser', {
      runtime: {},
      identity: {
        getRedirectURL: vi.fn(() => 'https://extension.example/callback'),
        launchWebAuthFlow: vi.fn(async () => {
          throw rejection
        }),
      },
    } as unknown as typeof browser)

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() => {
      expect(mockSendAuthError).toHaveBeenCalledWith('message-id', rejection)
    })
    expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
      'ext_popup',
      'idp',
      'error',
    )
  })

  it('records a cancelled sign-in as a cancel at the identity provider', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = { 'sui:testnet': { nonce: 'nonce-value' } }
    mocks.isAuthFlowCancelled.mockReturnValue(true)
    vi.stubGlobal('browser', {
      runtime: {},
      identity: {
        getRedirectURL: vi.fn(() => 'https://extension.example/callback'),
        launchWebAuthFlow: vi.fn(async () => {
          throw new Error('The user did not approve access.')
        }),
      },
    } as unknown as typeof browser)

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() => {
      expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
        'ext_popup',
        'idp',
        'cancel',
      )
    })
    expect(mocks.recordLoginSuccess).not.toHaveBeenCalled()
  })

  it('sends auth error when OAuth response URL is missing', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = { 'sui:testnet': { nonce: 'nonce-value' } }
    installChromeIdentityMock(undefined)

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() => {
      expect(mockSendAuthError).toHaveBeenCalledWith('message-id', {
        message: 'No response URL received',
      })
    })
    expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
      'ext_popup',
      'idp',
      'error',
    )
  })

  it('sends auth error when no auth code is found in the response URL', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = { 'sui:testnet': { nonce: 'nonce-value' } }
    mocks.extractAuthCode.mockReturnValue(null)

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() => {
      expect(mockSendAuthError).toHaveBeenCalledWith('message-id', {
        message: 'No authorization code received',
      })
    })
    expect(mockExchangeCodeForToken).not.toHaveBeenCalled()
    expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
      'ext_popup',
      'idp',
      'error',
    )
  })

  it('records a cancel when the user declines at the sign-in page', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = { 'sui:testnet': { nonce: 'nonce-value' } }
    mocks.extractAuthCode.mockReturnValue(null)
    installChromeIdentityMock(
      'https://extension.example/callback?error=access_denied&state=test-state',
    )

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() =>
      expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
        'ext_popup',
        'idp',
        'cancel',
      ),
    )
    expect(mockSendAuthError).toHaveBeenCalledWith('message-id', {
      message: 'The user did not approve access.',
    })
  })

  it('sends auth error when token exchange throws', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = { 'sui:testnet': { nonce: 'nonce-value' } }
    mockExchangeCodeForToken.mockRejectedValue(new Error('network error'))

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() => {
      expect(mockSendAuthError).toHaveBeenCalledWith(
        'message-id',
        new Error('network error'),
      )
    })
    expect(mockStoreJwt).not.toHaveBeenCalled()
  })

  it('records the step a failed token exchange stopped at', async () => {
    const { tagLoginStep } = await vi.importActual<
      typeof import('@evevault/shared/telemetry')
    >('@evevault/shared/telemetry')
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = { 'sui:testnet': { nonce: 'nonce-value' } }
    mockExchangeCodeForToken.mockRejectedValue(
      tagLoginStep(new Error('token request failed'), 'token_exchange'),
    )

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    await vi.waitFor(() => {
      expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
        'ext_popup',
        'token_exchange',
        'error',
      )
    })
  })

  it('sends auth error when nonce initialization fails', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = {}
    mocks.deviceState.initializeForChain = vi
      .fn()
      .mockRejectedValue(new Error('init failed'))

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    expect(mockSendAuthError).toHaveBeenCalledWith('message-id', {
      message: 'Could not prepare sign-in. Please try again.',
    })
    expect(mockGetAuthRequest).not.toHaveBeenCalled()
  })

  it('sends auth error when nonce is still null after initialization', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = {}
    mocks.deviceState.initializeForChain = vi.fn(async () => {
      // initializeForChain succeeds but leaves networkData empty
    })

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )

    expect(mockSendAuthError).toHaveBeenCalledWith('message-id', {
      message: 'Could not prepare sign-in. Please try again.',
    })
  })

  it('prefetches FusionAuth verification and warms the vault API before opening the IdP window', async () => {
    mocks.deviceState.ephemeralPublicKey = { existing: true }
    mocks.deviceState.networkData = { 'sui:testnet': { nonce: 'nonce-value' } }

    await handleExtLogin(
      makeMessage(),
      {} as Browser.runtime.MessageSender,
      vi.fn(),
    )
    await vi.waitFor(() => {
      expect(mockSendExtensionAuthSuccess).toHaveBeenCalled()
    })

    const launchOrder = vi.mocked(browser.identity.launchWebAuthFlow).mock
      .invocationCallOrder[0]
    expect(mocks.prefetchIdTokenVerification).toHaveBeenCalledWith(
      'tenant-default',
    )
    expect(mocks.warmApiConnection).toHaveBeenCalledWith('live')
    expect(
      mocks.prefetchIdTokenVerification.mock.invocationCallOrder[0],
    ).toBeLessThan(launchOrder)
    expect(mocks.warmApiConnection.mock.invocationCallOrder[0]).toBeLessThan(
      launchOrder,
    )
  })
})
