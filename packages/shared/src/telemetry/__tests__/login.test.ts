import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('#/utils/environment', () => ({
  isWeb: vi.fn(() => true),
  isExtension: vi.fn(() => false),
  isBrowser: vi.fn(() => true),
}))

import { useTelemetryStore } from '#/stores/telemetryStore'
import {
  loginStepOf,
  markWebLoginStarted,
  recordLoginFailure,
  recordLoginSuccess,
  setTelemetrySink,
  type TelemetryObservation,
  tagLoginStep,
  takeWebLoginStartedAt,
  withLoginStep,
} from '#/telemetry'

const sink = vi.fn<(obs: TelemetryObservation) => void>()

beforeEach(() => {
  sink.mockReset()
  setTelemetrySink(sink)
  useTelemetryStore.setState({ telemetryConsent: 'granted' })
  sessionStorage.clear()
})

afterEach(() => {
  setTelemetrySink(null)
  useTelemetryStore.setState({ telemetryConsent: 'unset' })
  vi.useRealTimers()
})

describe('login steps', () => {
  it('marks an error with the step it was thrown from', async () => {
    const error = new Error('token request failed')

    await expect(
      withLoginStep('token_exchange', async () => {
        throw error
      }),
    ).rejects.toBe(error)
    expect(loginStepOf(error, 'done')).toBe('token_exchange')
  })

  it('keeps the innermost step', async () => {
    const error = tagLoginStep(new Error('bad nonce'), 'jwt_verify')

    await expect(
      withLoginStep('token_exchange', async () => {
        throw error
      }),
    ).rejects.toBe(error)
    expect(loginStepOf(error, 'done')).toBe('jwt_verify')
  })

  it('falls back for unmarked errors and non-objects', () => {
    expect(loginStepOf(new Error('x'), 'idp')).toBe('idp')
    expect(loginStepOf('x', 'done')).toBe('done')
    expect(tagLoginStep('x', 'idp')).toBe('x')
  })

  it('returns the result when nothing throws', async () => {
    await expect(withLoginStep('idp', async () => 42)).resolves.toBe(42)
  })
})

describe('recordLoginSuccess / recordLoginFailure', () => {
  it('records a success and its duration', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)

    recordLoginSuccess('ext_popup', 7_500)

    expect(sink.mock.calls.map(([obs]) => obs)).toEqual([
      {
        m: 'vault_login_total',
        l: { flow: 'ext_popup', step: 'done', outcome: 'success' },
        v: 1,
      },
      { m: 'vault_login_seconds', l: { flow: 'ext_popup' }, v: 2500 },
    ])
  })

  it('records a success without a duration when the start is unknown', () => {
    recordLoginSuccess('web', undefined)

    expect(sink).toHaveBeenCalledTimes(1)
    expect(sink).toHaveBeenCalledWith({
      m: 'vault_login_total',
      l: { flow: 'web', step: 'done', outcome: 'success' },
      v: 1,
    })
  })

  it('records a failure at its step without a duration', () => {
    recordLoginFailure('dapp_connect', 'idp', 'cancel')

    expect(sink).toHaveBeenCalledTimes(1)
    expect(sink).toHaveBeenCalledWith({
      m: 'vault_login_total',
      l: { flow: 'dapp_connect', step: 'idp', outcome: 'cancel' },
      v: 1,
    })
  })
})

describe('web login start time', () => {
  it('returns the stored start once', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_234)

    markWebLoginStarted()

    expect(takeWebLoginStartedAt()).toBe(1_234)
    expect(takeWebLoginStartedAt()).toBeUndefined()
  })

  it('ignores a value that is not a number', () => {
    sessionStorage.setItem('evevault:web-login-started-at', 'abc')

    expect(takeWebLoginStartedAt()).toBeUndefined()
  })
})
