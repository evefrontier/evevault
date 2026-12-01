import {
  setTelemetryConsentHooks,
  useTelemetryStore,
} from '@evevault/shared/stores'
import { browser } from 'wxt/browser'

/** The optional category usage statistics are declared under in the manifest. */
const USAGE_STATISTICS = { data_collection: ['technicalAndInteraction'] }

type DataCollectionPermissions = { data_collection?: string[] }

type PermissionEvent = {
  addListener: (fn: (p: DataCollectionPermissions) => void) => void
}

/** The parts of Firefox's permissions API that handle data collection. */
type FirefoxPermissionsApi = {
  request: (p: DataCollectionPermissions) => Promise<boolean>
  remove: (p: DataCollectionPermissions) => Promise<boolean>
  getAll: () => Promise<DataCollectionPermissions>
  onAdded: PermissionEvent
  onRemoved: PermissionEvent
}

function includesUsageStatistics(p: DataCollectionPermissions): boolean {
  return p.data_collection?.includes('technicalAndInteraction') ?? false
}

/** Firefox's permissions API, or null on other browsers. */
function firefoxPermissions(): FirefoxPermissionsApi | null {
  if (!import.meta.env.FIREFOX) return null
  const api = browser.permissions as unknown as
    | FirefoxPermissionsApi
    | undefined
  return api?.request ? api : null
}

/**
 * Popup and sign windows: Allow and the menu switch go through Firefox's
 * built-in data collection prompt. Turning statistics off removes the
 * permission.
 */
export function installFirefoxConsentPrompt(): void {
  const api = firefoxPermissions()
  if (!api) return
  setTelemetryConsentHooks({
    requestGrant: () => api.request(USAGE_STATISTICS),
    revoke: async () => {
      await api.remove(USAGE_STATISTICS)
    },
  })
}

function waitForHydration(): Promise<void> {
  const { persist } = useTelemetryStore
  if (persist.hasHydrated()) return Promise.resolve()
  return new Promise((resolve) => {
    const unsubscribe = persist.onFinishHydration(() => {
      unsubscribe()
      resolve()
    })
  })
}

function applyPermission(granted: boolean): void {
  const store = useTelemetryStore.getState()
  if (granted && store.telemetryConsent !== 'granted') {
    store.setTelemetryConsent('granted')
  } else if (!granted && store.telemetryConsent === 'granted') {
    store.setTelemetryConsent('denied')
  }
}

/**
 * Service worker: keeps stored consent in line with the Firefox permission,
 * which the user can also change at install time or in about:addons.
 */
export async function syncFirefoxDataConsent(): Promise<void> {
  const api = firefoxPermissions()
  if (!api) return

  api.onAdded.addListener((p) => {
    if (includesUsageStatistics(p)) applyPermission(true)
  })
  api.onRemoved.addListener((p) => {
    if (includesUsageStatistics(p)) applyPermission(false)
  })

  await waitForHydration()
  applyPermission(includesUsageStatistics(await api.getAll()))
}
