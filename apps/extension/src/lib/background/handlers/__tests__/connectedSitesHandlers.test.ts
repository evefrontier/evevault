import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockList, mockRevoke, mockSendToTab } = vi.hoisted(() => ({
  mockList: vi.fn(),
  mockRevoke: vi.fn(),
  mockSendToTab: vi.fn(),
}))

vi.mock('@/lib/background/services/dappPermissions', () => ({
  listConnectedSites: mockList,
  revokeConnectedSites: mockRevoke,
}))

vi.mock('@/lib/background/messaging/tabMessaging', () => ({
  sendToTab: mockSendToTab,
}))

import {
  handleDisconnectSites,
  handleListConnectedSites,
} from '../connectedSitesHandlers'

const remaining = [{ origin: 'https://two.example', chains: ['sui:testnet'] }]

describe('connectedSitesHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockList.mockResolvedValue(remaining)
    vi.stubGlobal('browser', {
      tabs: { query: vi.fn(async () => [{ id: 1 }, { id: 2 }, {}]) },
    } as unknown as typeof browser)
  })

  it('answers a list request with the connected sites', async () => {
    const sendResponse = vi.fn()

    await handleListConnectedSites({}, sendResponse)

    expect(sendResponse).toHaveBeenCalledWith({ ok: true, sites: remaining })
    expect(mockRevoke).not.toHaveBeenCalled()
  })

  it('disconnects the named sites and tells every tab, addressed to each origin', async () => {
    mockRevoke.mockResolvedValue(['https://one.example'])
    const sendResponse = vi.fn()

    await handleDisconnectSites(
      { origins: ['https://one.example'] },
      sendResponse,
    )

    expect(mockRevoke).toHaveBeenCalledWith(['https://one.example'])
    const event = {
      __from: 'Eve Vault',
      event: 'change',
      payload: { accounts: [] },
      origin: 'https://one.example',
    }
    expect(mockSendToTab.mock.calls).toEqual([
      [1, event],
      [2, event],
    ])
    expect(sendResponse).toHaveBeenCalledWith({ ok: true, sites: remaining })
  })

  it('disconnects every site when no origins are named', async () => {
    mockRevoke.mockResolvedValue([])
    const sendResponse = vi.fn()

    await handleDisconnectSites({}, sendResponse)

    expect(mockRevoke).toHaveBeenCalledWith(undefined)
    expect(mockSendToTab).not.toHaveBeenCalled()
    expect(sendResponse).toHaveBeenCalledWith({ ok: true, sites: remaining })
  })

  it('refuses a malformed disconnect request', async () => {
    const sendResponse = vi.fn()

    await handleDisconnectSites(
      { origins: 'https://one.example' },
      sendResponse,
    )

    expect(mockRevoke).not.toHaveBeenCalled()
    expect(sendResponse).toHaveBeenCalledWith({
      ok: false,
      error: 'Invalid disconnect request',
    })
  })
})
