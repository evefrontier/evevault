import { vi } from 'vitest'

export const APP_URL = 'https://dapp.example/play?x=1'
export const APP_ORIGIN = 'https://dapp.example'
export const ADDRESS = `0x${'a'.repeat(64)}`

/** Encodes a request the way a site's window-wallet channel puts it in the hash. */
export function encodeRequest(overrides: Record<string, unknown> = {}) {
  return encodeURIComponent(
    btoa(
      JSON.stringify({
        version: '1',
        requestId: '6f1d4c9e-3b7a-4f2e-9c1d-2a8b5e7f0c3d',
        appUrl: APP_URL,
        appName: 'Test dApp',
        payload: { type: 'connect' },
        ...overrides,
      }),
    ),
  )
}

export function personalMessagePayload(overrides = {}) {
  return {
    type: 'sign-personal-message',
    chain: 'sui:testnet',
    message: btoa('hello'),
    address: ADDRESS,
    session: 'session',
    ...overrides,
  }
}

export function transactionPayload(
  type:
    | 'sign-transaction'
    | 'sign-and-execute-transaction' = 'sign-transaction',
  overrides = {},
) {
  return {
    type,
    chain: 'sui:testnet',
    transaction: '{"version":2}',
    address: ADDRESS,
    session: 'session',
    ...overrides,
  }
}

/** Opens this page as a popup with the request in its hash. */
export function openAsPopup(hash: string) {
  const postMessage = vi.fn()
  Object.defineProperty(window, 'opener', {
    configurable: true,
    value: { postMessage },
  })
  window.close = vi.fn()
  window.history.replaceState({}, '', `/dapp-request#${hash}`)
  return postMessage
}

export function resetPopup() {
  Object.defineProperty(window, 'opener', { configurable: true, value: null })
  window.history.replaceState({}, '', '/')
  sessionStorage.clear()
  localStorage.clear()
}

export function connectSite(chains = ['sui:testnet'], account = ADDRESS) {
  localStorage.setItem(
    `dappPermissions:${account}`,
    JSON.stringify({
      [APP_ORIGIN]: {
        origin: APP_ORIGIN,
        chains,
        connectedAt: 100,
        updatedAt: 100,
      },
    }),
  )
}
