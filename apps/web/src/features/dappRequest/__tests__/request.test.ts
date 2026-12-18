import { DappErrorCode } from '@evevault/shared/types'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DAPP_REQUEST_STORAGE_KEY,
  loadDappRequest,
  rejectRequest,
} from '../request'
import {
  ADDRESS,
  APP_ORIGIN,
  APP_URL,
  connectSite,
  encodeRequest,
  openAsPopup,
  personalMessagePayload,
  resetPopup,
} from './testRequest'

function loadOk() {
  const loaded = loadDappRequest()
  if (!loaded.ok) throw new Error(loaded.error)
  return loaded
}

afterEach(resetPopup)

describe('loadDappRequest', () => {
  it('reads a connect request with the site it came from', () => {
    openAsPopup(encodeRequest())

    expect(loadOk().plan).toEqual({
      kind: 'connect',
      dapp: { origin: APP_ORIGIN, url: APP_URL, title: 'Test dApp' },
    })
  })

  it('keeps the request through a login redirect, which drops the hash', () => {
    openAsPopup(encodeRequest())
    loadDappRequest()
    window.history.replaceState({}, '', '/dapp-request')

    expect(loadOk().plan.kind).toBe('connect')
  })

  it.each([
    ['a non-web page', 'chrome-extension://abc/popup.html'],
    ['a data URL', 'data:text/html,hi'],
  ])('refuses a request from %s and sends nothing', (_label, appUrl) => {
    const postMessage = openAsPopup(encodeRequest({ appUrl }))

    expect(loadDappRequest()).toMatchObject({ ok: false })
    expect(postMessage).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(DAPP_REQUEST_STORAGE_KEY)).toBeNull()
  })

  it('says so when the site is no longer reachable, and forgets the request', () => {
    openAsPopup(encodeRequest())
    Object.defineProperty(window, 'opener', { configurable: true, value: null })

    expect(loadDappRequest()).toMatchObject({ ok: false })
    expect(sessionStorage.getItem(DAPP_REQUEST_STORAGE_KEY)).toBeNull()
  })

  it('says so when there is no request or it cannot be read', () => {
    openAsPopup('')
    expect(loadDappRequest()).toMatchObject({ ok: false })

    openAsPopup('not-a-request')
    expect(loadDappRequest()).toMatchObject({ ok: false })
  })

  it('refuses a site that is not connected', () => {
    openAsPopup(encodeRequest({ payload: personalMessagePayload() }))

    expect(loadOk().plan).toMatchObject({
      kind: 'reject',
      code: DappErrorCode.NOT_CONNECTED,
    })
  })

  it('refuses a site connected only on another network', () => {
    connectSite(['sui:devnet'])
    openAsPopup(encodeRequest({ payload: personalMessagePayload() }))

    expect(loadOk().plan).toMatchObject({
      kind: 'reject',
      code: DappErrorCode.WRONG_NETWORK,
    })
  })

  it('plans a signature for a connected site', () => {
    connectSite()
    openAsPopup(encodeRequest({ payload: personalMessagePayload() }))

    const { message, ...plan } = loadOk().plan as Extract<
      ReturnType<typeof loadOk>['plan'],
      { kind: 'sign-personal-message' }
    >
    expect(plan).toEqual({
      kind: 'sign-personal-message',
      dapp: {
        origin: APP_ORIGIN,
        url: APP_URL,
        title: 'Test dApp',
        connectedAt: 100,
      },
      chain: 'sui:testnet',
      address: ADDRESS,
    })
    expect(new TextDecoder().decode(message)).toBe('hello')
  })

  it.each([
    ['an unknown chain', { chain: 'sui:moon' }],
    ['a message that is not base64', { message: '%%%' }],
  ])('refuses a signing request with %s', (_label, overrides) => {
    connectSite()
    openAsPopup(encodeRequest({ payload: personalMessagePayload(overrides) }))

    expect(loadOk().plan).toMatchObject({
      kind: 'reject',
      code: DappErrorCode.INVALID_REQUEST,
    })
  })

  it('refuses transactions, which the web does not sign', () => {
    openAsPopup(
      encodeRequest({
        payload: {
          type: 'sign-transaction',
          transaction: 'tx',
          address: ADDRESS,
          chain: 'sui:testnet',
          session: 'session',
        },
      }),
    )

    expect(loadOk().plan).toMatchObject({
      kind: 'reject',
      code: DappErrorCode.UNSUPPORTED,
    })
  })
})

describe('rejectRequest', () => {
  it('replies once, only to the site that sent the request, with the code first', () => {
    const postMessage = openAsPopup(encodeRequest())
    const { channel } = loadOk()

    rejectRequest(channel, DappErrorCode.USER_REJECTED, 'Declined')
    rejectRequest(channel, DappErrorCode.INTERNAL_ERROR, 'Again')

    expect(postMessage).toHaveBeenCalledTimes(1)
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'web-wallet-channel',
        payload: { type: 'reject', reason: 'user_rejected: Declined' },
      }),
      APP_URL,
    )
    expect(new URL(postMessage.mock.calls[0][1]).origin).toBe(APP_ORIGIN)
    expect(window.close).toHaveBeenCalled()
    expect(sessionStorage.getItem(DAPP_REQUEST_STORAGE_KEY)).toBeNull()
  })
})
