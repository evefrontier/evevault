import { TenantId } from '@evefrontier/wallet-core/tenant'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('#/utils/environment', () => ({
  isWeb: vi.fn(() => true),
  isExtension: vi.fn(() => false),
  isBrowser: vi.fn(() => true),
}))

import { useTelemetryStore } from '#/stores/telemetryStore'
import {
  createTelemetryBuffer,
  isValidObservation,
  MAX_DURATION_MS,
  recordCount,
  recordDuration,
  recordObservation,
  sendTelemetryBatch,
  setTelemetrySink,
  type TelemetryObservation,
} from '#/telemetry'
import {
  __resetTelemetryContextForTests,
  coarseVersion,
  getTelemetryEndpoint,
  getTelemetryRequestHeaders,
  getTelemetryTenant,
  setTelemetryContext,
} from '#/telemetry/context'
import {
  EVEVAULT_STORAGE_KEYS,
  TELEMETRY_STORAGE_KEY,
} from '#/utils/storageKeys'

const signObs: TelemetryObservation = {
  m: 'vault_sign_requests_total',
  l: { action: 'sign_tx', outcome: 'approved' },
  v: 1,
}

describe('isValidObservation', () => {
  it('accepts catalog values', () => {
    expect(isValidObservation(signObs)).toBe(true)
  })

  it('rejects values outside the catalog', () => {
    expect(
      isValidObservation({
        ...signObs,
        l: { action: 'sign_tx', outcome: '0xabc' },
      }),
    ).toBe(false)
  })

  it('rejects extra or missing labels', () => {
    expect(
      isValidObservation({
        ...signObs,
        l: { ...signObs.l, origin: 'returning' },
      }),
    ).toBe(false)
    expect(isValidObservation({ ...signObs, l: { action: 'sign_tx' } })).toBe(
      false,
    )
  })

  it('rejects unknown metrics and bad values', () => {
    expect(
      isValidObservation({
        ...signObs,
        m: 'nope' as TelemetryObservation['m'],
      }),
    ).toBe(false)
    expect(isValidObservation({ ...signObs, v: -1 })).toBe(false)
    expect(isValidObservation({ ...signObs, v: Number.NaN })).toBe(false)
  })

  it('rejects durations above the collector limit', () => {
    const obs: TelemetryObservation = {
      m: 'vault_tx_confirm_seconds',
      l: { source: 'wallet' },
      v: MAX_DURATION_MS,
    }
    expect(isValidObservation(obs)).toBe(true)
    expect(isValidObservation({ ...obs, v: MAX_DURATION_MS + 10 })).toBe(false)
  })

  it('rejects inherited metric names and label keys', () => {
    expect(
      isValidObservation({
        m: 'constructor' as TelemetryObservation['m'],
        l: {},
        v: 1,
      }),
    ).toBe(false)
    expect(
      isValidObservation({
        ...signObs,
        l: { action: 'sign_tx', toString: 'approved' },
      }),
    ).toBe(false)
  })
})

describe('recordCount / recordDuration', () => {
  const sink = vi.fn()

  beforeEach(() => {
    sink.mockReset()
    setTelemetrySink(sink)
  })

  afterEach(() => {
    setTelemetrySink(null)
    useTelemetryStore.setState({ telemetryConsent: 'unset' })
  })

  it.each(['unset', 'denied'] as const)('drops everything when %s', (c) => {
    useTelemetryStore.setState({ telemetryConsent: c })
    recordCount('vault_sign_requests_total', {
      action: 'sign_tx',
      outcome: 'approved',
    })
    recordDuration('vault_login_seconds', { flow: 'web' }, 1234)
    expect(sink).not.toHaveBeenCalled()
  })

  it('forwards when granted and rounds durations to 10 ms', () => {
    useTelemetryStore.setState({ telemetryConsent: 'granted' })
    recordCount('vault_sign_requests_total', {
      action: 'sign_tx',
      outcome: 'approved',
    })
    recordDuration('vault_login_seconds', { flow: 'web' }, 1234)
    expect(sink).toHaveBeenNthCalledWith(1, signObs)
    expect(sink).toHaveBeenNthCalledWith(2, {
      m: 'vault_login_seconds',
      l: { flow: 'web' },
      v: 1230,
    })
  })

  it('accepts well-formed observations from other contexts', () => {
    useTelemetryStore.setState({ telemetryConsent: 'granted' })
    recordObservation(signObs)
    recordObservation({ m: 'vault_sign_requests_total', l: 'x', v: 1 })
    recordObservation(null)
    expect(sink).toHaveBeenCalledTimes(1)
    expect(sink).toHaveBeenCalledWith(signObs)
  })

  it('clamps durations to the collector limit', () => {
    useTelemetryStore.setState({ telemetryConsent: 'granted' })
    recordDuration('vault_login_seconds', { flow: 'web' }, MAX_DURATION_MS * 2)
    expect(sink).toHaveBeenCalledWith({
      m: 'vault_login_seconds',
      l: { flow: 'web' },
      v: MAX_DURATION_MS,
    })
  })

  it.each([
    ['granted', 1],
    ['denied', 0],
  ] as const)('holds observations until consent has loaded (%s)', async (consent, calls) => {
    const hasHydrated = vi
      .spyOn(useTelemetryStore.persist, 'hasHydrated')
      .mockReturnValue(false)
    recordCount('vault_sign_requests_total', {
      action: 'sign_tx',
      outcome: 'approved',
    })
    expect(sink).not.toHaveBeenCalled()

    hasHydrated.mockRestore()
    localStorage.setItem(
      TELEMETRY_STORAGE_KEY,
      JSON.stringify({ state: { telemetryConsent: consent }, version: 0 }),
    )
    await useTelemetryStore.persist.rehydrate()
    expect(sink).toHaveBeenCalledTimes(calls)
    localStorage.removeItem(TELEMETRY_STORAGE_KEY)
  })

  it('drops invalid label values at runtime', () => {
    useTelemetryStore.setState({ telemetryConsent: 'granted' })
    recordCount('vault_connect_requests_total', {
      origin: 'https://dapp.example' as 'returning',
    })
    expect(sink).not.toHaveBeenCalled()
  })
})

