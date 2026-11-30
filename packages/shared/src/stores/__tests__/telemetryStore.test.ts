import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('#/utils/environment', () => ({
  isWeb: vi.fn(() => true),
  isExtension: vi.fn(() => false),
  isBrowser: vi.fn(() => true),
}))

import {
  denyTelemetryConsent,
  grantTelemetryConsent,
  setTelemetryConsentHooks,
  useTelemetryStore,
} from '#/stores/telemetryStore'
import { TELEMETRY_STORAGE_KEY } from '#/utils/storageKeys'

const consent = () => useTelemetryStore.getState().telemetryConsent

describe('telemetry consent', () => {
  afterEach(() => {
    setTelemetryConsentHooks({})
    useTelemetryStore.setState({ telemetryConsent: 'unset' })
  })

  it('grants and denies without platform hooks', async () => {
    await expect(grantTelemetryConsent()).resolves.toBe(true)
    expect(consent()).toBe('granted')
    await denyTelemetryConsent()
    expect(consent()).toBe('denied')
  })

  it('records denied when the platform prompt is refused', async () => {
    setTelemetryConsentHooks({ requestGrant: async () => false })
    await expect(grantTelemetryConsent()).resolves.toBe(false)
    expect(consent()).toBe('denied')
  })

  it('records denied when the platform prompt throws', async () => {
    setTelemetryConsentHooks({
      requestGrant: () => Promise.reject(new Error('no gesture')),
    })
    await grantTelemetryConsent()
    expect(consent()).toBe('denied')
  })

  it('stops recording before revoking the platform permission', async () => {
    useTelemetryStore.setState({ telemetryConsent: 'granted' })
    const revoke = vi.fn(async () => {
      expect(consent()).toBe('denied')
    })
    setTelemetryConsentHooks({ revoke })
    await denyTelemetryConsent()
    expect(revoke).toHaveBeenCalledTimes(1)
  })

  it('follows consent withdrawn in another tab', async () => {
    useTelemetryStore.setState({ telemetryConsent: 'granted' })
    const persisted = JSON.stringify({
      state: { telemetryConsent: 'denied' },
      version: 0,
    })
    window.localStorage.setItem(TELEMETRY_STORAGE_KEY, persisted)

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: TELEMETRY_STORAGE_KEY,
        newValue: persisted,
      }),
    )

    await vi.waitFor(() => expect(consent()).toBe('denied'))
    window.localStorage.removeItem(TELEMETRY_STORAGE_KEY)
  })
})
