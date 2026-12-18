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
 * When no response arrives it throws `Could not reach <host>` with fetch's
 * error as the cause; an abort is rethrown as is.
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
    if ((error as Error)?.name === 'AbortError') throw error
    const { host } = new URL(input instanceof Request ? input.url : input)
    throw Object.assign(new Error(`Could not reach ${host}`), { cause: error })
  }
  recordDependency(dependency, response.ok ? 'ok' : 'http_error', startedAt)
  return response
}

// fetch's rejection messages when no response arrived (Chrome, Firefox,
// Safari). grpc-web passes them on as an INTERNAL RpcError.
const FETCH_FAILURE_MESSAGES = [
  'Failed to fetch',
  'NetworkError when attempting to fetch resource.',
  'Load failed',
]

// grpc-web reports a status the fullnode returned, INTERNAL included, as an
// RpcError with that code. A request that got no response becomes INTERNAL
// with fetch's message, CANCELLED when aborted, or DEADLINE_EXCEEDED when it
// timed out. Any other error was thrown before a request went out, so it is
// not a call to the fullnode and returns null.
function suiRpcErrorOutcome(error: unknown): DependencyOutcome | null {
  if (!(error instanceof Error) || error.name !== 'RpcError') return null
  const { code } = error as Error & { code?: unknown }
  if (
    typeof code !== 'string' ||
    code === 'CANCELLED' ||
    code === 'DEADLINE_EXCEEDED'
  ) {
    return 'network_error'
  }
  if (code === 'INTERNAL' && FETCH_FAILURE_MESSAGES.includes(error.message)) {
    return 'network_error'
  }
  return 'http_error'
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
    const outcome = suiRpcErrorOutcome(error)
    if (outcome) recordDependency('sui_rpc', outcome, startedAt)
    throw error
  }
}
