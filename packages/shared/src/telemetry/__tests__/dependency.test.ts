import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('#/utils/environment', () => ({
  isWeb: vi.fn(() => true),
  isExtension: vi.fn(() => false),
  isBrowser: vi.fn(() => true),
}))

import { useTelemetryStore } from '#/stores/telemetryStore'
import {
  setTelemetrySink,
  type TelemetryObservation,
  timedFetch,
  timedSuiRpc,
} from '#/telemetry'

const sink = vi.fn<(obs: TelemetryObservation) => void>()

function recorded() {
  return sink.mock.calls.map(([obs]) => obs)
}

function rpcError(code: string, message = code): Error {
  return Object.assign(new Error(message), { name: 'RpcError', code })
}

beforeEach(() => {
  sink.mockReset()
  setTelemetrySink(sink)
  useTelemetryStore.setState({ telemetryConsent: 'granted' })
})

afterEach(() => {
  setTelemetrySink(null)
  useTelemetryStore.setState({ telemetryConsent: 'unset' })
  vi.unstubAllGlobals()
})

describe('timedFetch', () => {
  it('records ok and the latency for a successful response', async () => {
    const response = new Response('{}', { status: 200 })
    const fetchMock = vi.fn(async () => response)
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      timedFetch('vault_api', 'https://api.example/x', { method: 'POST' }),
    ).resolves.toBe(response)

    expect(fetchMock).toHaveBeenCalledWith('https://api.example/x', {
      method: 'POST',
    })
    expect(recorded()).toEqual([
      {
        m: 'vault_dependency_requests_total',
        l: { dependency: 'vault_api', outcome: 'ok' },
        v: 1,
      },
      {
        m: 'vault_dependency_seconds',
        l: { dependency: 'vault_api' },
        v: expect.any(Number),
      },
    ])
  })

  it('records http_error and the latency for an error status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 502 })),
    )

    const response = await timedFetch('auth_provider', 'https://idp.example')

    expect(response.status).toBe(502)
    expect(recorded().map((obs) => obs.l)).toEqual([
      { dependency: 'auth_provider', outcome: 'http_error' },
      { dependency: 'auth_provider' },
    ])
  })

  it('records network_error without a latency and throws naming the host', async () => {
    const failure = new TypeError('Failed to fetch')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw failure
      }),
    )

    const thrown = await timedFetch(
      'vault_api',
      'https://api.example/auth/zklogin?x=1',
    ).catch((error) => error)

    expect(thrown.message).toBe('Could not reach api.example')
    expect(thrown.cause).toBe(failure)
    expect(recorded()).toEqual([
      {
        m: 'vault_dependency_requests_total',
        l: { dependency: 'vault_api', outcome: 'network_error' },
        v: 1,
      },
    ])
  })

  it('rethrows an abort unchanged', async () => {
    const abort = new DOMException('The user aborted a request.', 'AbortError')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw abort
      }),
    )

    await expect(timedFetch('vault_api', 'https://api.example')).rejects.toBe(
      abort,
    )
  })
})

describe('timedSuiRpc', () => {
  it('records ok and the latency when the call returns', async () => {
    await expect(timedSuiRpc(async () => 'result')).resolves.toBe('result')

    expect(recorded().map((obs) => obs.l)).toEqual([
      { dependency: 'sui_rpc', outcome: 'ok' },
      { dependency: 'sui_rpc' },
    ])
  })

  it.each([
    ['INVALID_ARGUMENT', rpcError('INVALID_ARGUMENT')],
    ['INTERNAL', rpcError('INTERNAL', 'Internal Server Error')],
  ])('records a %s status the fullnode returned as http_error', async (_code, error) => {
    await expect(
      timedSuiRpc(async () => {
        throw error
      }),
    ).rejects.toBe(error)
    expect(recorded().map((obs) => obs.l)).toEqual([
      { dependency: 'sui_rpc', outcome: 'http_error' },
      { dependency: 'sui_rpc' },
    ])
  })

  it.each([
    ['a failed fetch (Chrome)', rpcError('INTERNAL', 'Failed to fetch')],
    [
      'a failed fetch (Firefox)',
      rpcError('INTERNAL', 'NetworkError when attempting to fetch resource.'),
    ],
    ['a failed fetch (Safari)', rpcError('INTERNAL', 'Load failed')],
    [
      'an aborted request',
      rpcError('CANCELLED', 'The user aborted a request.'),
    ],
    ['a timed-out request', rpcError('DEADLINE_EXCEEDED')],
  ])('records %s as network_error', async (_label, error) => {
    await expect(
      timedSuiRpc(async () => {
        throw error
      }),
    ).rejects.toBe(error)
    expect(recorded().map((obs) => obs.l)).toEqual([
      { dependency: 'sui_rpc', outcome: 'network_error' },
    ])
  })

  it('records nothing for an error thrown before the request', async () => {
    const error = new Error('could not build the request')

    await expect(
      timedSuiRpc(async () => {
        throw error
      }),
    ).rejects.toBe(error)
    expect(recorded()).toEqual([])
  })
})
