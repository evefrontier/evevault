import type { TenantId } from '@evefrontier/wallet-core/tenant'
import { apiBaseUrlForTier } from '#/auth/getApiContext'
import { isTelemetryGranted } from '#/stores/telemetryStore'
import { isWeb } from '#/utils/environment'
import { getTenantConfig } from '#/utils/tenantConfig'
import type { TELEMETRY_SURFACES, TELEMETRY_TENANTS } from './metrics'

/** Coarse tenant bucket sent with each batch. */
export type TelemetryTenant = (typeof TELEMETRY_TENANTS)[number]

export type TelemetrySurface = (typeof TELEMETRY_SURFACES)[number]

interface TelemetryContext {
  appVersion: string
}

let context: TelemetryContext = { appVersion: 'unknown' }

/** Sets the build version, called once per app entry point at startup. */
export function setTelemetryContext(next: Partial<TelemetryContext>): void {
  context = { ...context, ...next }
}

/** Reduces a version to `major.minor`, or `other` when it isn't semver. */
export function coarseVersion(version: string): string {
  const match = /^v?(\d+)\.(\d+)\.\d+/.exec(version)
  return match ? `${match[1]}.${match[2]}` : 'other'
}

export function getTelemetryVersion(): string {
  return coarseVersion(context.appVersion)
}

/** `web`, `ext-<browser>` or `ext`. */
export function getTelemetrySurface(): TelemetrySurface {
  if (isWeb()) return 'web'
  const browserName: string | undefined = import.meta.env?.BROWSER
  return browserName === 'chrome' || browserName === 'firefox'
    ? `ext-${browserName}`
    : 'ext'
}

export function getTelemetryTenant(tenantId: TenantId): TelemetryTenant {
  const { tier } = getTenantConfig(tenantId)
  return tier === 'live' || tier === 'ptu' ? tier : 'other'
}

/** Collector URL on the tenant's API tier. Needs no JWT. */
export function getTelemetryEndpoint(tenantId: TenantId): string {
  const { tier } = getTenantConfig(tenantId)
  return `${apiBaseUrlForTier(tier)}/vault/telemetry`
}

/** Version and surface headers for API gateway requests; empty without consent. */
export function getTelemetryRequestHeaders(): Record<string, string> {
  if (!isTelemetryGranted()) return {}
  return {
    'X-EveVault-Version': getTelemetryVersion(),
    'X-EveVault-Surface': getTelemetrySurface(),
  }
}

/** Test-only. */
export function __resetTelemetryContextForTests(): void {
  context = { appVersion: 'unknown' }
}
