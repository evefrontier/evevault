import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => new Map<string, unknown>())

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: store.get(key) }),
        set: async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items))
            store.set(key, value)
        },
        remove: async (key: string) => {
          store.delete(key)
        },
      },
    },
  },
}))

import {
  clearUnlockFailures,
  FREE_UNLOCK_ATTEMPTS,
  recordUnlockFailure,
  unlockPausedForMs,
} from '../unlockThrottle'

const NOW = 1_000_000

async function fail(times: number) {
  for (let i = 0; i < times; i++) await recordUnlockFailure(NOW)
}

describe('unlock throttle', () => {
  beforeEach(() => store.clear())

  it('allows unlocking when no PIN was wrong', async () => {
    await expect(unlockPausedForMs(NOW)).resolves.toBe(0)
  })

  it('does not pause before the free attempts are used up', async () => {
    await fail(FREE_UNLOCK_ATTEMPTS - 1)

    await expect(unlockPausedForMs(NOW)).resolves.toBe(0)
  })

  it('pauses for 30 seconds once the free attempts are used up', async () => {
    await fail(FREE_UNLOCK_ATTEMPTS)

    await expect(unlockPausedForMs(NOW)).resolves.toBe(30_000)
    await expect(unlockPausedForMs(NOW + 29_999)).resolves.toBe(1)
    await expect(unlockPausedForMs(NOW + 30_000)).resolves.toBe(0)
  })

  it('doubles the pause with each further wrong PIN', async () => {
    await fail(FREE_UNLOCK_ATTEMPTS + 2)

    await expect(unlockPausedForMs(NOW)).resolves.toBe(120_000)
  })

  it('caps the pause at 15 minutes', async () => {
    await fail(FREE_UNLOCK_ATTEMPTS + 20)

    await expect(unlockPausedForMs(NOW)).resolves.toBe(15 * 60_000)
  })

  it('starts over after a successful unlock', async () => {
    await fail(FREE_UNLOCK_ATTEMPTS)
    await clearUnlockFailures()
    await fail(1)

    await expect(unlockPausedForMs(NOW)).resolves.toBe(0)
  })
})
