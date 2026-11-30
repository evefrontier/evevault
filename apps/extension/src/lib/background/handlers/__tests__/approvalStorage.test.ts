import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APPROVAL_TIMEOUT_MS,
  clearApprovalStateFor,
  setPendingAction,
  takeStalePendingAction,
} from '../approvalStorage'

describe('approvalStorage', () => {
  const calls: string[] = []
  let releaseGet: (value: Record<string, unknown>) => void

  beforeEach(() => {
    calls.length = 0
    vi.stubGlobal('browser', {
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
})
