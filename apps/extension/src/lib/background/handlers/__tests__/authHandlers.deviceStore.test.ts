import { useDeviceStore } from '@evevault/shared/stores'
import { DEVICE_STORAGE_KEY } from '@evevault/shared/utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { connectDapp } from '../auth/dappLogin'
import { checkPendingAuthAfterUnlock } from '../authHandlers'

vi.mock('../auth/dappLogin', () => ({
  connectDapp: vi.fn(async () => undefined),
  handleDappLogin: vi.fn(),
}))
vi.mock('../auth/extLogin', () => ({ handleExtLogin: vi.fn() }))
vi.mock('../auth/webUnlock', () => ({ handleWebUnlock: vi.fn() }))
vi.mock('../auth/pendingAuth', () => ({
  clearPendingAuth: vi.fn(),
  getPending: vi.fn(),
  getPendingAndClear: () => ({
    id: 'connect-id',
    type: 'dapp',
    target: { tabId: 42, documentId: 'doc-1' },
    additionalIds: [],
  }),
  sendPendingAuthError: vi.fn(),
  takePendingDapp: vi.fn(),
}))

const readStored = () =>
  JSON.parse(window.localStorage.getItem(DEVICE_STORAGE_KEY) ?? '{}').state

describe('checkPendingAuthAfterUnlock with the real device store', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useDeviceStore.setState(useDeviceStore.getInitialState())
  })

  it('keeps what the popup saved while unlocking', async () => {
    const before = readStored()
    const [chain] = Object.keys(before.networkData)
    const saved = {
      ...before.networkData[chain],
      nonce: 'popup-nonce',
      maxEpoch: '900',
    }
    // The popup writes through its own store, so this one does not see it.
    window.localStorage.setItem(
      DEVICE_STORAGE_KEY,
      JSON.stringify({
        state: {
          ...before,
          networkData: { ...before.networkData, [chain]: saved },
        },
        version: 0,
      }),
    )

    let atConnect: unknown
    vi.mocked(connectDapp).mockImplementationOnce(async () => {
      atConnect = useDeviceStore.getState().networkData
    })
    checkPendingAuthAfterUnlock()
    await vi.waitFor(() => expect(connectDapp).toHaveBeenCalledTimes(1))

    expect(readStored().networkData[chain]).toEqual(saved)
    expect(atConnect).toEqual(expect.objectContaining({ [chain]: saved }))
  })
})
