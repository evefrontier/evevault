import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APPROVAL_TIMEOUT_MS,
  beginApproval,
  clearApprovalStateFor,
  releaseApproval,
  setPendingAction,
  takeStalePendingAction,
} from '../approvalStorage'

describe('approvalStorage', () => {
  const calls: string[] = []
  let releaseGet: (value: Record<string, unknown>) => void
  let openWindows: number[]

  beforeEach(() => {
    calls.length = 0
    openWindows = []
    releaseApproval()
    vi.stubGlobal('browser', {
      windows: {
        get: vi.fn(async (id: number) => {
          if (!openWindows.includes(id)) throw new Error('No window')
          return { id }
        }),
      },
      storage: {
        local: {
          get: vi.fn(() => {
            calls.push('get')
            return new Promise((resolve) => {
              releaseGet = resolve
            })
          }),
          set: vi.fn(async () => {
            calls.push('set')
          }),
          remove: vi.fn(async () => {
            calls.push('remove')
          }),
        },
      },
    } as unknown as typeof browser)
  })

  it("holds a new request's write until an earlier cleanup finishes", async () => {
    const cleanup = clearApprovalStateFor('old')
    const write = setPendingAction({ requestId: 'new' })
    await vi.waitFor(() => expect(calls).toEqual(['get']))

    releaseGet({ pendingAction: { requestId: 'old' } })
    await Promise.all([cleanup, write])

    expect(calls).toEqual(['get', 'remove', 'set'])
  })

  it("keeps a newer request's state", async () => {
    const cleanup = clearApprovalStateFor('old')
    await vi.waitFor(() => expect(calls).toEqual(['get']))

    releaseGet({ pendingAction: { requestId: 'new' } })
    await cleanup

    expect(browser.storage.local.remove).not.toHaveBeenCalled()
  })

  it.each([
    ['older than the timeout', APPROVAL_TIMEOUT_MS, true],
    ['still within the timeout', APPROVAL_TIMEOUT_MS - 1, false],
  ])('takes a pending action %s', async (_label, age, taken) => {
    const pendingAction = { action: 'sign_transaction', timestamp: 1_000 }
    const stale = takeStalePendingAction(1_000 + age)
    await vi.waitFor(() => expect(calls).toEqual(['get']))
    releaseGet({ pendingAction })

    expect(await stale).toEqual(taken ? pendingAction : null)
    expect(calls).toEqual(taken ? ['get', 'remove'] : ['get'])
  })

  describe('beginApproval', () => {
    async function begin(stored: Record<string, unknown>, now = 1_000) {
      const claim = beginApproval(now)
      await vi.waitFor(() => expect(calls).toContain('get'))
      releaseGet(stored)
      return claim
    }

    it('claims the slot when nothing is pending', async () => {
      expect(await begin({})).toBe(true)
    })

    it('refuses while a pending approval has its window open', async () => {
      openWindows = [5]
      const pendingAction = { windowId: 5, timestamp: 1_000 }
      expect(await begin({ pendingAction })).toBe(false)
    })

    it.each([
      ['whose window is gone', { windowId: 6, timestamp: 1_000 }, 1_000],
      [
        'that has timed out',
        { windowId: 5, timestamp: 1_000 },
        1_000 + APPROVAL_TIMEOUT_MS,
      ],
    ])('claims the slot over a pending approval %s', async (_label, pendingAction, now) => {
      openWindows = [5]
      expect(await begin({ pendingAction }, now)).toBe(true)
    })

    it('refuses a second claim until the first stores its action or is released', async () => {
      expect(await begin({})).toBe(true)
      expect(await beginApproval()).toBe(false)

      releaseApproval()
      calls.length = 0
      expect(await begin({})).toBe(true)

      await setPendingAction({ requestId: 'r1' })
      calls.length = 0
      expect(await begin({})).toBe(true)
    })
  })
})
