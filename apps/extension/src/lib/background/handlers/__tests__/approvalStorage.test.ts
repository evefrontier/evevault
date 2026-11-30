import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearApprovalStateFor, setPendingAction } from '../approvalStorage'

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
})
