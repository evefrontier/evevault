/**
 * Closed catalog of client health metrics. Every label value is a fixed
 * literal, so free-form strings (addresses, origins, error text) cannot be
 * recorded. Kept in sync with docs/telemetry.md and the backend allowlist.
 */

export const TELEMETRY_SCHEMA_VERSION = 1

export const SIGN_ACTIONS = [
  'connect',
  'sign_tx',
  'sign_exec_tx',
  'sign_sponsored_tx',
  'sign_message',
] as const

export const SIGN_OUTCOMES = [
  'approved',
  'rejected',
  'error',
  'abandoned',
  'no_permission',
] as const

export const TX_SOURCES = ['dapp', 'wallet', 'sponsored'] as const

export const TX_OUTCOMES = ['success', 'onchain_failure', 'rpc_error'] as const

export const LOGIN_FLOWS = ['ext_popup', 'dapp_connect', 'web'] as const

export const LOGIN_STEPS = [
  'idp',
  'token_exchange',
  'jwt_verify',
  'zklogin_address',
  'done',
] as const

export const LOGIN_OUTCOMES = ['success', 'cancel', 'error'] as const

export const DEPENDENCIES = ['sui_rpc', 'auth_provider', 'vault_api'] as const

export const DEPENDENCY_OUTCOMES = [
  'ok',
  'http_error',
  'network_error',
] as const

export const CONNECT_ORIGINS = ['first_time', 'returning'] as const

/** Values of the batch `surface` field. */
export const TELEMETRY_SURFACES = [
  'web',
  'ext-chrome',
  'ext-firefox',
  'ext',
] as const

/** Values of the batch `tenant` field. */
export const TELEMETRY_TENANTS = ['live', 'ptu', 'other'] as const

type OneOf<T extends readonly string[]> = T[number]

/** Counter name → label shape. */
export interface CounterLabels {
  vault_sign_requests_total: {
    action: OneOf<typeof SIGN_ACTIONS>
    outcome: OneOf<typeof SIGN_OUTCOMES>
  }
  vault_tx_submit_total: {
    source: OneOf<typeof TX_SOURCES>
    outcome: OneOf<typeof TX_OUTCOMES>
  }
  vault_login_total: {
    flow: OneOf<typeof LOGIN_FLOWS>
    step: OneOf<typeof LOGIN_STEPS>
    outcome: OneOf<typeof LOGIN_OUTCOMES>
  }
  vault_dependency_requests_total: {
    dependency: OneOf<typeof DEPENDENCIES>
    outcome: OneOf<typeof DEPENDENCY_OUTCOMES>
  }
  vault_connect_requests_total: {
    origin: OneOf<typeof CONNECT_ORIGINS>
  }
}

/** Histogram name → label shape. Values are durations in milliseconds. */
export interface HistogramLabels {
  vault_tx_confirm_seconds: { source: OneOf<typeof TX_SOURCES> }
  vault_login_seconds: { flow: OneOf<typeof LOGIN_FLOWS> }
  vault_dependency_seconds: { dependency: OneOf<typeof DEPENDENCIES> }
}

export type CounterName = keyof CounterLabels
export type HistogramName = keyof HistogramLabels
export type MetricName = CounterName | HistogramName

/** Largest duration the collector accepts; longer ones are clamped. */
export const MAX_DURATION_MS = 600_000

/** Metrics whose values are durations in milliseconds. */
export const HISTOGRAM_NAMES: readonly HistogramName[] = [
  'vault_tx_confirm_seconds',
  'vault_login_seconds',
  'vault_dependency_seconds',
]

/** Allowed values per label, per metric. Used for runtime validation. */
export const METRIC_CATALOG: Record<
  MetricName,
  Record<string, readonly string[]>
> = {
  vault_sign_requests_total: { action: SIGN_ACTIONS, outcome: SIGN_OUTCOMES },
  vault_tx_submit_total: { source: TX_SOURCES, outcome: TX_OUTCOMES },
  vault_login_total: {
    flow: LOGIN_FLOWS,
    step: LOGIN_STEPS,
    outcome: LOGIN_OUTCOMES,
  },
  vault_dependency_requests_total: {
    dependency: DEPENDENCIES,
    outcome: DEPENDENCY_OUTCOMES,
  },
  vault_connect_requests_total: { origin: CONNECT_ORIGINS },
  vault_tx_confirm_seconds: { source: TX_SOURCES },
  vault_login_seconds: { flow: LOGIN_FLOWS },
  vault_dependency_seconds: { dependency: DEPENDENCIES },
}

/** One recorded data point. `v` is 1 for counters, milliseconds for histograms. */
export interface TelemetryObservation {
  m: MetricName
  l: Record<string, string>
  v: number
}

// Ignores inherited keys such as `constructor` or `toString`.
const hasOwn = (obj: object, key: string) => Object.keys(obj).includes(key)

/** Returns true when every label key and value is in the catalog for `m`. */
export function isValidObservation(obs: TelemetryObservation): boolean {
  if (!hasOwn(METRIC_CATALOG, obs.m)) return false
  const allowed = METRIC_CATALOG[obs.m]
  const keys = Object.keys(obs.l)
  if (keys.length !== Object.keys(allowed).length) return false
  return (
    keys.every(
      (key) => hasOwn(allowed, key) && allowed[key].includes(obs.l[key] ?? ''),
    ) &&
    Number.isFinite(obs.v) &&
    obs.v >= 0 &&
    !(
      HISTOGRAM_NAMES.includes(obs.m as HistogramName) &&
      obs.v > MAX_DURATION_MS
    )
  )
}

/** Runtime message type a popup uses to hand observations to the background. */
export const TELEMETRY_RECORD_MESSAGE = 'telemetry_record'
