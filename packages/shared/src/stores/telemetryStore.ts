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

if (browser?.storage && !isWeb()) {
  browser.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[TELEMETRY_STORAGE_KEY]) {
      void useTelemetryStore.persist.rehydrate()
    }
  })
}

export function isTelemetryGranted(): boolean {
  return useTelemetryStore.getState().telemetryConsent === 'granted'
}
