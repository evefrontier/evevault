import { TenantId } from '@evefrontier/wallet-core/tenant'
import type { TenantConfig, Tier } from '#/types'
import { TENANT_KEYS } from './constants'
import { isWeb } from './environment'

export const DEFAULT_TENANT_ID = TenantId.STILLNESS

const KNOWN_TENANT_IDS: TenantId[] = Object.keys(TENANT_KEYS) as TenantId[]

const TIERS: readonly Tier[] = ['dev', 'test', 'uat', 'ptu', 'live']

/**
 * Returns the tier the web image was built for (VITE_TIER), or undefined for
 * builds without one (extension, local dev). Throws on an unknown value rather
 * than falling back to every tenant.
 */
export function getBuildTier(): Tier | undefined {
  const tier = import.meta.env.VITE_TIER
  if (!tier) return undefined
  if (!TIERS.includes(tier as Tier)) {
    throw new Error(`Unknown VITE_TIER: ${tier}`)
  }
  return tier as Tier
}

function normalizeOrigin(url: string): string {
  return url.replace(/\/$/, '')
}

function isWebProduction(): boolean {
  if (!isWeb()) return false
  const nodeEnv =
    typeof globalThis !== 'undefined' &&
    (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env
      ?.NODE_ENV
  const importMetaMode =
    typeof import.meta !== 'undefined' &&
    (import.meta as { env?: { MODE?: string } }).env?.MODE
  const mode = nodeEnv ?? importMetaMode
  return mode === 'production'
}

/** True when the web app is running on the tenant's own site (e.g. the PTU site). */
function isServedFromCurrentOrigin(tenantId: TenantId): boolean {
  if (!isWeb() || typeof window === 'undefined') return false
  return (
    normalizeOrigin(TENANT_KEYS[tenantId].webOrigin) ===
    normalizeOrigin(window.location.origin)
  )
}

/**
 * Returns FusionAuth client config for the given tenant.
 */
export function getTenantConfig(tenantId: TenantId): TenantConfig {
  return TENANT_KEYS[tenantId] ?? TENANT_KEYS[getDefaultTenantId()]
}

/**
 * Returns the default tenant: the build tier's first tenant, or stillness for
 * builds without a tier.
 */
export function getDefaultTenantId(): TenantId {
  if (!getBuildTier()) return DEFAULT_TENANT_ID
  return getAvailableTenantIds()[0] ?? DEFAULT_TENANT_ID
}

/**
 * Returns available tenant ids. With a build tier, returns that tier's tenants
 * (every tenant for dev) regardless of devMode. Otherwise the default tenant is
 * always listed, and other tenants are listed when devMode is true, or when
 * they are not dev-only (isDev) and the web app is running on their webOrigin.
 * In web production mode all tenants (including the default) are then filtered
 * to those whose webOrigin matches
 * window.location.origin.
 */
export function getAvailableTenantIds(devMode = false): TenantId[] {
  const tier = getBuildTier()
  if (tier) {
    return KNOWN_TENANT_IDS.filter(
      (id) => tier === 'dev' || TENANT_KEYS[id].tier === tier,
    )
  }

  const ids: TenantId[] = [DEFAULT_TENANT_ID]

  for (const id of KNOWN_TENANT_IDS) {
    if (id === DEFAULT_TENANT_ID) continue
    if (!devMode && (TENANT_KEYS[id].isDev || !isServedFromCurrentOrigin(id)))
      continue
    ids.push(id)
  }

  if (isWebProduction() && typeof window !== 'undefined') {
    const origin = normalizeOrigin(window.location.origin)
    return ids.filter(
      (id) => normalizeOrigin(TENANT_KEYS[id].webOrigin) === origin,
    )
  }

  return ids
}

/**
 * Returns true if the given string is a valid/available tenant id.
 * Pass devMode when checking from async context (e.g. callback) so dev-only tenants are allowed when dev mode is on.
 */
export function isAvailableTenantId(
  value: string,
  devMode?: boolean,
): value is TenantId {
  return getAvailableTenantIds(devMode ?? false).includes(value as TenantId)
}

/** Display labels for server (tenant) ids in the UI. "default" shows as "Utopia" (server name). */
const TENANT_LABELS: Record<TenantId, string> = {
  stillness: 'Stillness',
  liminality: 'Liminality',
  penumbra: 'Penumbra',
  utopia: 'Utopia',
  umbra: 'Umbra',
  tauceti: 'Tauceti',
  taurus: 'Taurus',
  tesseract: 'Tesseract',
  tetra: 'Tetra',
  tiaki: 'Tiaki',
  tunguska: 'Tunguska',
}

/**
 * Returns the display label for a tenant id (e.g. "utopia" -> "Utopia").
 * Falls back to the id with first letter capitalized if unknown.
 */
export function getTenantLabel(tenantId: TenantId): string {
  return (
    TENANT_LABELS[tenantId as TenantId] ??
    tenantId.charAt(0).toUpperCase() + tenantId.slice(1)
  )
}
