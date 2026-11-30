import { getCurrentTenantId } from '@evevault/shared/stores'
import {
  createTelemetryBuffer,
  sendTelemetryBatch,
  setTelemetryContext,
  setTelemetrySink,
  TELEMETRY_RECORD_MESSAGE,
} from '@evevault/shared/telemetry'
import { browser } from 'wxt/browser'
import { APP_VERSION } from '@/lib/appVersion'
import {
  installFirefoxConsentPrompt,
  syncFirefoxDataConsent,
} from '@/lib/firefoxDataConsent'

/**
 * Service worker: buffers observations and posts them to the tier of the
 * current tenant. A batch still in memory when the worker is suspended is lost.
 */
export function initBackgroundTelemetry(): void {
  setTelemetryContext({ appVersion: APP_VERSION })
  const buffer = createTelemetryBuffer({
    send: (batch) => sendTelemetryBatch(batch, getCurrentTenantId()),
  })
  setTelemetrySink(buffer.push)
  void syncFirefoxDataConsent()
}

/** Popup and sign windows: forwards observations to the service worker. */
export function initPopupTelemetry(): void {
  setTelemetryContext({ appVersion: APP_VERSION })
  installFirefoxConsentPrompt()
  setTelemetrySink((observation) => {
    void browser.runtime
      .sendMessage({ type: TELEMETRY_RECORD_MESSAGE, observation })
      .catch(() => {})
  })
}
