import {
  afterUnlockFailure,
  FREE_UNLOCK_ATTEMPTS,
  toUnlockAttempts,
  UNLOCK_ATTEMPTS_STORAGE_KEY,
  type UnlockAttempts,
} from '@evevault/shared/utils'
import { browser } from 'wxt/browser'

export { FREE_UNLOCK_ATTEMPTS }

async function readAttempts(now: number): Promise<UnlockAttempts> {
  return toUnlockAttempts(
    (await browser.storage.local.get(UNLOCK_ATTEMPTS_STORAGE_KEY))[
      UNLOCK_ATTEMPTS_STORAGE_KEY
    ],
    now,
  )
}

/** Milliseconds until another unlock may be tried; 0 when unlocking is allowed. */
export async function unlockPausedForMs(now = Date.now()): Promise<number> {
  return Math.max(0, (await readAttempts(now)).pausedUntil - now)
}

/**
 * Counts a wrong PIN. From the fifth in a row, unlocking pauses for 30
 * seconds, doubling with each further one up to 15 minutes.
 */
export async function recordUnlockFailure(now = Date.now()): Promise<void> {
  await browser.storage.local.set({
    [UNLOCK_ATTEMPTS_STORAGE_KEY]: afterUnlockFailure(
      await readAttempts(now),
      now,
    ),
  })
}

/** Forgets earlier wrong PINs after a successful unlock. */
export async function clearUnlockFailures(): Promise<void> {
  await browser.storage.local.remove(UNLOCK_ATTEMPTS_STORAGE_KEY)
}
