import { afterEach, describe, expect, it, vi } from 'vitest'
import { performFullCleanup } from '../authCleanup'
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

afterEach(() => vi.unstubAllGlobals())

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
})

it('performFullCleanup, run on logout, removes the subscription', async () => {
  const unsubscribe = vi.fn(async () => true)
  stubSubscription({ unsubscribe })
  await performFullCleanup()
  expect(unsubscribe).toHaveBeenCalled()
})
