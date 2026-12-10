import type { DEPENDENCIES, DEPENDENCY_OUTCOMES } from './metrics'
import { recordCount, recordDuration } from './record'

export type Dependency = (typeof DEPENDENCIES)[number]
type DependencyOutcome = (typeof DEPENDENCY_OUTCOMES)[number]

function recordDependency(
  dependency: Dependency,
  outcome: DependencyOutcome,
  startedAt: number,
): void {
  recordCount('vault_dependency_requests_total', { dependency, outcome })
  // A network error has no response to time.
  if (outcome !== 'network_error') {
    recordDuration(
      'vault_dependency_seconds',
      { dependency },
      Date.now() - startedAt,
    )
  }
}

/**
 * Calls `fetch` and records the outcome and, when a response arrives, the time
 * until its headers. Only the dependency name is recorded, never the URL.
 */
export async function timedFetch(
  dependency: Dependency,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const startedAt = Date.now()
  let response: Response
  try {
    response = await fetch(input, init)
  } catch (error) {
    recordDependency(dependency, 'network_error', startedAt)
    throw error
  }
  recordDependency(dependency, response.ok ? 'ok' : 'http_error', startedAt)
  return response
}

// grpc-web reports a status the fullnode returned as an RpcError with that
// code, and a request that got no answer as INTERNAL.
function suiRpcErrorOutcome(error: unknown): DependencyOutcome {
  const code =
    error instanceof Error && error.name === 'RpcError'
      ? (error as Error & { code?: unknown }).code
      : undefined
  return typeof code === 'string' && code !== 'INTERNAL'
    ? 'http_error'
    : 'network_error'
}

/**
 * Runs a Sui RPC call and records it as `sui_rpc`. A returned value counts as
 * `ok`, including a transaction the chain executed but reported as failed.
 */
export async function timedSuiRpc<T>(call: () => Promise<T>): Promise<T> {
  const startedAt = Date.now()
  try {
    const result = await call()
    recordDependency('sui_rpc', 'ok', startedAt)
    return result
  } catch (error) {
    recordDependency('sui_rpc', suiRpcErrorOutcome(error), startedAt)
    throw error
  }
}
