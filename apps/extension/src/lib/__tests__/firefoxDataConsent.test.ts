import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { store, hooks } = vi.hoisted(() => {
  const state = { telemetryConsent: 'unset' as string }
  return {
    hooks: { current: null as null | Record<string, () => Promise<unknown>> },
    store: {
      state,
      setTelemetryConsent: vi.fn((c: string) => {
        state.telemetryConsent = c
      }),
    },
  }
})

vi.mock('@evevault/shared/stores', () => ({
  setTelemetryConsentHooks: (h: Record<string, () => Promise<unknown>>) => {
    hooks.current = h
  },
  useTelemetryStore: {
    getState: () => ({
      telemetryConsent: store.state.telemetryConsent,
      setTelemetryConsent: store.setTelemetryConsent,
    }),
    persist: { hasHydrated: () => true, onFinishHydration: vi.fn() },
  },
}))

import {
  installFirefoxConsentPrompt,
  syncFirefoxDataConsent,
} from '@/lib/firefoxDataConsent'

type Listener = (p: { data_collection?: string[] }) => void

function installPermissions(granted: string[]) {
  const added: Listener[] = []
  const removed: Listener[] = []
  const permissions = {
    request: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    getAll: vi.fn(async () => ({ data_collection: granted })),
    onAdded: { addListener: (fn: Listener) => added.push(fn) },
    onRemoved: { addListener: (fn: Listener) => removed.push(fn) },
  }
  vi.stubGlobal('browser', { permissions })
  return { permissions, added, removed }
}

const USAGE = { data_collection: ['technicalAndInteraction'] }

describe('firefoxDataConsent', () => {
  beforeEach(() => {
    vi.stubEnv('FIREFOX', 'true')
    store.state.telemetryConsent = 'unset'
    store.setTelemetryConsent.mockClear()
    hooks.current = null
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('does nothing outside Firefox', async () => {
    vi.stubEnv('FIREFOX', '')
    const { permissions } = installPermissions([])
    installFirefoxConsentPrompt()
    await syncFirefoxDataConsent()
    expect(hooks.current).toBeNull()
    expect(permissions.getAll).not.toHaveBeenCalled()
  })

  it('routes Allow and opt-out through the permission API', async () => {
    const { permissions } = installPermissions([])
    installFirefoxConsentPrompt()
    await hooks.current?.requestGrant?.()
    expect(permissions.request).toHaveBeenCalledWith(USAGE)
    await hooks.current?.revoke?.()
    expect(permissions.remove).toHaveBeenCalledWith(USAGE)
  })

  it('adopts a permission granted at install or in about:addons', async () => {
    installPermissions(['technicalAndInteraction'])
    await syncFirefoxDataConsent()
    expect(store.state.telemetryConsent).toBe('granted')
  })

  it('withdraws stored consent when the permission is missing', async () => {
    store.state.telemetryConsent = 'granted'
    installPermissions([])
    await syncFirefoxDataConsent()
    expect(store.state.telemetryConsent).toBe('denied')
  })

  it('leaves an unanswered choice alone when not granted', async () => {
    installPermissions([])
    await syncFirefoxDataConsent()
    expect(store.setTelemetryConsent).not.toHaveBeenCalled()
  })

  it('follows later changes', async () => {
    const { added, removed } = installPermissions([])
    await syncFirefoxDataConsent()
    added[0]?.(USAGE)
    expect(store.state.telemetryConsent).toBe('granted')
    removed[0]?.(USAGE)
    expect(store.state.telemetryConsent).toBe('denied')
    removed[0]?.({ data_collection: ['healthInfo'] })
    expect(store.setTelemetryConsent).toHaveBeenCalledTimes(2)
  })
})
