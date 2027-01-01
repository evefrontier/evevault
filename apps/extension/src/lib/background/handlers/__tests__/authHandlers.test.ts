import { DappErrorCode } from '@evevault/shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { connectDapp } from '../auth/dappLogin'
import { handleExtLogin } from '../auth/extLogin'
import {
  clearPendingAuth,
  getPending,
  getPendingAndClear,
  sendPendingAuthError,
  takePendingDapp,
} from '../auth/pendingAuth'
import { checkPendingAuthAfterUnlock } from '../authHandlers'

const {
  logger,
  listeners,
  tabsGet,
  windowsRemove,
  deviceStoreSetState,
  deviceStoreHasHydrated,
  deviceStoreRehydrate,
} = vi.hoisted(() => {
  const listeners: {
    tabRemoved?: (tabId: number) => void
    windowRemoved?: (windowId: number) => void
  } = {}
  const tabsGet = vi.fn()
  const windowsRemove = vi.fn(async (_windowId: number): Promise<void> => {})
  const deviceStoreSetState = vi.fn()
  const deviceStoreHasHydrated = vi.fn(() => true)
  const deviceStoreRehydrate = vi.fn(async () => {})
  // authHandlers registers its tab and window listeners at import time.
  ;(globalThis as { browser?: unknown }).browser = {
    tabs: {
      get: tabsGet,
      onRemoved: {
        addListener: (listener: (tabId: number) => void) => {
          listeners.tabRemoved = listener
        },
      },
    },
    windows: {
      remove: windowsRemove,
      onRemoved: {
        addListener: (listener: (windowId: number) => void) => {
          listeners.windowRemoved = listener
        },
      },
    },
  }

  return {
    logger: {
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      debug: vi.fn(),
    },
    listeners,
    tabsGet,
    windowsRemove,
    deviceStoreSetState,
    deviceStoreHasHydrated,
    deviceStoreRehydrate,
  }
})

vi.mock('@evevault/shared/stores', () => ({
  useDeviceStore: {
    setState: deviceStoreSetState,
    persist: {
      hasHydrated: deviceStoreHasHydrated,
      rehydrate: deviceStoreRehydrate,
    },
  },
}))

vi.mock('@evevault/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@evevault/shared/utils')>()
  return {
    ...actual,
    createLogger: () => logger,
  }
})

vi.mock('../auth/dappLogin', () => ({
  connectDapp: vi.fn(async () => undefined),
  handleDappLogin: vi.fn(async () => undefined),
}))

vi.mock('../auth/extLogin', () => ({
  handleExtLogin: vi.fn(async () => undefined),
}))

vi.mock('../auth/webUnlock', () => ({
  handleWebUnlock: vi.fn(),
}))

vi.mock('../auth/pendingAuth', () => ({
  clearPendingAuth: vi.fn(),
  getPending: vi.fn(),
  getPendingAndClear: vi.fn(),
  sendPendingAuthError: vi.fn(),
  takePendingDapp: vi.fn(),
}))

const mockConnectDapp = vi.mocked(connectDapp)
const mockGetPendingAndClear = vi.mocked(getPendingAndClear)
const mockTakePendingDapp = vi.mocked(takePendingDapp)
const mockGetPending = vi.mocked(getPending)
const mockClearPendingAuth = vi.mocked(clearPendingAuth)
const mockSendPendingAuthError = vi.mocked(sendPendingAuthError)

const dappContext = {
  origin: 'https://dapp.example',
  url: 'https://dapp.example/connect',
  title: 'Example dApp',
}

