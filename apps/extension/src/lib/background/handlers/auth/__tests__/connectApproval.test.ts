import { beforeEach, describe, expect, it, vi } from 'vitest'

type StorageListener = (changes: Record<string, { newValue?: unknown }>) => void
type WindowListener = (windowId: number) => void

const mocks = vi.hoisted(() => ({
  openPopupWindow: vi.fn(),
  beginApproval: vi.fn(),
  releaseApproval: vi.fn(),
  setPendingAction: vi.fn(),
  clearApprovalStateFor: vi.fn(),
  storageGet: vi.fn(),
  storageListeners: new Set<unknown>(),
  windowListeners: new Set<unknown>(),
}))

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: { get: mocks.storageGet },
      onChanged: {
        addListener: (l: unknown) => mocks.storageListeners.add(l),
        removeListener: (l: unknown) => mocks.storageListeners.delete(l),
      },
    },
    windows: {
      onRemoved: {
        addListener: (l: unknown) => mocks.windowListeners.add(l),
        removeListener: (l: unknown) => mocks.windowListeners.delete(l),
      },
    },
  },
}))

vi.mock('@/lib/background/services/popupWindow', () => ({
  openPopupWindow: mocks.openPopupWindow,
}))

vi.mock('../../approvalStorage', () => ({
  APPROVAL_TIMEOUT_MS: 10 * 60 * 1000,
  beginApproval: mocks.beginApproval,
  releaseApproval: mocks.releaseApproval,
  setPendingAction: mocks.setPendingAction,
  clearApprovalStateFor: mocks.clearApprovalStateFor,
}))

vi.mock('@evevault/shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@evevault/shared/utils')>()),
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}))

import { requestConnectApproval } from '../connectApproval'

const dapp = { origin: 'https://dapp.example' }
const chain = 'sui:testnet'

// Starts a request and waits until its popup is open and it is listening.
async function openRequest(origin = dapp.origin) {
  const approval = requestConnectApproval({ origin }, chain)
  await vi.waitFor(() => expect(mocks.storageListeners.size).toBe(1))
  const pending = mocks.setPendingAction.mock.lastCall?.[0] as {
    windowId: number
    requestId: string
  }
  return { approval, pending }
}

function storeResult(result: unknown) {
  for (const listener of [...mocks.storageListeners]) {
    ;(listener as StorageListener)({ transactionResult: { newValue: result } })
  }
}

function closeWindow(windowId: number) {
  for (const listener of [...mocks.windowListeners]) {
    ;(listener as WindowListener)(windowId)
  }
}

describe('requestConnectApproval', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    mocks.storageListeners.clear()
    mocks.windowListeners.clear()
    mocks.beginApproval.mockResolvedValue(true)
    mocks.openPopupWindow.mockResolvedValue(99)
    mocks.setPendingAction.mockResolvedValue(undefined)
    mocks.clearApprovalStateFor.mockResolvedValue(undefined)
    mocks.storageGet.mockResolvedValue({})
  })

  it('opens the connect popup with the site and chain', async () => {
    const { approval, pending } = await openRequest()

    expect(mocks.openPopupWindow).toHaveBeenCalledWith('connect')
    expect(pending).toMatchObject({
      action: 'connect',
      windowId: 99,
      chain,
      dapp,
    })

    storeResult({ ...pending, status: 'connected' })
    await approval
  })

  it('resolves true when the popup approves this request', async () => {
    const { approval, pending } = await openRequest()

    storeResult({
      windowId: pending.windowId,
      requestId: pending.requestId,
      status: 'connected',
    })

    await expect(approval).resolves.toBe('approved')
    expect(mocks.clearApprovalStateFor).toHaveBeenCalledWith(pending.requestId)
  })

  it('resolves false when the popup rejects', async () => {
    const { approval, pending } = await openRequest()

    storeResult({
      windowId: pending.windowId,
      requestId: pending.requestId,
      status: 'rejected',
      error: 'Connection rejected by user',
    })

    await expect(approval).resolves.toBe('rejected')
  })

  it('ignores an approval carrying another request id', async () => {
    const { approval, pending } = await openRequest()

    storeResult({
      windowId: pending.windowId,
      requestId: 'forged',
      status: 'connected',
    })
    closeWindow(pending.windowId)

    await expect(approval).resolves.toBe('rejected')
  })

  it('resolves false when the popup is closed without an answer', async () => {
    const { approval, pending } = await openRequest()

    closeWindow(pending.windowId)

    await expect(approval).resolves.toBe('rejected')
  })

  it('uses an approval stored just before the popup closed', async () => {
    const { approval, pending } = await openRequest()
    mocks.storageGet.mockResolvedValue({
      transactionResult: {
        windowId: pending.windowId,
        requestId: pending.requestId,
        status: 'connected',
      },
    })

    closeWindow(pending.windowId)

    await expect(approval).resolves.toBe('approved')
  })

  it('resolves failed when the popup fails to open', async () => {
    mocks.openPopupWindow.mockResolvedValue(undefined)

    await expect(requestConnectApproval(dapp, chain)).resolves.toBe('failed')
    expect(mocks.setPendingAction).not.toHaveBeenCalled()
    expect(mocks.releaseApproval).toHaveBeenCalled()
  })

  it('opens no popup while another approval is open', async () => {
    mocks.beginApproval.mockResolvedValue(false)

    await expect(requestConnectApproval(dapp, chain)).resolves.toBe('busy')
    expect(mocks.openPopupWindow).not.toHaveBeenCalled()
    expect(mocks.setPendingAction).not.toHaveBeenCalled()
  })

  it('gives up its claim and resolves failed when opening the popup throws', async () => {
    mocks.openPopupWindow.mockRejectedValue(new Error('no window'))

    await expect(requestConnectApproval(dapp, chain)).resolves.toBe('failed')
    expect(mocks.releaseApproval).toHaveBeenCalled()
  })

  it('resolves timeout after the approval timeout', async () => {
    vi.useFakeTimers()
    const approval = requestConnectApproval(dapp, chain)
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

    await expect(approval).resolves.toBe('timeout')
  })

  it('shares one popup between repeat requests from the same site', async () => {
    const first = requestConnectApproval(dapp, chain)
    const second = requestConnectApproval(dapp, chain)
    await vi.waitFor(() => expect(mocks.storageListeners.size).toBe(1))
    const pending = mocks.setPendingAction.mock.calls[0][0]

    storeResult({ ...pending, status: 'connected' })

    await expect(first).resolves.toBe('approved')
    await expect(second).resolves.toBe('approved')
    expect(mocks.openPopupWindow).toHaveBeenCalledTimes(1)
  })
})
