import { afterEach, describe, expect, it, vi } from 'vitest'
import { unsubscribeFromPush } from '../pushSubscription'
import { PUSH_OPT_IN_STORAGE_KEY } from '../storageKeys'

function stubSubscription(subscription: unknown) {
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: async () => ({
        pushManager: { getSubscription: async () => subscription },
      }),
    },
  })
}

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('unsubscribeFromPush', () => {
  it('removes the subscription', async () => {
    const unsubscribe = vi.fn(async () => true)
    stubSubscription({ unsubscribe })
    expect(await unsubscribeFromPush()).toBe(true)
    expect(unsubscribe).toHaveBeenCalled()
  })

  it('leaves no timer behind', async () => {
    vi.useFakeTimers()
    stubSubscription({ unsubscribe: async () => true })
    await unsubscribeFromPush()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the opt-in before looking for a subscription', async () => {
    localStorage.setItem(PUSH_OPT_IN_STORAGE_KEY, 'true')
    vi.stubGlobal('navigator', {
      serviceWorker: { getRegistration: () => new Promise(() => {}) },
    })
    void unsubscribeFromPush()
    expect(localStorage.getItem(PUSH_OPT_IN_STORAGE_KEY)).toBeNull()
  })

  it.each([
    ['there is no subscription', () => stubSubscription(null)],
    ['there are no service workers', () => vi.stubGlobal('navigator', {})],
  ])('succeeds when %s', async (_case, setup) => {
    setup()
    expect(await unsubscribeFromPush()).toBe(true)
  })

  it('returns false instead of throwing', async () => {
    stubSubscription({ unsubscribe: () => Promise.reject(new Error('no')) })
    expect(await unsubscribeFromPush()).toBe(false)
  })

  it('gives up on a browser that does not answer', async () => {
    vi.useFakeTimers()
    stubSubscription({ unsubscribe: () => new Promise(() => {}) })
    const result = unsubscribeFromPush()
    await vi.advanceTimersByTimeAsync(3000)
    expect(await result).toBe(false)
  })
})
