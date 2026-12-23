import { getJwt, getZkLoginAddress } from '@evevault/shared/auth'
import { DappErrorCode } from '@evevault/shared/types'
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'
import { generateNonce, generateRandomness } from '@mysten/sui/zklogin'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'wxt/browser'
import { connectDapp, handleDappLogin } from '../dappLogin'
import { checkKeeperUnlocked } from '../keeperHelpers'

// The promise overload of storage.local.get.
type StorageGet = (
  keys?: string | string[] | null,
) => Promise<Record<string, unknown>>

const { mocks, logger } = vi.hoisted(() => {
  const deviceState = {
    ephemeralKeyPairSecretKey: { iv: 'iv', data: 'data' } as {
      iv: string
      data: string
    } | null,
    ephemeralPublicKey: { flag: vi.fn() },
    networkData: {} as Record<string, { nonce?: string }>,
    initializeForChain: vi.fn(),
  }

  return {
    logger: {
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      debug: vi.fn(),
    },
    mocks: {
      deviceState,
      useContextStore: {
        getState: vi.fn(() => ({
          chain: 'sui:testnet',
          tenantId: 'tenant-id',
        })),
      },
      rehydrateDeviceStore: vi.fn(),
      useDeviceStore: Object.assign(vi.fn(), {
        getState: vi.fn(() => deviceState),
        setState: vi.fn((partial: Record<string, unknown>) => {
          Object.assign(deviceState, partial)
        }),
      }),
      getJwt: vi.fn(),
      getZkLoginAddress: vi.fn(),
      exchangeCodeForToken: vi.fn(),
      resetZkLoginStateUnlessSameAccount: vi.fn(),
      storeJwt: vi.fn(),
      getAuthRequest: vi.fn(),
      openPopupWindow: vi.fn(),
      sendToKeeper: vi.fn(),
      checkKeeperUnlocked: vi.fn(),
      getEphemeralKeyPairSecretKeyFromStorage: vi.fn(),
      addPendingDappId: vi.fn(),
      setPendingAuthAfterUnlock: vi.fn(),
      setPendingAuthWindowId: vi.fn(),
      takePendingAttempt: vi.fn(),
      sendPendingAuthError: vi.fn(),
      recordCount: vi.fn(),
      requestConnectApproval: vi.fn(),
      recordLoginSuccess: vi.fn(),
      recordLoginFailure: vi.fn(),
    },
  }
})

vi.mock('@evevault/shared/telemetry', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@evevault/shared/telemetry')>()
  return {
    loginStepOf: actual.loginStepOf,
    recordCount: mocks.recordCount,
    recordDuration: vi.fn(),
    recordLoginSuccess: mocks.recordLoginSuccess,
    recordLoginFailure: mocks.recordLoginFailure,
  }
})

vi.mock('@evevault/shared', () => ({
  storeJwt: mocks.storeJwt,
}))

vi.mock('@evevault/shared/auth', () => ({
  exchangeCodeForToken: mocks.exchangeCodeForToken,
  getJwt: mocks.getJwt,
  getZkLoginAddress: mocks.getZkLoginAddress,
  resetZkLoginStateUnlessSameAccount: mocks.resetZkLoginStateUnlessSameAccount,
}))

