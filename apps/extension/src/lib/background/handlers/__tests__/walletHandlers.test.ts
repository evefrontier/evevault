import { WalletStandardMessageTypes } from '@evevault/shared'
import { DappErrorCode } from '@evevault/shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'wxt/browser'
import { handleApprovePopup } from '@/lib/background/handlers/walletHandlers'
import type { WalletActionMessage } from '@/lib/background/types'

// Constant requestId so tests can echo back the value the handler mints (it
// binds the popup result to windowId + requestId).
const TEST_REQUEST_ID = '11111111-1111-1111-1111-111111111111'

type StorageListener = (changes: {
  [key: string]: Browser.storage.StorageChange
}) => void
type WindowRemovedListener = (windowId: number) => void
// The promise overload of storage.local.get.
type StorageGet = (
  keys?: string | string[] | null,
) => Promise<Record<string, unknown>>

// windowId 99 (from mockOpenPopupWindow) + the minted requestId are bind a
// result to its request. They're identical across every positive test;
// negative tests override only the field under test (windowId / requestId).
const MATCHING_BINDING = { windowId: 99, requestId: TEST_REQUEST_ID }

function fireResult(wrapped: StorageListener, result: Record<string, unknown>) {
  wrapped({
    transactionResult: { newValue: { ...MATCHING_BINDING, ...result } },
  })
}

