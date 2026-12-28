import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePushNotifications } from '../usePushNotifications'

const mocks = vi.hoisted(() => ({
  showErrorToast: vi.fn(),
  copy: vi.fn(),
  unsubscribeFromPush: vi.fn(),
}))

vi.mock('@evevault/shared/components', () => ({
  useToast: () => ({ showErrorToast: mocks.showErrorToast }),
}))
vi.mock('@evevault/shared/hooks', () => ({
  useCopyToClipboard: () => ({ copy: mocks.copy }),
}))
vi.mock('@evevault/shared/utils', () => ({
  createLogger: () => ({ warn: vi.fn(), error: vi.fn() }),
  unsubscribeFromPush: mocks.unsubscribeFromPush,
}))

const SUBSCRIPTION = { endpoint: 'https://push.test/1' }

const pushManager = { getSubscription: vi.fn(), subscribe: vi.fn() }
const requestPermission = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('VITE_VAPID_PUBLIC_KEY', 'public-key')
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', { requestPermission })
  vi.stubGlobal('navigator', {
    serviceWorker: { ready: Promise.resolve({ pushManager }) },
  })
  pushManager.getSubscription.mockResolvedValue(null)
  pushManager.subscribe.mockResolvedValue(SUBSCRIPTION)
  requestPermission.mockResolvedValue('granted')
  mocks.unsubscribeFromPush.mockResolvedValue(true)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function renderReady() {
  const { result } = renderHook(() => usePushNotifications())
  await waitFor(() =>
    expect(result.current.onNotificationsToggle).toBeDefined(),
  )
  return result
}

describe('usePushNotifications', () => {
  it('stays hidden without a VAPID key', async () => {
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', '')
    const { result } = renderHook(() => usePushNotifications())
    await act(async () => {})
    expect(result.current).toEqual({})
  })

  it('stays hidden without push support', async () => {
    Reflect.deleteProperty(globalThis, 'PushManager')
    const { result } = renderHook(() => usePushNotifications())
    await act(async () => {})
    expect(result.current).toEqual({})
  })

  it('does not ask for permission until the switch is used', async () => {
    const result = await renderReady()
    expect(result.current.notificationsEnabled).toBe(false)
    expect(requestPermission).not.toHaveBeenCalled()
  })

  it('subscribes with the VAPID key and offers the subscription to copy', async () => {
    const result = await renderReady()
    expect(result.current.onCopyPushSubscriptionClick).toBeUndefined()

    await act(() => result.current.onNotificationsToggle?.())

    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: 'public-key',
    })
    expect(result.current.notificationsEnabled).toBe(true)
    result.current.onCopyPushSubscriptionClick?.()
    expect(mocks.copy).toHaveBeenCalledWith(JSON.stringify(SUBSCRIPTION))
  })

  it('shows on while subscribing and ignores further clicks', async () => {
    let finish = (_subscription: typeof SUBSCRIPTION) => {}
    pushManager.subscribe.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const result = await renderReady()

    act(() => void result.current.onNotificationsToggle?.())
    expect(result.current.notificationsEnabled).toBe(true)
    await act(() => result.current.onNotificationsToggle?.())
    expect(requestPermission).toHaveBeenCalledTimes(1)

    await act(async () => finish(SUBSCRIPTION))
    expect(result.current.notificationsEnabled).toBe(true)
  })

  it('stays off and says so when permission is refused', async () => {
    requestPermission.mockResolvedValue('denied')
    const result = await renderReady()

    await act(() => result.current.onNotificationsToggle?.())

    expect(pushManager.subscribe).not.toHaveBeenCalled()
    expect(result.current.notificationsEnabled).toBe(false)
    expect(mocks.showErrorToast).toHaveBeenCalledWith(
      'Notifications are blocked',
      expect.any(String),
    )
  })

  it('stays off and says so when subscribing fails', async () => {
    pushManager.subscribe.mockRejectedValue(new Error('push service error'))
    const result = await renderReady()

    await act(() => result.current.onNotificationsToggle?.())

    expect(result.current.notificationsEnabled).toBe(false)
    expect(mocks.showErrorToast).toHaveBeenCalled()
  })

  it.each([
    { removed: true, enabled: false, toasts: 0 },
    { removed: false, enabled: true, toasts: 1 },
  ])('turning off with removed=$removed leaves enabled=$enabled', async ({
    removed,
    enabled,
    toasts,
  }) => {
    pushManager.getSubscription.mockResolvedValue(SUBSCRIPTION)
    mocks.unsubscribeFromPush.mockResolvedValue(removed)
    const result = await renderReady()
    expect(result.current.notificationsEnabled).toBe(true)

    await act(() => result.current.onNotificationsToggle?.())

    expect(result.current.notificationsEnabled).toBe(enabled)
    expect(mocks.showErrorToast).toHaveBeenCalledTimes(toasts)
  })
})