describe('checkPendingAuthAfterUnlock (dapp)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    deviceStoreHasHydrated.mockReturnValue(true)
    mockGetPendingAndClear.mockReturnValue({
      id: 'connect-id',
      type: 'dapp',
      target: { tabId: 42, documentId: 'doc-1' },
      dappContext,
      additionalIds: ['connect-id-2'],
    })
  })

  it('resumes the connect with the document and context captured at request time', async () => {
    checkPendingAuthAfterUnlock()

    await vi.waitFor(() => expect(mockConnectDapp).toHaveBeenCalledTimes(1))
    expect(mockConnectDapp).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'connect-id',
        additionalIds: ['connect-id-2'],
        target: { tabId: 42, documentId: 'doc-1' },
        dappContext,
      }),
    )
    expect(tabsGet).not.toHaveBeenCalled()
    expect(windowsRemove).not.toHaveBeenCalled()
  })

  it('closes the unlock popup window after clearing pending state', async () => {
    let pendingCleared = false
    mockGetPendingAndClear.mockImplementationOnce(() => {
      pendingCleared = true
      return {
        id: 'connect-id',
        type: 'dapp',
        target: { tabId: 42, documentId: 'doc-1' },
        dappContext,
        windowId: 77,
        additionalIds: ['connect-id-2'],
      }
    })
    mockGetPending.mockImplementationOnce(() =>
      pendingCleared
        ? null
        : {
            id: 'connect-id',
            type: 'dapp',
            target: { tabId: 42, documentId: 'doc-1' },
            dappContext,
            windowId: 77,
            additionalIds: ['connect-id-2'],
          },
    )
    windowsRemove.mockImplementationOnce(async (windowId: number) => {
      listeners.windowRemoved?.(windowId)
    })

    checkPendingAuthAfterUnlock()

    await vi.waitFor(() => expect(mockConnectDapp).toHaveBeenCalledTimes(1))
    expect(deviceStoreSetState).toHaveBeenCalledWith({ isLocked: false })
    expect(deviceStoreRehydrate.mock.invocationCallOrder[0]).toBeLessThan(
      deviceStoreSetState.mock.invocationCallOrder[0],
    )
    expect(windowsRemove).toHaveBeenCalledWith(77)
    expect(mockClearPendingAuth).not.toHaveBeenCalled()
    expect(mockSendPendingAuthError).not.toHaveBeenCalled()
  })

  it('still connects, without writing isLocked, when storage cannot be read', async () => {
    deviceStoreHasHydrated.mockReturnValueOnce(false)

    checkPendingAuthAfterUnlock()

    await vi.waitFor(() => expect(mockConnectDapp).toHaveBeenCalledTimes(1))
    expect(deviceStoreSetState).not.toHaveBeenCalled()
  })

  it('still resumes the connect when closing the unlock popup rejects', async () => {
    mockGetPendingAndClear.mockReturnValueOnce({
      id: 'connect-id',
      type: 'dapp',
      target: { tabId: 42, documentId: 'doc-1' },
      dappContext,
      windowId: 88,
      additionalIds: [],
    })
    windowsRemove.mockRejectedValueOnce(new Error('No window with id: 88'))

    checkPendingAuthAfterUnlock()

    await vi.waitFor(() => expect(mockConnectDapp).toHaveBeenCalledTimes(1))
    await vi.waitFor(() =>
      expect(logger.debug).toHaveBeenCalledWith(
        'Failed to close unlock popup window',
        { windowId: 88, error: expect.any(Error) },
      ),
    )
    expect(mockSendPendingAuthError).not.toHaveBeenCalled()
  })

  it('still resumes the connect when closing the unlock popup throws synchronously', async () => {
    mockGetPendingAndClear.mockReturnValueOnce({
      id: 'connect-id',
      type: 'dapp',
      target: { tabId: 42, documentId: 'doc-1' },
      dappContext,
      windowId: 89,
      additionalIds: [],
    })
    windowsRemove.mockImplementationOnce(() => {
      throw new Error('windows.remove unavailable')
    })

    checkPendingAuthAfterUnlock()

    await vi.waitFor(() => expect(mockConnectDapp).toHaveBeenCalledTimes(1))
    expect(logger.debug).toHaveBeenCalledWith(
      'Failed to close unlock popup window',
      { windowId: 89, error: expect.any(Error) },
    )
    expect(mockSendPendingAuthError).not.toHaveBeenCalled()
  })

  it('logs and answers every waiting request when the resumed connect fails', async () => {
    mockConnectDapp.mockRejectedValueOnce(new Error('boom'))

    checkPendingAuthAfterUnlock()

    await vi.waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to resume dapp login after unlock',
        expect.any(Error),
      ),
    )
    expect(mockSendPendingAuthError).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'connect-id',
        additionalIds: ['connect-id-2'],
      }),
      DappErrorCode.INTERNAL_ERROR,
      'Sign-in failed. Please try again.',
    )
  })
})

describe('checkPendingAuthAfterUnlock (ext)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('answers the waiting popup when the resumed login fails', async () => {
    const pending = { id: 'ext-id', type: 'ext' as const }
    mockGetPendingAndClear.mockReturnValue(pending)
    vi.mocked(handleExtLogin).mockRejectedValueOnce(new Error('boom'))

    checkPendingAuthAfterUnlock()

    await vi.waitFor(() =>
      expect(mockSendPendingAuthError).toHaveBeenCalledWith(
        pending,
        DappErrorCode.INTERNAL_ERROR,
        'Sign-in failed. Please try again.',
      ),
    )
  })

  it('keeps the popup window open for extension-initiated logins', async () => {
    mockGetPendingAndClear.mockReturnValue({
      id: 'ext-id',
      type: 'ext' as const,
      windowId: 55,
    })

    checkPendingAuthAfterUnlock()

    await vi.waitFor(() => expect(handleExtLogin).toHaveBeenCalledTimes(1))
    expect(windowsRemove).not.toHaveBeenCalled()
  })
})

describe('tabs.onRemoved listener', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('drops the pending dapp login for the closed tab', () => {
    mockTakePendingDapp.mockReturnValue({
      id: 'connect-id',
      type: 'dapp',
      target: { tabId: 42, documentId: 'doc-1' },
      dappContext,
      additionalIds: [],
    })

    listeners.tabRemoved?.(42)

    expect(mockTakePendingDapp).toHaveBeenCalledWith(42)
    expect(logger.debug).toHaveBeenCalledWith(
      'Dropped pending dapp login for closed tab',
      { tabId: 42 },
    )
  })

  it('does nothing when no pending belongs to the closed tab', () => {
    mockTakePendingDapp.mockReturnValue(null)

    listeners.tabRemoved?.(7)

    expect(mockTakePendingDapp).toHaveBeenCalledWith(7)
    expect(logger.debug).not.toHaveBeenCalled()
  })
})

describe('windows.onRemoved listener', () => {
  const pending = {
    id: 'connect-id',
    type: 'dapp' as const,
    target: { tabId: 42, documentId: 'doc-1' },
    dappContext,
    windowId: 9,
    additionalIds: ['connect-id-2'],
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockGetPending.mockReturnValue(pending)
  })

  it('cancels the pending login when its unlock window is closed', () => {
    listeners.windowRemoved?.(9)

    expect(mockClearPendingAuth).toHaveBeenCalledTimes(1)
    expect(mockSendPendingAuthError).toHaveBeenCalledWith(
      pending,
      DappErrorCode.USER_REJECTED,
    )
  })

  it('ignores other windows closing', () => {
    listeners.windowRemoved?.(10)

    expect(mockClearPendingAuth).not.toHaveBeenCalled()
    expect(mockSendPendingAuthError).not.toHaveBeenCalled()
  })
})
