/** Wrong PINs allowed in a row before unlocking is paused. */
export const FREE_UNLOCK_ATTEMPTS = 5

const FIRST_PAUSE_MS = 30_000
const MAX_PAUSE_MS = 15 * 60_000

export type UnlockAttempts = { failures: number; pausedUntil: number }

/**
 * Reads stored attempts; anything missing or malformed counts as none. A pause
 * never ends later than the longest pause counted from `now`.
 */
export function toUnlockAttempts(stored: unknown, now: number): UnlockAttempts {
  const value = (stored ?? {}) as Partial<UnlockAttempts>
  return {
    failures: Number(value.failures) || 0,
    pausedUntil: Math.min(Number(value.pausedUntil) || 0, now + MAX_PAUSE_MS),
  }
}

/**
 * Attempts after one more wrong PIN. From the fifth in a row, unlocking pauses
 * for 30 seconds, doubling with each further one up to 15 minutes.
 */
export function afterUnlockFailure(
  attempts: UnlockAttempts,
  now: number,
): UnlockAttempts {
  const failures = attempts.failures + 1
  const over = failures - FREE_UNLOCK_ATTEMPTS
  const pausedUntil =
    over < 0 ? 0 : now + Math.min(FIRST_PAUSE_MS * 2 ** over, MAX_PAUSE_MS)
  return { failures, pausedUntil }
}

export function unlockPausedMessage(pausedMs: number): string {
  const seconds = Math.ceil(pausedMs / 1000)
  const minutes = Math.ceil(seconds / 60)
  const wait =
    seconds < 60
      ? `${seconds} second${seconds === 1 ? '' : 's'}`
      : `${minutes} minute${minutes === 1 ? '' : 's'}`
  return `Too many incorrect PIN attempts. Try again in ${wait}.`
}
