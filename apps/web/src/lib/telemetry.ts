import { getCurrentTenantId } from '@evevault/shared/stores'
import {
  createTelemetryBuffer,
  sendTelemetryBatch,
  setTelemetryContext,
  setTelemetrySink,
} from '@evevault/shared/telemetry'
import { APP_VERSION } from '@/lib/appVersion'

/**
 * Buffers observations in the page and posts them to the tier of the current
 * tenant. Flushes when the tab is hidden; `keepalive` lets that request
 * outlive the page.
 */
export function initWebTelemetry(): void {
  setTelemetryContext({ appVersion: APP_VERSION })
  const buffer = createTelemetryBuffer({
    send: (batch) => sendTelemetryBatch(batch, getCurrentTenantId()),
  })
  setTelemetrySink(buffer.push)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void buffer.flush()
  })
}