vi.mock('@evevault/shared/stores', () => ({
  rehydrateDeviceStore: mocks.rehydrateDeviceStore,
  useContextStore: mocks.useContextStore,
  useDeviceStore: mocks.useDeviceStore,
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

vi.mock('../connectApproval', () => ({
  requestConnectApproval: mocks.requestConnectApproval,
}))

vi.mock('../keeperHelpers', () => ({
  checkKeeperUnlocked: mocks.checkKeeperUnlocked,
  getEphemeralKeyPairSecretKeyFromStorage:
    mocks.getEphemeralKeyPairSecretKeyFromStorage,
}))

vi.mock('../pendingAuth', () => ({
  addPendingDappId: mocks.addPendingDappId,
  KEEPER_RETRY_DELAY_MS: 1,
  setPendingAuthAfterUnlock: mocks.setPendingAuthAfterUnlock,
  setPendingAuthWindowId: mocks.setPendingAuthWindowId,
  takePendingAttempt: mocks.takePendingAttempt,
  sendPendingAuthError: mocks.sendPendingAuthError,
}))

vi.mock('../../vaultHandlers', () => ({
  sendToKeeper: mocks.sendToKeeper,
}))

const mockGetJwt = vi.mocked(getJwt)
const mockGetZkLoginAddress = vi.mocked(getZkLoginAddress)
const mockCheckKeeperUnlocked = vi.mocked(checkKeeperUnlocked)

function installBrowserMock() {
  vi.stubGlobal('browser', {
    tabs: {
      sendMessage: vi.fn(async () => undefined),
    },
    identity: {
      getRedirectURL: vi.fn(() => 'chrome-extension://extension-id/callback'),
      launchWebAuthFlow: vi.fn(),
    },
    runtime: {
      lastError: undefined,
    },
    storage: {
      local: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => undefined),
      },
    },
  } as unknown as typeof browser)
}

describe('handleDappLogin', () => {
  beforeEach(() => {
    installBrowserMock()
    vi.clearAllMocks()
    mocks.deviceState.ephemeralKeyPairSecretKey = { iv: 'iv', data: 'data' }
    mocks.deviceState.ephemeralPublicKey = { flag: vi.fn() }
    mocks.deviceState.networkData = {}
    mocks.useContextStore.getState.mockReturnValue({
      chain: 'sui:testnet',
      tenantId: 'tenant-id',
    })
    mocks.useDeviceStore.getState.mockReturnValue(mocks.deviceState)
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: true })
    mocks.addPendingDappId.mockReturnValue(false)
    mocks.setPendingAuthAfterUnlock.mockReturnValue(1)
    mocks.takePendingAttempt.mockReturnValue(null)
    mocks.requestConnectApproval.mockResolvedValue('approved')
    mockGetJwt.mockResolvedValue({
      access_token: 'access-token',
      id_token: 'id-token',
      expires_in: 3600,
      scope: 'openid',
      token_type: 'Bearer',
    })
    mockGetZkLoginAddress.mockResolvedValue({
      address: '0xzk',
      publicKey: 'AQID',
      salt: '99',
    })
  })

  it('sends dApps account metadata without OAuth token material', async () => {
    await handleDappLogin(
      { id: 'connect-id' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        url: 'https://dapp.example/connect',
        tab: {
          id: 42,
          url: 'https://dapp.example/connect',
          title: 'Example dApp',
        },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      42,
    )

    expect(mockGetZkLoginAddress).toHaveBeenCalledWith({
      jwt: 'access-token',
    })
    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
      42,
      {
        id: 'connect-id',
        type: 'auth_success',
        chain: 'sui:testnet',
        address: '0xzk',
        publicKey: 'AQID',
      },
      { documentId: 'doc-1' },
    )
    expect(browser.tabs.sendMessage).not.toHaveBeenCalledWith(
      42,
      expect.objectContaining({
        token: expect.anything(),
      }),
      { documentId: 'doc-1' },
    )
  })

  it('delivers a resumed connect only to the stored document', async () => {
    await connectDapp({
      id: 'resumed-id',
      additionalIds: ['extra-id'],
      target: { tabId: 42, documentId: 'doc-9' },
      dappContext: { origin: 'https://dapp.example' },
    })

    const calls = vi.mocked(browser.tabs.sendMessage).mock.calls
    expect(
      calls.map(([tabId, message, options]) => [
        tabId,
        (message as { id: string }).id,
        options,
      ]),
    ).toEqual([
      [42, 'resumed-id', { documentId: 'doc-9' }],
      [42, 'extra-id', { documentId: 'doc-9' }],
    ])
  })

  it('drops a connect whose sender has no documentId without replying', async () => {
    await handleDappLogin(
      { id: 'no-doc' },
      {
        origin: 'https://dapp.example',
        tab: { id: 42, url: 'https://dapp.example/connect' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      42,
    )

    expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
    expect(mockCheckKeeperUnlocked).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(
      'Dropping connect without a sender documentId',
      { tabId: 42 },
    )
  })

  it('rejects an invalid page origin with an error to the sender document only', async () => {
    await handleDappLogin(
      { id: 'bad-origin' },
      {
        origin: 'chrome-extension://other-extension',
        documentId: 'doc-1',
        tab: { id: 42 },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      42,
    )

    expect(browser.tabs.sendMessage).toHaveBeenCalledTimes(1)
    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
      42,
      expect.objectContaining({
        id: 'bad-origin',
        type: 'auth_error',
        error: expect.objectContaining({
          message: 'Connect requests must come from a valid web page origin.',
        }),
      }),
      { documentId: 'doc-1' },
    )
    expect(mockCheckKeeperUnlocked).not.toHaveBeenCalled()
  })

  it('ignores additionalIds supplied by the page', async () => {
    await handleDappLogin(
      { id: 'connect-id', additionalIds: ['injected-id'] } as never,
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 42, url: 'https://dapp.example/connect' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      42,
    )

    const sentIds = vi
      .mocked(browser.tabs.sendMessage)
      .mock.calls.map(([, message]) => (message as { id: string }).id)
    expect(sentIds).toEqual(['connect-id'])
  })

  it('silently returns without sending to tab when sender has no tab id', async () => {
    await handleDappLogin(
      { id: 'no-tab' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
      } as Browser.runtime.MessageSender,
      vi.fn(),
      undefined,
    )

    expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
    expect(mockCheckKeeperUnlocked).not.toHaveBeenCalled()
    expect(mocks.openPopupWindow).not.toHaveBeenCalled()
  })

  it('sends auth_error to the tab when the keeper is locked and there is no device data', async () => {
    mocks.deviceState.ephemeralKeyPairSecretKey = null
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })
    mocks.openPopupWindow.mockResolvedValue(55)

    await handleDappLogin(
      { id: 'locked-req' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 10, url: 'https://dapp.example/' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      10,
    )

    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
      10,
      expect.objectContaining({
        id: 'locked-req',
        type: 'auth_error',
        error: expect.objectContaining({
          vaultOpened: true,
          message: expect.stringContaining('set up or unlock'),
        }),
      }),
      { documentId: 'doc-1' },
    )
  })

  it('deduplicates a second connect from the same tab when one is already pending', async () => {
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })
    mocks.deviceState.ephemeralKeyPairSecretKey = { iv: 'iv', data: 'data' }
    mocks.addPendingDappId.mockReturnValue(true)

    await handleDappLogin(
      { id: 'dup-req' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 20, url: 'https://dapp.example/' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      20,
    )

    expect(mocks.addPendingDappId).toHaveBeenCalledWith(
      { tabId: 20, documentId: 'doc-1' },
      'dup-req',
      expect.objectContaining({ origin: 'https://dapp.example' }),
    )
    expect(mocks.openPopupWindow).not.toHaveBeenCalled()
    expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
  })

  it('records the sender document and context when parking a connect for vault unlock', async () => {
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })
    mocks.openPopupWindow.mockResolvedValue(77)

    await handleDappLogin(
      { id: 'locked-with-device' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 30, url: 'https://dapp.example/app' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      30,
    )

    expect(mocks.setPendingAuthAfterUnlock).toHaveBeenCalledWith({
      id: 'locked-with-device',
      type: 'dapp',
      target: { tabId: 30, documentId: 'doc-1' },
      dappContext: expect.objectContaining({
        origin: 'https://dapp.example',
        url: 'https://dapp.example/app',
      }),
    })
    expect(mocks.setPendingAuthWindowId).toHaveBeenCalledWith(1, 77)
    expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
  })

  it('sends auth_error to every pending id when the popup fails to open', async () => {
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })
    mocks.openPopupWindow.mockResolvedValue(undefined)
    const pending = {
      id: 'retargeted-id',
      type: 'dapp' as const,
      target: { tabId: 7, documentId: 'doc-2' },
      dappContext: { origin: 'https://other.example' },
      additionalIds: ['extra-id'],
    }
    mocks.takePendingAttempt.mockReturnValue(pending)

    await handleDappLogin(
      { id: 'popup-fail' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 7, url: 'https://dapp.example/' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      7,
    )

    expect(mocks.takePendingAttempt).toHaveBeenCalledWith(1)
    // Errors go to every id at the document the pending now belongs to.
    expect(mocks.sendPendingAuthError).toHaveBeenCalledWith(
      pending,
      DappErrorCode.INTERNAL_ERROR,
      'Failed to open vault window. Please try again.',
    )
    expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
  })

  it('sends nothing when a late popup failure belongs to a replaced attempt', async () => {
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })
    mocks.openPopupWindow.mockResolvedValue(undefined)
    mocks.takePendingAttempt.mockReturnValue(null)

    await handleDappLogin(
      { id: 'stale' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 7, url: 'https://dapp.example/' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      7,
    )

    expect(mocks.takePendingAttempt).toHaveBeenCalledWith(1)
    expect(mocks.sendPendingAuthError).not.toHaveBeenCalled()
    expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
  })

  it('resumes a parked connect after unlock and replies to its document', async () => {
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })
    mocks.openPopupWindow.mockResolvedValue(77)

    await handleDappLogin(
      { id: 'parked-id' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 30, url: 'https://dapp.example/app' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      30,
    )
    expect(browser.tabs.sendMessage).not.toHaveBeenCalled()

    // Resume as checkPendingAuthAfterUnlock does, from the stored entry.
    const [parked] = mocks.setPendingAuthAfterUnlock.mock.calls[0]
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: true })
    await connectDapp({ ...parked, additionalIds: [] })

    expect(browser.tabs.sendMessage).toHaveBeenCalledTimes(1)
    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
      30,
      {
        id: 'parked-id',
        type: 'auth_success',
        chain: 'sui:testnet',
        address: '0xzk',
        publicKey: 'AQID',
      },
      { documentId: 'doc-1' },
    )
  })

  it('sends auth_error when the popup window fails to open (no device data)', async () => {
    mocks.deviceState.ephemeralKeyPairSecretKey = null
    mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })
    mocks.openPopupWindow.mockResolvedValue(undefined)

    await handleDappLogin(
      { id: 'popup-fail' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 7, url: 'https://dapp.example/' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      7,
    )

    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        type: 'auth_error',
        error: expect.objectContaining({
          message: expect.stringContaining('Failed to open vault window'),
        }),
      }),
      { documentId: 'doc-1' },
    )
  })

  it('retries keeper check and succeeds when unlocked on retry', async () => {
    mocks.deviceState.ephemeralKeyPairSecretKey = { iv: 'iv', data: 'data' }
    mockCheckKeeperUnlocked
      .mockResolvedValueOnce({ unlocked: false })
      .mockResolvedValueOnce({ unlocked: true, publicKeyBytes: undefined })
    mocks.deviceState.ephemeralPublicKey = { flag: vi.fn() }

    await handleDappLogin(
      { id: 'retry-req' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 42, url: 'https://dapp.example/' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      42,
    )

    expect(mockCheckKeeperUnlocked).toHaveBeenCalledTimes(2)
    expect(mocks.openPopupWindow).not.toHaveBeenCalled()
    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ type: 'auth_success' }),
      { documentId: 'doc-1' },
    )
  })

  it('sends auth_error when the zkLogin address lookup throws', async () => {
    mockGetZkLoginAddress.mockRejectedValue(
      new Error('zkLogin address request failed (401): unauthorized'),
    )

    await handleDappLogin(
      { id: 'zk-fail' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 42, url: 'https://dapp.example/' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      42,
    )

    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
      42,
      expect.objectContaining({
        id: 'zk-fail',
        type: 'auth_error',
        error: expect.objectContaining({
          message: expect.stringContaining('account metadata'),
        }),
      }),
      { documentId: 'doc-1' },
    )
  })

  it('sends auth_error when zkLogin address is missing from the response', async () => {
    mockGetZkLoginAddress.mockResolvedValue({
      address: undefined,
      publicKey: undefined,
      salt: undefined,
    } as unknown as Awaited<ReturnType<typeof getZkLoginAddress>>)

    await handleDappLogin(
      { id: 'zk-no-addr' },
      {
        origin: 'https://dapp.example',
        documentId: 'doc-1',
        tab: { id: 42, url: 'https://dapp.example/' },
      } as Browser.runtime.MessageSender,
      vi.fn(),
      42,
    )

    expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
      42,
      expect.objectContaining({
        type: 'auth_error',
        error: expect.objectContaining({
          message: expect.stringContaining('account metadata'),
        }),
      }),
      { documentId: 'doc-1' },
    )
  })

  describe('connect approval', () => {
    const sender = {
      origin: 'https://dapp.example',
      documentId: 'doc-1',
      tab: { id: 42, url: 'https://dapp.example/' },
    } as Browser.runtime.MessageSender

    it('asks the user before connecting a site for the first time', async () => {
      await handleDappLogin({ id: 'connect-id' }, sender, vi.fn(), 42)

      expect(mocks.requestConnectApproval).toHaveBeenCalledWith(
        expect.objectContaining({ origin: 'https://dapp.example' }),
        'sui:testnet',
      )
      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        expect.objectContaining({ type: 'auth_success', address: '0xzk' }),
        { documentId: 'doc-1' },
      )
    })

    it('grants nothing and reveals no account when the user refuses', async () => {
      mocks.requestConnectApproval.mockResolvedValue('rejected')

      await handleDappLogin({ id: 'connect-id' }, sender, vi.fn(), 42)

      expect(mockGetZkLoginAddress).not.toHaveBeenCalled()
      expect(browser.storage.local.set).not.toHaveBeenCalled()
      expect(browser.tabs.sendMessage).toHaveBeenCalledTimes(1)
      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          id: 'connect-id',
          type: 'auth_error',
          code: DappErrorCode.USER_REJECTED,
          error: { message: 'Connection request was rejected.' },
        },
        { documentId: 'doc-1' },
      )
    })

    it('reports another open approval instead of a refusal', async () => {
      mocks.requestConnectApproval.mockResolvedValue('busy')

      await handleDappLogin({ id: 'connect-id' }, sender, vi.fn(), 42)

      expect(mockGetZkLoginAddress).not.toHaveBeenCalled()
      expect(browser.storage.local.set).not.toHaveBeenCalled()
      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          id: 'connect-id',
          type: 'auth_error',
          code: DappErrorCode.BUSY,
          error: {
            message:
              'Another approval request is already open in EVE Vault. Answer or close it, then try again.',
          },
        },
        { documentId: 'doc-1' },
      )
    })

    it.each([
      [
        'failed' as const,
        DappErrorCode.INTERNAL_ERROR,
        'Could not open the connection approval. Please try again.',
      ],
      [
        'timeout' as const,
        DappErrorCode.TIMEOUT,
        'Connection request timed out.',
      ],
    ])('tells the site its own code when the approval ends as %s', async (answer, code, message) => {
      mocks.requestConnectApproval.mockResolvedValue(answer)

      await handleDappLogin({ id: 'connect-id' }, sender, vi.fn(), 42)

      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        { id: 'connect-id', type: 'auth_error', code, error: { message } },
        { documentId: 'doc-1' },
      )
    })

    it('asks again when a connected site is disconnected during the account lookup', async () => {
      const connected = {
        dappPermissions: {
          'https://dapp.example': {
            origin: 'https://dapp.example',
            chains: ['sui:testnet'],
            connectedAt: 1,
            updatedAt: 1,
          },
        },
      }
      vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValue(
        connected,
      )
      mockGetZkLoginAddress.mockImplementation(async () => {
        vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValue({})
        return { address: '0xzk', publicKey: 'AQID', salt: '99' }
      })
      mocks.requestConnectApproval.mockResolvedValue('rejected')

      await handleDappLogin({ id: 'connect-id' }, sender, vi.fn(), 42)

      expect(mocks.requestConnectApproval).toHaveBeenCalledTimes(1)
      expect(browser.storage.local.set).not.toHaveBeenCalled()
      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        expect.objectContaining({ type: 'auth_error' }),
        { documentId: 'doc-1' },
      )
    })

    it('does not ask again for a site already connected on the chain', async () => {
      vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValue({
        dappPermissions: {
          'https://dapp.example': {
            origin: 'https://dapp.example',
            chains: ['sui:testnet'],
            connectedAt: 1,
            updatedAt: 1,
          },
        },
      })

      await handleDappLogin({ id: 'connect-id' }, sender, vi.fn(), 42)

      expect(mocks.requestConnectApproval).not.toHaveBeenCalled()
      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        expect.objectContaining({ type: 'auth_success' }),
        { documentId: 'doc-1' },
      )
    })
  })

  describe('silent connect', () => {
    const sender = {
      origin: 'https://dapp.example',
      documentId: 'doc-1',
      tab: { id: 42, url: 'https://dapp.example/' },
    } as Browser.runtime.MessageSender

    function seedPermission(chains: string[]) {
      vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValue({
        dappPermissions: {
          'https://dapp.example': {
            origin: 'https://dapp.example',
            chains,
            connectedAt: 1,
            updatedAt: 1,
          },
        },
      })
    }

    function connectSilently() {
      return handleDappLogin(
        { id: 'silent-id', silent: true },
        sender,
        vi.fn(),
        42,
      )
    }

    function expectDeclined(code: DappErrorCode, reason: string) {
      expect(browser.tabs.sendMessage).toHaveBeenCalledTimes(1)
      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          id: 'silent-id',
          type: 'auth_error',
          code,
          error: { message: `Silent connect declined: ${reason}.` },
        },
        { documentId: 'doc-1' },
      )
      expect(mocks.openPopupWindow).not.toHaveBeenCalled()
      expect(mocks.addPendingDappId).not.toHaveBeenCalled()
      expect(mocks.setPendingAuthAfterUnlock).not.toHaveBeenCalled()
      expect(browser.identity.launchWebAuthFlow).not.toHaveBeenCalled()
    }

    it('declines an origin with no stored permission before checking the vault', async () => {
      await connectSilently()

      expectDeclined(DappErrorCode.NOT_CONNECTED, 'site not connected')
      expect(mockCheckKeeperUnlocked).not.toHaveBeenCalled()
    })

    it('declines an origin permitted only on another chain', async () => {
      seedPermission(['sui:devnet'])

      await connectSilently()

      expectDeclined(DappErrorCode.NOT_CONNECTED, 'site not connected')
    })

    it('declines a permitted origin while the vault is locked without parking it', async () => {
      seedPermission(['sui:testnet'])
      mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })

      await connectSilently()

      expectDeclined(DappErrorCode.VAULT_LOCKED, 'vault is locked')
      expect(mocks.useDeviceStore.setState).not.toHaveBeenCalledWith({
        isLocked: true,
      })
    })

    it('declines a permitted origin when the vault is not set up', async () => {
      seedPermission(['sui:testnet'])
      mocks.deviceState.ephemeralKeyPairSecretKey = null
      mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })

      await connectSilently()

      expectDeclined(DappErrorCode.VAULT_LOCKED, 'vault is not set up')
    })

    it('declines a permitted origin when there is no session instead of starting OAuth', async () => {
      seedPermission(['sui:testnet'])
      mockGetJwt.mockResolvedValue(null)

      await connectSilently()

      expectDeclined(DappErrorCode.NOT_LOGGED_IN, 'not signed in')
      expect(mocks.getAuthRequest).not.toHaveBeenCalled()
    })

    it('connects a permitted origin from the existing session without UI', async () => {
      seedPermission(['sui:testnet'])

      await connectSilently()

      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          id: 'silent-id',
          type: 'auth_success',
          chain: 'sui:testnet',
          address: '0xzk',
          publicKey: 'AQID',
        },
        { documentId: 'doc-1' },
      )
      expect(mocks.openPopupWindow).not.toHaveBeenCalled()
      expect(browser.identity.launchWebAuthFlow).not.toHaveBeenCalled()
      expect(browser.storage.local.set).not.toHaveBeenCalled()
    })

    it('declines without restoring the permission when the site disconnects during the account lookup', async () => {
      seedPermission(['sui:testnet'])
      mockGetZkLoginAddress.mockImplementation(async () => {
        vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValue({})
        return { address: '0xzk', publicKey: 'AQID', salt: '99' }
      })

      await connectSilently()

      expectDeclined(DappErrorCode.NOT_CONNECTED, 'site not connected')
      expect(browser.storage.local.set).not.toHaveBeenCalled()
    })

    it('treats a non-boolean silent flag as an interactive connect', async () => {
      mockCheckKeeperUnlocked.mockResolvedValue({ unlocked: false })
      mocks.openPopupWindow.mockResolvedValue(77)

      await handleDappLogin(
        { id: 'silent-id', silent: 'true' },
        sender,
        vi.fn(),
        42,
      )

      expect(mocks.setPendingAuthAfterUnlock).toHaveBeenCalled()
      expect(mocks.openPopupWindow).toHaveBeenCalledWith('popup')
    })
  })

  describe('OAuth connect', () => {
    const REDIRECT = 'chrome-extension://extension-id/callback'

    beforeEach(() => {
      mockGetJwt.mockResolvedValue(null)
      mocks.deviceState.networkData = { 'sui:testnet': { nonce: 'nonce' } }
      mocks.getAuthRequest.mockResolvedValue({
        authUrl: new URL('https://idp.example/auth'),
        codeVerifier: 'verifier',
        state: 'state-1',
      })
    })

    async function connectWithAuthFlow(
      flow: Promise<string>,
      reply: 'auth_error' | 'auth_success' = 'auth_error',
    ) {
      vi.mocked(
        browser.identity.launchWebAuthFlow as (
          details: Browser.identity.WebAuthFlowDetails,
        ) => Promise<string | undefined>,
      ).mockReturnValue(flow)
      await handleDappLogin(
        { id: 'oauth' },
        {
          origin: 'https://dapp.example',
          documentId: 'doc-1',
          tab: { id: 42, url: 'https://dapp.example/' },
        } as Browser.runtime.MessageSender,
        vi.fn(),
        42,
      )
      await vi.waitFor(() =>
        expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
          42,
          expect.objectContaining({ id: 'oauth', type: reply }),
          { documentId: 'doc-1' },
        ),
      )
    }

    it.each([
      [
        'the user cancels sign-in',
        () => Promise.reject(new Error('The user did not approve access.')),
        'rejected',
        'cancel',
      ],
      [
        'the user cancels sign-in on Firefox',
        () => Promise.reject(new Error('User cancelled or denied access.')),
        'rejected',
        'cancel',
      ],
      [
        'the sign-in page fails to load',
        () =>
          Promise.reject(new Error('Authorization page could not be loaded.')),
        'error',
        'error',
      ],
      [
        'the state does not match',
        () => Promise.resolve(`${REDIRECT}?code=code&state=other`),
        'error',
        'error',
      ],
      [
        'the response has no code',
        () => Promise.resolve(`${REDIRECT}?state=state-1`),
        'error',
        'error',
      ],
      [
        'the user declining at the sign-in page',
        () => Promise.resolve(`${REDIRECT}?error=access_denied&state=state-1`),
        'rejected',
        'cancel',
      ],
    ])('records %s as %s', async (_label, flow, outcome, loginOutcome) => {
      await connectWithAuthFlow(flow())

      expect(mocks.recordCount).toHaveBeenCalledWith(
        'vault_sign_requests_total',
        { action: 'connect', outcome },
      )
      expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
        'dapp_connect',
        'idp',
        loginOutcome,
      )
      expect(mocks.recordLoginSuccess).not.toHaveBeenCalled()
    })

    it('resets zkLogin state for the new account before storing its JWT', async () => {
      mocks.exchangeCodeForToken.mockResolvedValue({
        id_token: 'id-token',
        access_token: 'access-token',
      })
      const order: string[] = []
      mocks.resetZkLoginStateUnlessSameAccount.mockImplementation(async () => {
        order.push('reset')
      })
      mocks.storeJwt.mockImplementation(async () => {
        order.push('store')
      })

      await connectWithAuthFlow(
        Promise.resolve(`${REDIRECT}?code=code&state=state-1`),
        'auth_success',
      )

      expect(mocks.resetZkLoginStateUnlessSameAccount).toHaveBeenCalledWith(
        'id-token',
      )
      expect(order).toEqual(['reset', 'store'])
    })

    describe('stored nonce reuse', () => {
      const keeperKey = Ed25519Keypair.generate().getPublicKey()
      const keeperBytes = Array.from(keeperKey.toRawBytes())
      const randomness = generateRandomness()

      /** A stored nonce entry as the popup writes it at vault setup. */
      function storedEntry({
        key = keeperKey,
        expiresInMs = 60 * 60 * 1000,
      }: {
        key?: typeof keeperKey
        expiresInMs?: number
      } = {}) {
        return {
          nonce: generateNonce(key, 42, randomness),
          maxEpoch: '42',
          jwtRandomness: randomness,
          maxEpochTimestampMs: Date.now() + expiresInMs,
        }
      }

      async function connect() {
        // The IdP window stays open: these tests stop at the auth request.
        vi.mocked(
          browser.identity.launchWebAuthFlow as (
            details: Browser.identity.WebAuthFlowDetails,
          ) => Promise<string | undefined>,
        ).mockReturnValue(new Promise(() => {}))
        await handleDappLogin(
          { id: 'oauth' },
          {
            origin: 'https://dapp.example',
            documentId: 'doc-1',
            tab: { id: 42, url: 'https://dapp.example/' },
          } as Browser.runtime.MessageSender,
          vi.fn(),
          42,
        )
      }

      beforeEach(() => {
        mockCheckKeeperUnlocked.mockResolvedValue({
          unlocked: true,
          publicKeyBytes: keeperBytes,
        })
        mocks.deviceState.initializeForChain.mockImplementation(
          async (chain: string) => {
            mocks.deviceState.networkData[chain] = {
              nonce: 'regenerated-nonce',
            }
          },
        )
      })

      afterEach(() => {
        mocks.deviceState.initializeForChain.mockReset()
      })

      it('re-reads the persisted device store before checking the vault', async () => {
        await connect()

        expect(mocks.rehydrateDeviceStore).toHaveBeenCalledTimes(1)
        expect(
          mocks.rehydrateDeviceStore.mock.invocationCallOrder[0],
        ).toBeLessThan(mockCheckKeeperUnlocked.mock.invocationCallOrder[0])
      })

      it('reuses the nonce the popup stored since this worker last read the store', async () => {
        mocks.deviceState.networkData = {}
        const entry = storedEntry()
        mocks.rehydrateDeviceStore.mockImplementationOnce(async () => {
          mocks.deviceState.networkData = { 'sui:testnet': entry }
        })

        await connect()

        expect(mocks.deviceState.initializeForChain).not.toHaveBeenCalled()
        expect(mocks.getAuthRequest).toHaveBeenCalledWith({
          tenantId: 'tenant-id',
          nonce: entry.nonce,
        })
      })

      it('regenerates a stored nonce whose max epoch has passed', async () => {
        mocks.deviceState.networkData = {
          'sui:testnet': storedEntry({ expiresInMs: -1 }),
        }

        await connect()

        expect(mocks.deviceState.initializeForChain).toHaveBeenCalledWith(
          'sui:testnet',
        )
        expect(mocks.getAuthRequest).toHaveBeenCalledWith({
          tenantId: 'tenant-id',
          nonce: 'regenerated-nonce',
        })
      })

      it('regenerates a stored nonce bound to a different ephemeral key', async () => {
        mocks.deviceState.networkData = {
          'sui:testnet': storedEntry({
            key: Ed25519Keypair.generate().getPublicKey(),
          }),
        }

        await connect()

        expect(mocks.deviceState.initializeForChain).toHaveBeenCalledWith(
          'sui:testnet',
        )
        expect(mocks.getAuthRequest).toHaveBeenCalledWith({
          tenantId: 'tenant-id',
          nonce: 'regenerated-nonce',
        })
      })
    })

    it('records a completed sign-in with its duration', async () => {
      mocks.exchangeCodeForToken.mockResolvedValue({
        id_token: 'id-token',
        access_token: 'access-token',
      })

      await connectWithAuthFlow(
        Promise.resolve(`${REDIRECT}?code=code&state=state-1`),
        'auth_success',
      )

      expect(mocks.recordLoginSuccess).toHaveBeenCalledWith(
        'dapp_connect',
        expect.any(Number),
      )
      expect(mocks.recordLoginFailure).not.toHaveBeenCalled()
    })

    it('records a connection refused after sign-in as a cancellation', async () => {
      mocks.exchangeCodeForToken.mockResolvedValue({
        id_token: 'id-token',
        access_token: 'access-token',
      })
      mocks.requestConnectApproval.mockResolvedValue('rejected')

      await connectWithAuthFlow(
        Promise.resolve(`${REDIRECT}?code=code&state=state-1`),
      )

      expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
        'dapp_connect',
        'done',
        'cancel',
      )
      expect(mocks.recordLoginSuccess).not.toHaveBeenCalled()
    })

    it('records the step a failed token exchange stopped at', async () => {
      const { tagLoginStep } = await vi.importActual<
        typeof import('@evevault/shared/telemetry')
      >('@evevault/shared/telemetry')
      mocks.exchangeCodeForToken.mockRejectedValue(
        tagLoginStep(new Error('bad nonce'), 'jwt_verify'),
      )

      await connectWithAuthFlow(
        Promise.resolve(`${REDIRECT}?code=code&state=state-1`),
      )

      expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
        'dapp_connect',
        'jwt_verify',
        'error',
      )
    })

    it('records a failed account lookup as the zkLogin address step', async () => {
      mocks.exchangeCodeForToken.mockResolvedValue({
        id_token: 'id-token',
        access_token: 'access-token',
      })
      mockGetZkLoginAddress.mockRejectedValue(new Error('lookup failed'))

      await connectWithAuthFlow(
        Promise.resolve(`${REDIRECT}?code=code&state=state-1`),
      )

      expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
        'dapp_connect',
        'zklogin_address',
        'error',
      )
      expect(mocks.recordLoginSuccess).not.toHaveBeenCalled()
    })

    it('records a token response without an access token as the token exchange step', async () => {
      mocks.exchangeCodeForToken.mockResolvedValue({ id_token: 'id-token' })

      await connectWithAuthFlow(
        Promise.resolve(`${REDIRECT}?code=code&state=state-1`),
      )

      expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
        'dapp_connect',
        'token_exchange',
        'error',
      )
      expect(mockGetZkLoginAddress).not.toHaveBeenCalled()
    })

    it('records a failed token exchange as an error', async () => {
      mocks.exchangeCodeForToken.mockRejectedValue(new Error('exchange failed'))

      await connectWithAuthFlow(
        Promise.resolve(`${REDIRECT}?code=code&state=state-1`),
      )

      expect(mocks.recordCount).toHaveBeenCalledWith(
        'vault_sign_requests_total',
        { action: 'connect', outcome: 'error' },
      )
    })
  })
})
