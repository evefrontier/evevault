import { afterEach, describe, expect, it, vi } from 'vitest'
import { unsubscribeFromPush } from '../pushSubscription'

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
