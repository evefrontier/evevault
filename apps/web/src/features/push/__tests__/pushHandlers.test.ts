import { describe, expect, it, vi } from 'vitest'
import { OPEN_PATH_MESSAGE, openPath, readPush } from '../pushHandlers'

const ORIGIN = 'https://vault.test'

describe('readPush', () => {
  it('reads the title, body and path', () => {
    const text = JSON.stringify({
      title: 'Tokens received',
      body: 'You received EVE.',
      path: '/wallet/transactions?page=2',
    })

    expect(readPush(text, ORIGIN)).toEqual({
      title: 'Tokens received',
      body: 'You received EVE.',
      path: '/wallet/transactions?page=2',
    })
  })

  it.each([
    undefined,
    '',
    'not json',
    'null',
    '"text"',
    '{"title":1}',
  ])('falls back to generic text for %j', (text) => {
    expect(readPush(text, ORIGIN)).toEqual({
      title: 'EVE Vault',
      body: 'Open EVE Vault for details.',
      path: '/wallet',
    })
  })

  it.each([
    'https://evil.test/wallet',
    '//evil.test',
    '/.//evil.test',
    `${ORIGIN}//evil.test`,
    'javascript:alert(1)',
    'http://[',
  ])('does not open %s', (path) => {
    expect(readPush(JSON.stringify({ path }), ORIGIN).path).toBe('/wallet')
  })
})

describe('openPath', () => {
  function setup(urls: string[]) {
    const windows = urls.map((url) => ({
      url,
      postMessage: vi.fn(),
      focus: vi.fn(),
    }))
    const clients = { matchAll: async () => windows, openWindow: vi.fn() }
    return { windows, clients, asClients: clients as unknown as Clients }
  }

  it('messages and focuses an open window', async () => {
    const { windows, clients, asClients } = setup([`${ORIGIN}/wallet`])

    await openPath(asClients, '/wallet/transactions')

    expect(windows[0].postMessage).toHaveBeenCalledWith({
      type: OPEN_PATH_MESSAGE,
      path: '/wallet/transactions',
    })
    expect(windows[0].focus).toHaveBeenCalled()
    expect(clients.openWindow).not.toHaveBeenCalled()
  })

  it.each([
    `${ORIGIN}/dapp-request#request`,
    `${ORIGIN}/callback?code=abc`,
  ])('opens a new window when only %s is open', async (url) => {
    const { windows, clients, asClients } = setup([url])

    await openPath(asClients, '/wallet')

    expect(windows[0].postMessage).not.toHaveBeenCalled()
    expect(clients.openWindow).toHaveBeenCalledWith('/wallet')
  })
})
