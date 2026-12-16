import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearPendingSecretFromClipboard,
  copySecretToClipboard,
  SECRET_CLIPBOARD_MS,
} from '../secretClipboard'

const CLEAR_AT_KEY = 'evevault:secret-clipboard-clear-at'
const writeText = vi.fn()

describe('secret clipboard', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    writeText.mockReset().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    localStorage.clear()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('copies the secret and clears the clipboard after the delay', async () => {
    await expect(copySecretToClipboard('secret words')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledExactlyOnceWith('secret words')

    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_MS - 1)
    expect(writeText).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(writeText).toHaveBeenLastCalledWith('')
    expect(localStorage.getItem(CLEAR_AT_KEY)).toBeNull()
  })

  it('schedules nothing when the copy fails', async () => {
    writeText.mockRejectedValue(new Error('denied'))

    await expect(copySecretToClipboard('secret words')).resolves.toBe(false)

    expect(localStorage.getItem(CLEAR_AT_KEY)).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('restarts the delay when another secret is copied', async () => {
    await copySecretToClipboard('first')
    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_MS - 1)
    await copySecretToClipboard('second')

    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_MS - 1)
    expect(writeText).not.toHaveBeenCalledWith('')

    await vi.advanceTimersByTimeAsync(1)
    expect(writeText).toHaveBeenLastCalledWith('')
  })

  it('retries on the next focus when the clear is refused', async () => {
    await copySecretToClipboard('secret words')
    writeText.mockRejectedValueOnce(new Error('Document is not focused'))

    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_MS)
    expect(localStorage.getItem(CLEAR_AT_KEY)).not.toBeNull()

    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)

    expect(writeText).toHaveBeenLastCalledWith('')
    expect(localStorage.getItem(CLEAR_AT_KEY)).toBeNull()
  })

  it('waits for the new deadline when another page copied a secret since', async () => {
    await copySecretToClipboard('first')
    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_MS - 1_000)
    // Another page copies a secret and moves the shared deadline.
    localStorage.setItem(CLEAR_AT_KEY, String(Date.now() + SECRET_CLIPBOARD_MS))

    await vi.advanceTimersByTimeAsync(1_000)
    expect(writeText).not.toHaveBeenCalledWith('')

    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_MS - 1_000)
    expect(writeText).toHaveBeenLastCalledWith('')
  })

  it('keeps a deadline that another page set while the clear was running', async () => {
    await copySecretToClipboard('first')
    const later = String(Date.now() + 2 * SECRET_CLIPBOARD_MS)
    writeText.mockImplementationOnce(async () => {
      localStorage.setItem(CLEAR_AT_KEY, later)
    })

    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_MS)

    expect(localStorage.getItem(CLEAR_AT_KEY)).toBe(later)
  })

  it('does not clear again on focus after another page finished the clear', async () => {
    await copySecretToClipboard('secret words')
    writeText.mockRejectedValueOnce(new Error('Document is not focused'))
    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_MS)
    // Another page completes the clear.
    localStorage.removeItem(CLEAR_AT_KEY)
    writeText.mockClear()

    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)

    expect(writeText).not.toHaveBeenCalled()
  })

  it('clears at once on start when an earlier page left a clear overdue', async () => {
    localStorage.setItem(CLEAR_AT_KEY, String(Date.now() - 1))

    clearPendingSecretFromClipboard()
    await vi.advanceTimersByTimeAsync(0)

    expect(writeText).toHaveBeenCalledExactlyOnceWith('')
    expect(localStorage.getItem(CLEAR_AT_KEY)).toBeNull()
  })

  it('waits out the rest of the delay on start', async () => {
    localStorage.setItem(CLEAR_AT_KEY, String(Date.now() + 5_000))

    clearPendingSecretFromClipboard()
    await vi.advanceTimersByTimeAsync(4_999)
    expect(writeText).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(writeText).toHaveBeenCalledExactlyOnceWith('')
  })

  it('does nothing on start when no secret was copied', async () => {
    clearPendingSecretFromClipboard()
    await vi.advanceTimersByTimeAsync(SECRET_CLIPBOARD_MS)

    expect(writeText).not.toHaveBeenCalled()
  })
})
