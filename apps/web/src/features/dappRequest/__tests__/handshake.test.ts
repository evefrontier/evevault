import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmOpener, HELLO_ACK_TYPE, HELLO_TYPE } from '../handshake'
import { APP_ORIGIN, APP_URL } from './testRequest'

const REQUEST_ID = 'request-1'
const request = { appUrl: APP_URL, requestId: REQUEST_ID }

let opener: Window
let postMessage: ReturnType<typeof vi.spyOn>

function lastHello() {
  const [message, targetOrigin] = postMessage.mock.calls.at(-1) ?? []
  return { message, targetOrigin }
}

function answer(
  data: unknown,
  {
    origin = APP_ORIGIN,
    source = opener,
  }: { origin?: string; source?: Window } = {},
) {
  window.dispatchEvent(new MessageEvent('message', { data, origin, source }))
}

function ack(overrides: Record<string, unknown> = {}) {
  const { message } = lastHello()
  return {
    type: HELLO_ACK_TYPE,
    requestId: REQUEST_ID,
    nonce: message.nonce,
    ...overrides,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  const frame = document.createElement('iframe')
  document.body.append(frame)
  opener = frame.contentWindow as Window
  postMessage = vi.spyOn(opener, 'postMessage').mockImplementation(() => {})
  Object.defineProperty(window, 'opener', { configurable: true, value: opener })
})

afterEach(() => {
  vi.useRealTimers()
  Object.defineProperty(window, 'opener', { configurable: true, value: null })
  document.body.replaceChildren()
})

describe('confirmOpener', () => {
  it('says hello only to the site the request names', () => {
    void confirmOpener(request)

    const { message, targetOrigin } = lastHello()
    expect(targetOrigin).toBe(APP_ORIGIN)
    expect(message).toEqual({
      type: HELLO_TYPE,
      requestId: REQUEST_ID,
      nonce: expect.any(String),
    })
  })

  it('confirms an answer from the opener at that origin', async () => {
    const confirmed = confirmOpener(request)
    answer(ack())

    await expect(confirmed).resolves.toBe(true)
  })

  it.each([
    ['another origin', { origin: 'https://evil.example' }],
    ['another window', { source: window }],
  ])('ignores an answer from %s', async (_label, from) => {
    const confirmed = confirmOpener(request)
    answer(ack(), from)
    vi.runAllTimers()

    await expect(confirmed).resolves.toBe(false)
  })

  it.each([
    ['another nonce', { nonce: 'other' }],
    ['another request', { requestId: 'other' }],
    ['another type', { type: 'other' }],
  ])('ignores an answer with %s', async (_label, overrides) => {
    const confirmed = confirmOpener(request)
    answer(ack(overrides))
    vi.runAllTimers()

    await expect(confirmed).resolves.toBe(false)
  })

  it('ignores messages that are not objects', async () => {
    const confirmed = confirmOpener(request)
    answer('hello')
    answer(null)
    vi.runAllTimers()

    await expect(confirmed).resolves.toBe(false)
  })

  it('gives up when nobody answers', async () => {
    const confirmed = confirmOpener(request)
    vi.runAllTimers()

    await expect(confirmed).resolves.toBe(false)
  })

  it('refuses without saying hello when there is no opener', async () => {
    Object.defineProperty(window, 'opener', { configurable: true, value: null })

    await expect(confirmOpener(request)).resolves.toBe(false)
    expect(postMessage).not.toHaveBeenCalled()
  })
})
