import { describe, expect, it } from 'vitest'
import {
  afterUnlockFailure,
  FREE_UNLOCK_ATTEMPTS,
  toUnlockAttempts,
  unlockPausedMessage,
} from '#/utils/unlockThrottle'

const fail = (times: number, now = 0) => {
  let attempts = toUnlockAttempts(undefined, now)
  for (let i = 0; i < times; i++) attempts = afterUnlockFailure(attempts, now)
  return attempts
}

describe('unlock throttle', () => {
  it('reads missing or malformed attempts as none', () => {
    expect(toUnlockAttempts(null, 0)).toEqual({ failures: 0, pausedUntil: 0 })
    expect(toUnlockAttempts({ failures: 'x', pausedUntil: {} }, 0)).toEqual({
      failures: 0,
      pausedUntil: 0,
    })
  })

  it('cuts a stored pause down to 15 minutes from now', () => {
    const stored = { failures: 9, pausedUntil: 1000 + 24 * 3_600_000 }
    expect(toUnlockAttempts(stored, 1000)).toEqual({
      failures: 9,
      pausedUntil: 901_000,
    })
    expect(toUnlockAttempts({ failures: 9, pausedUntil: 5000 }, 1000)).toEqual({
      failures: 9,
      pausedUntil: 5000,
    })
  })

  it('does not pause before the fifth wrong PIN', () => {
    expect(fail(FREE_UNLOCK_ATTEMPTS - 1, 1000).pausedUntil).toBe(0)
  })

  it('pauses 30 seconds at the fifth and doubles after', () => {
    expect(fail(FREE_UNLOCK_ATTEMPTS, 1000).pausedUntil).toBe(31_000)
    expect(fail(FREE_UNLOCK_ATTEMPTS + 2, 1000).pausedUntil).toBe(121_000)
  })

  it('caps the pause at 15 minutes', () => {
    expect(fail(FREE_UNLOCK_ATTEMPTS + 20, 0).pausedUntil).toBe(900_000)
  })

  it('words the pause in seconds or minutes', () => {
    expect(unlockPausedMessage(900)).toContain('in 1 second.')
    expect(unlockPausedMessage(30_000)).toContain('in 30 seconds.')
    expect(unlockPausedMessage(60_000)).toContain('in 1 minute.')
    expect(unlockPausedMessage(61_000)).toContain('in 2 minutes.')
  })
})
