import type { TenantId } from '@evefrontier/wallet-core/tenant'
import { isTelemetryGranted } from '#/stores/telemetryStore'
import {
  getTelemetryEndpoint,
  getTelemetrySurface,
  getTelemetryTenant,
  getTelemetryVersion,
} from './context'
import { TELEMETRY_SCHEMA_VERSION, type TelemetryObservation } from './metrics'

export interface TelemetryPayload {
  schema_version: number
  app_version: string
  surface: string
  tenant: string
  observations: TelemetryObservation[]
}

export function buildTelemetryPayload(
  observations: TelemetryObservation[],
  tenantId: TenantId,
): TelemetryPayload {
  return {
    schema_version: TELEMETRY_SCHEMA_VERSION,
    app_version: getTelemetryVersion(),
    surface: getTelemetrySurface(),
    tenant: getTelemetryTenant(tenantId),
    observations,
  }
}

/**
 * POSTs a batch without cookies or auth headers. Does nothing if consent was
 * withdrawn after the observations were queued. Errors are swallowed.
 */
export async function sendTelemetryBatch(
  observations: TelemetryObservation[],
  tenantId: TenantId,
): Promise<void> {
  if (observations.length === 0 || !isTelemetryGranted()) return
  try {
    await fetch(getTelemetryEndpoint(tenantId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      keepalive: true,
      body: JSON.stringify(buildTelemetryPayload(observations, tenantId)),
    })
  } catch {
    // Dropped: telemetry is best-effort.
  }
}
