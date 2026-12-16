import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'wxt/browser'
import type { VaultMessage } from '@/lib/background/types'

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  unlockPausedForMs: vi.fn(),
  recordUnlockFailure: vi.fn(),
  clearUnlockFailures: vi.fn(),
  checkPendingAuthAfterUnlock: vi.fn(),
}))

vi.mock('@/lib/background/keeper/keeperHost', () => ({
  keeperHost: { send: mocks.send },
}))

vi.mock('@/lib/background/services/unlockThrottle', () => ({
  unlockPausedForMs: mocks.unlockPausedForMs,
  recordUnlockFailure: mocks.recordUnlockFailure,
  clearUnlockFailures: mocks.clearUnlockFailures,
}))

vi.mock('@/lib/background/handlers/authHandlers', () => ({
  checkPendingAuthAfterUnlock: mocks.checkPendingAuthAfterUnlock,
}))

vi.mock('../localnetDeviceStorage', () => ({
  readEncryptedLocalnetKey: vi.fn().mockResolvedValue(undefined),
}))

import { handleUnlockVault } from '../vaultHandlers'

const sender = {} as Browser.runtime.MessageSender
const message = {
  type: 'UNLOCK_VAULT',
  hashedSecretKey: { data: 'x' },
  pin: '123456',
} as unknown as VaultMessage

describe('handleUnlockVault throttling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.unlockPausedForMs.mockResolvedValue(0)
    mocks.send.mockResolvedValue({ ok: true })
  })

  it('refuses without asking the keeper while unlocking is paused', async () => {
    mocks.unlockPausedForMs.mockResolvedValue(29_500)
    const sendResponse = vi.fn()

    await handleUnlockVault(message, sender, sendResponse)

    expect(mocks.send).not.toHaveBeenCalled()
    expect(sendResponse).toHaveBeenCalledWith({
      ok: false,
      error: 'Too many incorrect PIN attempts. Try again in 30 seconds.',
    })
  })

  it('runs unlocks one at a time, so a pause set by one stops the next', async () => {
    let paused = 0
    mocks.unlockPausedForMs.mockImplementation(async () => paused)
    mocks.recordUnlockFailure.mockImplementation(async () => {
      paused = 30_000
    })
    mocks.send.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return { ok: false, error: 'Decryption failed' }
    })

    await Promise.all(
      Array.from({ length: 5 }, () =>
        handleUnlockVault(message, sender, vi.fn()),
      ),
    )

    expect(mocks.send).toHaveBeenCalledOnce()
  })

  it('gives a long pause in minutes', async () => {
    mocks.unlockPausedForMs.mockResolvedValue(15 * 60_000)
    const sendResponse = vi.fn()

    await handleUnlockVault(message, sender, sendResponse)

    expect(sendResponse).toHaveBeenCalledWith({
      ok: false,
      error: 'Too many incorrect PIN attempts. Try again in 15 minutes.',
    })
  })

  it('counts a wrong PIN', async () => {
    mocks.send.mockResolvedValue({
      ok: false,
      error: '[Keeper] Decryption failed: bad pin',
    })

    await handleUnlockVault(message, sender, vi.fn())

    expect(mocks.recordUnlockFailure).toHaveBeenCalledTimes(1)
    expect(mocks.clearUnlockFailures).not.toHaveBeenCalled()
  })

  it('does not count a failure that is not a wrong PIN', async () => {
    mocks.send.mockResolvedValue({
      ok: false,
      error: '[Keeper] Failed to create keypair: boom',
    })

    await handleUnlockVault(message, sender, vi.fn())

    expect(mocks.recordUnlockFailure).not.toHaveBeenCalled()
  })

  it('forgets earlier wrong PINs on a successful unlock', async () => {
    const sendResponse = vi.fn()

    await handleUnlockVault(message, sender, sendResponse)

    expect(mocks.clearUnlockFailures).toHaveBeenCalledTimes(1)
    expect(sendResponse).toHaveBeenCalledWith({ ok: true })
  })
})
