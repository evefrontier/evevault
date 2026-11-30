import { browser } from '@wxt-dev/browser'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { chromeStorageAdapter, localStorageAdapter } from '#/adapters'
import type { TelemetryConsent, TelemetryState } from '#/types'
import { isWeb } from '#/utils/environment'
import { TELEMETRY_STORAGE_KEY } from '#/utils/storageKeys'

/**
 * Opt-in consent for usage statistics. `unset` until the user answers
 * the first-run prompt; only `granted` records anything. Not cleared on logout
 * or vault reset.
 */
export const useTelemetryStore = create<TelemetryState>()(
  persist(
    (set) => ({
      telemetryConsent: 'unset',
      setTelemetryConsent: (consent: Exclude<TelemetryConsent, 'unset'>) =>
        set({ telemetryConsent: consent }),
    }),
    {
      name: TELEMETRY_STORAGE_KEY,
      storage: createJSONStorage(() =>
        isWeb() ? localStorageAdapter : chromeStorageAdapter,
      ),
      partialize: (state) => ({ telemetryConsent: state.telemetryConsent }),
    },
  ),
)

// Picks up consent changes made in other tabs or extension contexts.
if (isWeb()) {
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key === TELEMETRY_STORAGE_KEY) {
        void useTelemetryStore.persist.rehydrate()
      }
    })
  }
} else if (browser?.storage) {
  browser.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[TELEMETRY_STORAGE_KEY]) {
      void useTelemetryStore.persist.rehydrate()
    }
  })
}

export function isTelemetryGranted(): boolean {
  return useTelemetryStore.getState().telemetryConsent === 'granted'
}

/** Platform consent steps, e.g. Firefox's built-in data collection prompt. */
export interface TelemetryConsentHooks {
  /** Called from the user's click; resolves true when the platform grants. */
  requestGrant?: () => Promise<boolean>
  /** Called after the user turns statistics off. */
  revoke?: () => Promise<void>
}

let consentHooks: TelemetryConsentHooks = {}

export function setTelemetryConsentHooks(next: TelemetryConsentHooks): void {
  consentHooks = next
}

/**
 * Turns statistics on, asking the platform first when it has its own prompt.
 * Must be called from a click handler. A refused prompt records `denied`.
 */
export async function grantTelemetryConsent(): Promise<boolean> {
  let granted = true
  if (consentHooks.requestGrant) {
    granted = await consentHooks.requestGrant().catch(() => false)
  }
  useTelemetryStore
    .getState()
    .setTelemetryConsent(granted ? 'granted' : 'denied')
  return granted
}

/** Turns statistics off, then withdraws any platform permission. */
export async function denyTelemetryConsent(): Promise<void> {
  useTelemetryStore.getState().setTelemetryConsent('denied')
  await consentHooks.revoke?.().catch(() => {})
}