describe('createTelemetryBuffer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('flushes at maxBatch', async () => {
    const send = vi.fn()
    const buffer = createTelemetryBuffer({ send, maxBatch: 2 })
    buffer.push(signObs)
    expect(send).not.toHaveBeenCalled()
    buffer.push(signObs)
    await vi.runAllTimersAsync()
    expect(send).toHaveBeenCalledWith([signObs, signObs])
    expect(buffer.size()).toBe(0)
  })

  it('flushes after the jittered delay', async () => {
    const send = vi.fn()
    const buffer = createTelemetryBuffer({
      send,
      delayMs: 1000,
      random: () => 0,
    })
    buffer.push(signObs)
    await vi.advanceTimersByTimeAsync(499)
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(send).toHaveBeenCalledWith([signObs])
  })

  it('drops the oldest beyond cap', async () => {
    const send = vi.fn()
    const buffer = createTelemetryBuffer({ send, cap: 2, maxBatch: 10 })
    const a = { ...signObs, v: 1 }
    const b = { ...signObs, l: { action: 'connect', outcome: 'approved' } }
    const c = { ...signObs, l: { action: 'connect', outcome: 'rejected' } }
    buffer.push(a)
    buffer.push(b)
    buffer.push(c)
    await buffer.flush()
    expect(send).toHaveBeenCalledWith([b, c])
  })

  it('swallows send errors', async () => {
    const buffer = createTelemetryBuffer({
      send: () => Promise.reject(new Error('down')),
    })
    buffer.push(signObs)
    await expect(buffer.flush()).resolves.toBeUndefined()
  })
})

describe('sendTelemetryBatch', () => {
  const fetchMock = vi.fn(() => Promise.resolve(new Response(null)))

  beforeEach(() => {
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    setTelemetryContext({ appVersion: '0.1.1' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    __resetTelemetryContextForTests()
    useTelemetryStore.setState({ telemetryConsent: 'unset' })
  })

  it('sends nothing without consent', async () => {
    useTelemetryStore.setState({ telemetryConsent: 'denied' })
    await sendTelemetryBatch([signObs], TenantId.STILLNESS)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('posts a coarse payload without credentials', async () => {
    useTelemetryStore.setState({ telemetryConsent: 'granted' })
    await sendTelemetryBatch([signObs], TenantId.STILLNESS)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe('https://api.live.pub.evefrontier.com/vault/telemetry')
    expect(init.credentials).toBe('omit')
    expect(init.headers).not.toHaveProperty('Authorization')
    expect(JSON.parse(init.body as string)).toEqual({
      schema_version: 1,
      app_version: '0.1',
      surface: 'web',
      tenant: 'live',
      observations: [signObs],
    })
  })

  it('swallows network errors', async () => {
    useTelemetryStore.setState({ telemetryConsent: 'granted' })
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await expect(
      sendTelemetryBatch([signObs], TenantId.STILLNESS),
    ).resolves.toBeUndefined()
  })
})

describe('context helpers', () => {
  it('coarsens versions', () => {
    expect(coarseVersion('0.1.1')).toBe('0.1')
    expect(coarseVersion('v1.20.3-beta')).toBe('1.20')
    expect(coarseVersion('unknown')).toBe('other')
  })

  it('buckets tenants and resolves endpoints by tier', () => {
    expect(getTelemetryTenant(TenantId.STILLNESS)).toBe('live')
    expect(getTelemetryTenant('liminality' as TenantId)).toBe('ptu')
    expect(getTelemetryTenant('tauceti' as TenantId)).toBe('other')
    expect(getTelemetryEndpoint('utopia' as TenantId)).toBe(
      'https://api.uat.pub.evefrontier.com/vault/telemetry',
    )
  })
})

describe('getTelemetryRequestHeaders', () => {
  afterEach(() => {
    __resetTelemetryContextForTests()
    useTelemetryStore.setState({ telemetryConsent: 'unset' })
  })

  it('returns version and surface only with consent', () => {
    setTelemetryContext({ appVersion: '0.1.1' })
    expect(getTelemetryRequestHeaders()).toEqual({})
    useTelemetryStore.setState({ telemetryConsent: 'granted' })
    expect(getTelemetryRequestHeaders()).toEqual({
      'X-EveVault-Version': '0.1',
      'X-EveVault-Surface': 'web',
    })
  })
})

describe('consent persistence', () => {
  it('is not cleared by vault reset', () => {
    expect(EVEVAULT_STORAGE_KEYS).not.toContain(TELEMETRY_STORAGE_KEY)
  })
})
