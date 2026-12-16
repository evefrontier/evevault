import { UNLOCK_ATTEMPTS_STORAGE_KEY } from '@evevault/shared/utils'
import { browser } from 'wxt/browser'

/** Wrong PINs allowed in a row before unlocking is paused. */
export const FREE_UNLOCK_ATTEMPTS = 5

const FIRST_PAUSE_MS = 30_000
const MAX_PAUSE_MS = 15 * 60_000

type UnlockAttempts = { failures: number; pausedUntil: number }

async function readAttempts(): Promise<UnlockAttempts> {
  const stored = (await browser.storage.local.get(UNLOCK_ATTEMPTS_STORAGE_KEY))[
    UNLOCK_ATTEMPTS_STORAGE_KEY
  ] as Partial<UnlockAttempts> | undefined
  return {
    failures: Number(stored?.failures) || 0,
    pausedUntil: Number(stored?.pausedUntil) || 0,
  }
}

/** Milliseconds until another unlock may be tried; 0 when unlocking is allowed. */
export async function unlockPausedForMs(now = Date.now()): Promise<number> {
  return Math.max(0, (await readAttempts()).pausedUntil - now)
}

/**
 * Counts a wrong PIN. From the fifth in a row, unlocking pauses for 30
 * seconds, doubling with each further one up to 15 minutes.
 */
export async function recordUnlockFailure(now = Date.now()): Promise<void> {
  const failures = (await readAttempts()).failures + 1
  const over = failures - FREE_UNLOCK_ATTEMPTS
  const pausedUntil =
    over < 0 ? 0 : now + Math.min(FIRST_PAUSE_MS * 2 ** over, MAX_PAUSE_MS)
  await browser.storage.local.set({
    [UNLOCK_ATTEMPTS_STORAGE_KEY]: { failures, pausedUntil },
  })
}

/** Forgets earlier wrong PINs after a successful unlock. */
export async function clearUnlockFailures(): Promise<void> {
  await browser.storage.local.remove(UNLOCK_ATTEMPTS_STORAGE_KEY)
}
