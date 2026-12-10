import type { LOGIN_FLOWS, LOGIN_STEPS } from './metrics'
import { recordCount, recordDuration } from './record'

export type LoginFlow = (typeof LOGIN_FLOWS)[number]
export type LoginStep = (typeof LOGIN_STEPS)[number]

const LOGIN_STEP = Symbol('loginStep')

type StepTagged = { [LOGIN_STEP]?: LoginStep }

/**
 * Marks the login step an error came from and returns the same error. An
 * error already marked keeps its step, so the innermost step wins.
 */
export function tagLoginStep(error: unknown, step: LoginStep): unknown {
  if (typeof error !== 'object' || error === null) return error
  if ((error as StepTagged)[LOGIN_STEP] !== undefined) return error
  Object.defineProperty(error, LOGIN_STEP, { value: step })
  return error
}

/** Runs `run`, marking anything it throws with `step`. */
export async function withLoginStep<T>(
  step: LoginStep,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw tagLoginStep(error, step)
  }
}

/** The step an error was marked with, or `fallback`. */
export function loginStepOf(error: unknown, fallback: LoginStep): LoginStep {
  if (typeof error !== 'object' || error === null) return fallback
  return (error as StepTagged)[LOGIN_STEP] ?? fallback
}

/** Records a completed login and, when `startedAt` is known, its duration. */
export function recordLoginSuccess(
  flow: LoginFlow,
  startedAt: number | undefined,
): void {
  recordCount('vault_login_total', { flow, step: 'done', outcome: 'success' })
  if (startedAt === undefined) return
  recordDuration('vault_login_seconds', { flow }, Date.now() - startedAt)
}

/** Records a login that stopped at `step`. Failures are not timed. */
export function recordLoginFailure(
  flow: LoginFlow,
  step: LoginStep,
  outcome: 'cancel' | 'error',
): void {
  recordCount('vault_login_total', { flow, step, outcome })
}

const WEB_LOGIN_STARTED_AT_KEY = 'evevault:web-login-started-at'

/** Stores the time the web login redirect started, for the callback page. */
export function markWebLoginStarted(): void {
  if (typeof sessionStorage === 'undefined') return
  sessionStorage.setItem(WEB_LOGIN_STARTED_AT_KEY, String(Date.now()))
}

/** Returns and clears the stored web login start time. */
export function takeWebLoginStartedAt(): number | undefined {
  if (typeof sessionStorage === 'undefined') return undefined
  const value = sessionStorage.getItem(WEB_LOGIN_STARTED_AT_KEY)
  sessionStorage.removeItem(WEB_LOGIN_STARTED_AT_KEY)
  const startedAt = Number(value)
  return value !== null && Number.isFinite(startedAt) ? startedAt : undefined
}