const {
  mockOpenPopupWindow,
  mockRequireDappPermission,
  mockRecordCount,
  mockRecordDuration,
  logMethods,
} = vi.hoisted(() => ({
  mockOpenPopupWindow: vi.fn(),
  mockRequireDappPermission: vi.fn(),
  mockRecordCount: vi.fn(),
  mockRecordDuration: vi.fn(),
  logMethods: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

vi.mock('@/lib/background/services/popupWindow', () => ({
  openPopupWindow: (action: string) => mockOpenPopupWindow(action),
}))

vi.mock('@/lib/background/services/dappPermissions', () => ({
  requireDappPermission: mockRequireDappPermission,
}))

vi.mock('@evevault/shared/auth', () => ({
  getStoredChain: async () => 'sui:devnet',
}))

vi.mock('@evevault/shared/telemetry', () => ({
  recordCount: mockRecordCount,
  recordDuration: mockRecordDuration,
}))

vi.mock('@evevault/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@evevault/shared/utils')>()
  return {
    ...actual,
    createLogger: () => logMethods,
  }
})

function installBrowserMock(
  storageListeners: StorageListener[],
  sendMessageImpl?: typeof browser.tabs.sendMessage,
  windowListeners: WindowRemovedListener[] = [],
) {
  vi.stubGlobal('browser', {
    windows: {
      get: vi.fn(async () => ({})),
      onRemoved: {
        addListener: vi.fn((fn: WindowRemovedListener) => {
          windowListeners.push(fn)
        }),
        removeListener: vi.fn((fn: WindowRemovedListener) => {
          const index = windowListeners.indexOf(fn)
          if (index >= 0) windowListeners.splice(index, 1)
        }),
      },
    },
    storage: {
      local: {
        set: vi.fn(async () => undefined),
        get: vi.fn(async () => ({})),
        remove: vi.fn(async () => undefined),
      },
      onChanged: {
        addListener: vi.fn((fn: StorageListener) => {
          storageListeners.push(fn)
        }),
        removeListener: vi.fn(),
      },
    },
    tabs: {
      sendMessage: sendMessageImpl ?? vi.fn(async () => undefined),
    },
  } as unknown as typeof browser)
}

describe('handleApprovePopup', () => {
  let storageListeners: StorageListener[]
  let windowListeners: WindowRemovedListener[]

  beforeEach(() => {
    storageListeners = []
    windowListeners = []
    mockOpenPopupWindow.mockResolvedValue(99)
    mockRequireDappPermission.mockResolvedValue({
      allowed: true,
      context: { origin: 'https://example.test' },
    })
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(TEST_REQUEST_ID)
    installBrowserMock(storageListeners, undefined, windowListeners)
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  async function getWrappedListener(
    message: WalletActionMessage,
    sender: {
      tab?: { id?: number }
      documentId?: string
    },
  ) {
    await handleApprovePopup(
      message,
      sender as Browser.runtime.MessageSender,
      vi.fn(),
    )
    const wrapped = storageListeners[storageListeners.length - 1]
    if (!wrapped) {
      throw new Error('expected storage onChanged listener to be registered')
    }
    return wrapped
  }

  describe('dApp permissions', () => {
    it('rejects signing when the requesting origin is not connected', async () => {
      mockRequireDappPermission.mockResolvedValueOnce({
        allowed: false,
        error: 'Connect this site to EVE Vault before requesting a signature.',
      })
      const sendResponse = vi.fn()

      const result = await handleApprovePopup(
        {
          id: 'req-denied',
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
        },
        {
          tab: { id: 42 },
          documentId: 'doc-1',
        } as Browser.runtime.MessageSender,
        sendResponse,
      )

      expect(result).toBe(false)
      expect(mockOpenPopupWindow).not.toHaveBeenCalled()
      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          type: 'sign_transaction_error',
          error:
            'Connect this site to EVE Vault before requesting a signature.',
          id: 'req-denied',
        },
        { documentId: 'doc-1' },
      )
      expect(sendResponse).toHaveBeenCalledWith({
        type: 'sign_transaction_error',
        error: 'Connect this site to EVE Vault before requesting a signature.',
        id: 'req-denied',
      })
    })

    it('checks permission on the chain the request names', async () => {
      const sender = { tab: { id: 42 } } as Browser.runtime.MessageSender

      await handleApprovePopup(
        {
          id: 'req-chain',
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
          chain: 'sui:testnet',
        },
        sender,
        vi.fn(),
      )

      expect(mockRequireDappPermission).toHaveBeenCalledWith(
        sender,
        'sui:testnet',
      )
    })

    it("checks permission on the vault's current chain when the request names none", async () => {
      const sender = { tab: { id: 42 } } as Browser.runtime.MessageSender

      await handleApprovePopup(
        {
          id: 'req-no-chain',
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
        },
        sender,
        vi.fn(),
      )

      expect(mockRequireDappPermission).toHaveBeenCalledWith(
        sender,
        'sui:devnet',
      )
    })
  })

  describe('when another approval is open', () => {
    it('refuses the request without opening a second popup or replacing the first', async () => {
      vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValue({
        pendingAction: { windowId: 5, requestId: 'r0', timestamp: Date.now() },
      })
      const sendResponse = vi.fn()

      const result = await handleApprovePopup(
        { id: 'req-2', action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        {
          tab: { id: 7 },
          documentId: 'doc-1',
        } as Browser.runtime.MessageSender,
        sendResponse,
      )

      expect(result).toBe(false)
      expect(mockOpenPopupWindow).not.toHaveBeenCalled()
      expect(browser.storage.local.set).not.toHaveBeenCalled()
      expect(sendResponse).toHaveBeenCalledWith({
        type: 'sign_transaction_error',
        error:
          'Another approval request is already open in EVE Vault. Answer or close it, then try again.',
        id: 'req-2',
      })
    })

    it('lets the next request through after a popup failed to open', async () => {
      mockOpenPopupWindow.mockResolvedValueOnce(undefined as unknown as number)
      const sender = {
        tab: { id: 7 },
        documentId: 'doc-1',
      } as Browser.runtime.MessageSender
      const message = { action: WalletStandardMessageTypes.SIGN_TRANSACTION }

      await handleApprovePopup(message, sender, vi.fn())
      const result = await handleApprovePopup(message, sender, vi.fn())

      expect(result).toBe(true)
      expect(mockOpenPopupWindow).toHaveBeenCalledTimes(2)
    })
  })

  describe('when opening the popup fails', () => {
    it('calls sendResponse with sign_transaction_error when windowId is falsy', async () => {
      mockOpenPopupWindow.mockResolvedValue(undefined as unknown as number)
      const sendResponse = vi.fn()

      const result = await handleApprovePopup(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        {
          tab: { id: 1 },
          documentId: 'doc-1',
        } as Browser.runtime.MessageSender,
        sendResponse,
      )

      expect(result).toBe(false)
      expect(sendResponse).toHaveBeenCalledWith({
        type: 'sign_transaction_error',
        error: 'Failed to open approval popup',
      })
      expect(logMethods.error).toHaveBeenCalled()
    })

    it.each([
      ['no tab', {}],
      ['a tab but no document', { tab: { id: 1 } }],
    ])('refuses a request from a sender with %s before opening the popup', async (_label, sender) => {
      const sendResponse = vi.fn()

      const result = await handleApprovePopup(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        sender as Browser.runtime.MessageSender,
        sendResponse,
      )

      expect(result).toBe(false)
      expect(mockOpenPopupWindow).not.toHaveBeenCalled()
      expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
      expect(sendResponse).toHaveBeenCalledWith({
        type: 'sign_transaction_error',
        error: 'Signing requests must come from an identifiable page.',
      })
    })

    it('calls sendResponse with Error message when openPopupWindow throws an Error', async () => {
      mockOpenPopupWindow.mockRejectedValue(new Error('popup crashed'))
      const sendResponse = vi.fn()

      const result = await handleApprovePopup(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        {
          tab: { id: 1 },
          documentId: 'doc-1',
        } as Browser.runtime.MessageSender,
        sendResponse,
      )

      expect(result).toBe(false)
      expect(sendResponse).toHaveBeenCalledWith({
        type: 'sign_transaction_error',
        error: 'popup crashed',
      })
    })

    it('calls sendResponse with the message when openPopupWindow throws a string', async () => {
      mockOpenPopupWindow.mockRejectedValue('boom')
      const sendResponse = vi.fn()

      await handleApprovePopup(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        {
          tab: { id: 1 },
          documentId: 'doc-1',
        } as Browser.runtime.MessageSender,
        sendResponse,
      )

      expect(sendResponse).toHaveBeenCalledWith({
        type: 'sign_transaction_error',
        error: 'boom',
        id: undefined,
      })
    })
  })

  describe('on transactionResult success', () => {
    it('sends sign_success for SIGN_TRANSACTION when status is signed', async () => {
      const wrapped = await getWrappedListener(
        {
          id: 's1',
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
        },
        { tab: { id: 42 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, {
        status: 'signed',
        bytes: new Uint8Array([1, 2]),
        signature: 'sig-bytes',
      })

      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          type: 'sign_success',
          bytes: new Uint8Array([1, 2]),
          signature: 'sig-bytes',
          id: 's1',
        },
        { documentId: 'doc-1' },
      )
      await vi.waitFor(() =>
        expect(browser.storage.local.remove).toHaveBeenCalledWith([
          'pendingAction',
          'transactionResult',
        ]),
      )
    })

    it('sends sign_and_execute_transaction_success when all required fields are present', async () => {
      const wrapped = await getWrappedListener(
        {
          id: 's2',
          action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
        },
        { tab: { id: 7 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, {
        status: 'signed_and_executed',
        bytes: new Uint8Array([9]),
        signature: 'sig',
        digest: 'dg',
        effects: 'fx',
      })

      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        7,
        {
          type: 'sign_and_execute_transaction_success',
          result: {
            bytes: new Uint8Array([9]),
            signature: 'sig',
            digest: 'dg',
            effects: 'fx',
          },
          id: 's2',
        },
        { documentId: 'doc-1' },
      )
    })

    it('sends outcome_unknown when an executed result is missing digest or effects', async () => {
      const wrapped = await getWrappedListener(
        {
          id: 's3',
          action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
        },
        { tab: { id: 7 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, {
        status: 'signed_and_executed',
        bytes: new Uint8Array([1]),
        signature: 'sig',
      })

      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        7,
        {
          type: 'sign_and_execute_transaction_error',
          code: DappErrorCode.OUTCOME_UNKNOWN,
          error:
            'The transaction was submitted, but its result is incomplete. Check it before retrying.',
          id: 's3',
        },
        { documentId: 'doc-1' },
      )
    })

    it('logs when tabs.sendMessage rejects on sign_success', async () => {
      const sendMessage = vi.fn(async () => {
        throw new Error('tab gone')
      })
      installBrowserMock(storageListeners, sendMessage)
      mockOpenPopupWindow.mockResolvedValue(99)

      const wrapped = await getWrappedListener(
        {
          id: 's4',
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
        },
        { tab: { id: 1 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, {
        status: 'signed',
        bytes: new Uint8Array([1]),
        signature: 'sig',
      })

      await vi.waitFor(() => {
        expect(logMethods.error).toHaveBeenCalledWith(
          'Failed to send message to tab',
          expect.objectContaining({ err: new Error('tab gone') }),
        )
      })
    })

    it('logs when tabs.sendMessage rejects for incomplete sign-and-execute result', async () => {
      const sendMessage = vi.fn(async () => {
        throw new Error('tab gone')
      })
      installBrowserMock(storageListeners, sendMessage)
      mockOpenPopupWindow.mockResolvedValue(99)

      const wrapped = await getWrappedListener(
        {
          id: 's5',
          action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
        },
        { tab: { id: 3 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, {
        status: 'signed_and_executed',
        bytes: new Uint8Array([1]),
        signature: 'sig',
      })

      await vi.waitFor(() => {
        expect(logMethods.error).toHaveBeenCalledWith(
          'Failed to send message to tab',
          expect.objectContaining({ err: new Error('tab gone') }),
        )
      })
    })

    it('logs when tabs.sendMessage rejects for sign-and-execute success', async () => {
      const sendMessage = vi.fn(async () => {
        throw new Error('tab gone')
      })
      installBrowserMock(storageListeners, sendMessage)
      mockOpenPopupWindow.mockResolvedValue(99)

      const wrapped = await getWrappedListener(
        {
          id: 's6',
          action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
        },
        { tab: { id: 3 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, {
        status: 'signed_and_executed',
        bytes: new Uint8Array([1]),
        signature: 'sig',
        digest: 'd',
        effects: 'e',
      })

      await vi.waitFor(() => {
        expect(logMethods.error).toHaveBeenCalledWith(
          'Failed to send message to tab',
          expect.objectContaining({ err: new Error('tab gone') }),
        )
      })
    })
  })

  describe('on transactionResult error', () => {
    async function fireTransactionError(
      message: WalletActionMessage,
      sender: { tab?: { id?: number }; documentId?: string } = {
        tab: { id: 42 },
        documentId: 'doc-1',
      },
      errorPayload: unknown = 'User said no',
    ) {
      const wrapped = await getWrappedListener(message, sender)
      fireResult(wrapped, { status: 'error', error: errorPayload })
    }

    it('maps SIGN_TRANSACTION to sign_transaction_error', async () => {
      await fireTransactionError({
        id: 'req-1',
        action: WalletStandardMessageTypes.SIGN_TRANSACTION,
      })

      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          type: 'sign_transaction_error',
          code: DappErrorCode.INTERNAL_ERROR,
          error: 'User said no',
          id: 'req-1',
        },
        { documentId: 'doc-1' },
      )
      expect(logMethods.warn).not.toHaveBeenCalled()
    })

    it('removeListener is called with the same handler reference as addListener', async () => {
      const wrapped = await getWrappedListener(
        {
          id: 'req-remove-pair',
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
        },
        { tab: { id: 42 }, documentId: 'doc-1' },
      )

      expect(storageListeners).toHaveLength(1)
      const registered = storageListeners[0]
      if (!registered) {
        throw new Error('expected registered storage listener')
      }

      fireResult(wrapped, { status: 'error', error: 'User said no' })

      expect(browser.storage.onChanged.removeListener).toHaveBeenCalledWith(
        registered,
      )
    })

    it('maps SIGN_PERSONAL_MESSAGE to sign_personal_message_error', async () => {
      await fireTransactionError({
        id: 'req-2',
        action: WalletStandardMessageTypes.SIGN_PERSONAL_MESSAGE,
      })

      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          type: 'sign_personal_message_error',
          code: DappErrorCode.INTERNAL_ERROR,
          error: 'User said no',
          id: 'req-2',
        },
        { documentId: 'doc-1' },
      )
      expect(logMethods.warn).not.toHaveBeenCalled()
    })

    it('normalizes structured error payloads before sending to the page', async () => {
      await fireTransactionError(
        {
          id: 'req-structured-error',
          action: WalletStandardMessageTypes.SIGN_PERSONAL_MESSAGE,
        },
        { tab: { id: 42 }, documentId: 'doc-1' },
        { message: 'approval object failure' },
      )

      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          type: 'sign_personal_message_error',
          code: DappErrorCode.INTERNAL_ERROR,
          error: 'approval object failure',
          id: 'req-structured-error',
        },
        { documentId: 'doc-1' },
      )
    })

    it('maps unknown action to sign_error and logs a warning', async () => {
      await fireTransactionError({
        id: 'req-3',
        action: 'unknown_wallet_action_for_test',
      })

      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          type: 'sign_error',
          code: DappErrorCode.INTERNAL_ERROR,
          error: 'User said no',
          id: 'req-3',
        },
        { documentId: 'doc-1' },
      )
      expect(logMethods.warn).toHaveBeenCalledWith('Unknown action', {
        action: 'unknown_wallet_action_for_test',
      })
    })

    it('uses sign_and_execute_transaction_error for SIGN_AND_EXECUTE_TRANSACTION', async () => {
      await fireTransactionError({
        id: 'req-4',
        action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
      })

      expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
        42,
        {
          type: 'sign_and_execute_transaction_error',
          code: DappErrorCode.INTERNAL_ERROR,
          error: 'User said no',
          id: 'req-4',
        },
        { documentId: 'doc-1' },
      )
      expect(logMethods.warn).not.toHaveBeenCalled()
    })

    it('logs when tabs.sendMessage rejects for mapped error type', async () => {
      const sendMessage = vi.fn(async () => {
        throw new Error('tab gone')
      })
      installBrowserMock(storageListeners, sendMessage)
      mockOpenPopupWindow.mockResolvedValue(99)

      await fireTransactionError({
        id: 'req-7',
        action: WalletStandardMessageTypes.SIGN_TRANSACTION,
      })

      await vi.waitFor(() => {
        expect(logMethods.error).toHaveBeenCalledWith(
          'Failed to send message to tab',
          expect.objectContaining({ err: new Error('tab gone') }),
        )
      })
    })

    it('logs when tabs.sendMessage rejects for sign-and-execute error result', async () => {
      const sendMessage = vi.fn(async () => {
        throw new Error('tab gone')
      })
      installBrowserMock(storageListeners, sendMessage)
      mockOpenPopupWindow.mockResolvedValue(99)

      await fireTransactionError({
        id: 'req-8',
        action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
      })

      await vi.waitFor(() => {
        expect(logMethods.error).toHaveBeenCalledWith(
          'Failed to send message to tab',
          expect.objectContaining({ err: new Error('tab gone') }),
        )
      })
    })
  })

  describe('when storage change is irrelevant', () => {
    it('does nothing when transactionResult is absent', async () => {
      const wrapped = await getWrappedListener(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        { tab: { id: 1 }, documentId: 'doc-1' },
      )

      wrapped({})

      expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
      expect(browser.storage.local.remove).not.toHaveBeenCalled()
    })

    it('ignores transactionResult for a different popup window', async () => {
      const wrapped = await getWrappedListener(
        {
          id: 'mismatched-window',
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
        },
        { tab: { id: 1 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, {
        windowId: 123,
        status: 'signed',
        bytes: new Uint8Array([1]),
        signature: 'sig',
      })

      expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
      expect(browser.storage.local.remove).not.toHaveBeenCalled()
      expect(browser.storage.onChanged.removeListener).not.toHaveBeenCalled()
    })

    it('ignores a result whose requestId does not match the request', async () => {
      const wrapped = await getWrappedListener(
        {
          id: 'mismatched-request',
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
        },
        { tab: { id: 1 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, {
        requestId: 'a-different-request-id',
        status: 'signed',
        bytes: new Uint8Array([1]),
        signature: 'sig',
      })

      expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
      expect(browser.storage.local.remove).not.toHaveBeenCalled()
      expect(browser.storage.onChanged.removeListener).not.toHaveBeenCalled()
    })
  })

  describe('approval timeout', () => {
    it('removes pending storage and logs after 10 minutes', async () => {
      vi.useFakeTimers()

      await handleApprovePopup(
        {
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
        },
        {
          tab: { id: 5 },
          documentId: 'doc-1',
        } as Browser.runtime.MessageSender,
        vi.fn(),
      )

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

      expect(logMethods.warn).toHaveBeenCalledWith(
        'Transaction approval timed out',
        {
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
          senderTabId: 5,
        },
      )
      expect(browser.storage.local.remove).toHaveBeenCalledWith([
        'pendingAction',
        'transactionResult',
      ])
    })

    it("keeps a newer request's pending storage when it times out", async () => {
      vi.useFakeTimers()
      vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValue({
        pendingAction: { requestId: 'newer-request' },
      })

      await handleApprovePopup(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        {
          tab: { id: 5 },
          documentId: 'doc-1',
        } as Browser.runtime.MessageSender,
        vi.fn(),
      )

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

      expect(logMethods.warn).toHaveBeenCalledWith(
        'Transaction approval timed out',
        expect.anything(),
      )
      expect(browser.storage.local.remove).not.toHaveBeenCalled()
    })

    it('clears the timeout when a storage result arrives', async () => {
      vi.useFakeTimers()

      const wrapped = await getWrappedListener(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        { tab: { id: 2 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, {
        status: 'signed',
        bytes: new Uint8Array([1]),
        signature: 's',
      })

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

      expect(logMethods.warn).not.toHaveBeenCalledWith(
        'Transaction approval timed out',
        expect.anything(),
      )
    })
  })

  describe('approval timeout survives unrelated storage changes', () => {
    it.each([
      ['an unrelated key', { dappPermissions: { newValue: {} } }],
      [
        "another request's result",
        {
          transactionResult: {
            newValue: { windowId: 1, requestId: 'other', status: 'signed' },
          },
        },
      ],
    ])('still times out after %s changes', async (_label, changes) => {
      vi.useFakeTimers()
      const wrapped = await getWrappedListener(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        { tab: { id: 3 }, documentId: 'doc-1' },
      )

      wrapped(changes as Parameters<StorageListener>[0])
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

      expect(logMethods.warn).toHaveBeenCalledWith(
        'Transaction approval timed out',
        expect.anything(),
      )
      expect(mockRecordCount).toHaveBeenCalledWith(
        'vault_sign_requests_total',
        { action: 'sign_tx', outcome: 'abandoned' },
      )
    })

    it('keeps waiting on an unknown status for this request', async () => {
      vi.useFakeTimers()
      const wrapped = await getWrappedListener(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        { tab: { id: 3 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, { status: 'pending' })
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

      expect(logMethods.warn).toHaveBeenCalledWith(
        'Transaction approval timed out',
        expect.anything(),
      )
    })
  })

  describe('approval window closed', () => {
    const closeWindow = async (windowId: number) => {
      for (const listener of [...windowListeners]) listener(windowId)
      await vi.waitFor(() =>
        expect(browser.storage.local.get).toHaveBeenCalled(),
      )
      await Promise.resolve()
    }

    it('records abandoned once and answers the dApp straight away', async () => {
      vi.useFakeTimers()
      await getWrappedListener(
        {
          id: 'req-close',
          action: WalletStandardMessageTypes.SIGN_TRANSACTION,
        },
        { tab: { id: 7 }, documentId: 'doc-1' },
      )

      await closeWindow(99)
      await vi.waitFor(() =>
        expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
          7,
          {
            type: 'sign_transaction_error',
            code: DappErrorCode.USER_REJECTED,
            error: 'The approval window was closed without a response',
            id: 'req-close',
          },
          { documentId: 'doc-1' },
        ),
      )
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

      expect(
        mockRecordCount.mock.calls.filter(
          ([name, labels]) =>
            name === 'vault_sign_requests_total' &&
            labels.outcome === 'abandoned',
        ),
      ).toHaveLength(1)
      expect(browser.storage.local.remove).toHaveBeenCalled()
      expect(windowListeners).toHaveLength(0)
    })

    it('uses a result the popup stored just before closing', async () => {
      await getWrappedListener(
        { id: 'req-race', action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        { tab: { id: 7 }, documentId: 'doc-1' },
      )
      vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValueOnce({
        transactionResult: {
          ...MATCHING_BINDING,
          status: 'signed',
          bytes: 'b',
          signature: 's',
        },
      })

      await closeWindow(99)

      await vi.waitFor(() =>
        expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
          7,
          {
            type: 'sign_success',
            bytes: 'b',
            signature: 's',
            id: 'req-race',
          },
          { documentId: 'doc-1' },
        ),
      )
      expect(mockRecordCount).toHaveBeenCalledWith(
        'vault_sign_requests_total',
        { action: 'sign_tx', outcome: 'approved' },
      )
      expect(mockRecordCount).not.toHaveBeenCalledWith(
        'vault_sign_requests_total',
        { action: 'sign_tx', outcome: 'abandoned' },
      )
    })

    it('tells the dApp the transaction may still execute when closed mid-submission', async () => {
      await getWrappedListener(
        {
          id: 'req-submit',
          action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
        },
        { tab: { id: 7 }, documentId: 'doc-1' },
      )
      vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValueOnce({
        transactionResult: { ...MATCHING_BINDING, status: 'submitting' },
      })

      await closeWindow(99)

      await vi.waitFor(() =>
        expect(browser.tabs.sendMessage).toHaveBeenCalledWith(
          7,
          {
            type: 'sign_and_execute_transaction_error',
            code: DappErrorCode.OUTCOME_UNKNOWN,
            error:
              'The approval window was closed while the transaction was being submitted. It may still execute; check before retrying.',
            id: 'req-submit',
          },
          { documentId: 'doc-1' },
        ),
      )
      expect(mockRecordCount).toHaveBeenCalledWith(
        'vault_sign_requests_total',
        { action: 'sign_exec_tx', outcome: 'approved' },
      )
      expect(mockRecordCount).not.toHaveBeenCalledWith(
        'vault_sign_requests_total',
        expect.objectContaining({ outcome: 'abandoned' }),
      )
    })

    it('keeps waiting while the popup is submitting', async () => {
      vi.useFakeTimers()
      const wrapped = await getWrappedListener(
        { action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION },
        { tab: { id: 7 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, { status: 'submitting' })

      expect(windowListeners).toHaveLength(1)
      expect(browser.tabs.sendMessage).not.toHaveBeenCalled()
    })

    it('ignores other windows closing', async () => {
      await getWrappedListener(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        { tab: { id: 7 }, documentId: 'doc-1' },
      )

      vi.mocked(browser.storage.local.get).mockClear()
      for (const listener of [...windowListeners]) listener(12)
      await Promise.resolve()

      expect(browser.storage.local.get).not.toHaveBeenCalled()
      expect(mockRecordCount).not.toHaveBeenCalledWith(
        'vault_sign_requests_total',
        expect.objectContaining({ outcome: 'abandoned' }),
      )
      expect(windowListeners).toHaveLength(1)
    })

    it('stops watching the window once the popup answers', async () => {
      const wrapped = await getWrappedListener(
        { action: WalletStandardMessageTypes.SIGN_TRANSACTION },
        { tab: { id: 7 }, documentId: 'doc-1' },
      )

      fireResult(wrapped, { status: 'rejected', error: 'no' })

      expect(windowListeners).toHaveLength(0)
    })
  })

  describe('telemetry', () => {
    const signTx = {
      id: 'm1',
      action: WalletStandardMessageTypes.SIGN_TRANSACTION,
    } as WalletActionMessage

    it.each([
      ['signed', 'approved'],
      ['rejected', 'rejected'],
      ['error', 'error'],
    ])('records %s as %s', async (status, outcome) => {
      const wrapped = await getWrappedListener(signTx, {
        tab: { id: 7 },
        documentId: 'doc-1',
      })
      fireResult(wrapped, {
        status,
        bytes: 'b',
        signature: 's',
        error: 'x',
      })
      expect(mockRecordCount).toHaveBeenCalledWith(
        'vault_sign_requests_total',
        { action: 'sign_tx', outcome },
      )
    })

    it('records no_permission without opening a popup', async () => {
      mockRequireDappPermission.mockResolvedValueOnce({
        allowed: false,
        error: 'not connected',
      })
      await handleApprovePopup(
        signTx,
        {
          tab: { id: 7 },
          documentId: 'doc-1',
        } as Browser.runtime.MessageSender,
        vi.fn(),
      )
      expect(mockRecordCount).toHaveBeenCalledWith(
        'vault_sign_requests_total',
        { action: 'sign_tx', outcome: 'no_permission' },
      )
    })

    it('records only the approval for a landed dApp transaction', async () => {
      const wrapped = await getWrappedListener(
        {
          id: 'm2',
          action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
        } as WalletActionMessage,
        { tab: { id: 7 }, documentId: 'doc-1' },
      )
      fireResult(wrapped, {
        status: 'signed_and_executed',
        bytes: 'b',
        signature: 's',
        digest: 'd',
        effects: 'e',
      })
      expect(mockRecordCount).toHaveBeenCalledWith(
        'vault_sign_requests_total',
        { action: 'sign_exec_tx', outcome: 'approved' },
      )
      // The popup records the submission itself.
      expect(mockRecordCount).not.toHaveBeenCalledWith(
        'vault_tx_submit_total',
        expect.anything(),
      )
      expect(mockRecordDuration).not.toHaveBeenCalled()
    })

    it('treats a rejected result like an error for the dApp reply', async () => {
      const sendMessage = vi.fn(async () => undefined)
      installBrowserMock(storageListeners, sendMessage)
      const wrapped = await getWrappedListener(signTx, {
        tab: { id: 7 },
        documentId: 'doc-1',
      })
      fireResult(wrapped, { status: 'rejected', error: 'User rejected' })
      expect(sendMessage).toHaveBeenCalledWith(
        7,
        expect.objectContaining({
          type: 'sign_transaction_error',
          error: 'User rejected',
        }),
        { documentId: 'doc-1' },
      )
    })
  })
})
