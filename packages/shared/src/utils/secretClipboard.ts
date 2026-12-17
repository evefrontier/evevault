import { copyToClipboard } from './address'

/** How long a copied secret is left on the clipboard. */
export const SECRET_CLIPBOARD_MS = 60_000

// When the copied secret is due to be cleared. Kept in localStorage so a page
// opened later can clear it after the page that copied it has closed.
const CLEAR_AT_KEY = 'evevault:secret-clipboard-clear-at'

let clearTimer: ReturnType<typeof setTimeout> | undefined

function scheduleClear(delayMs: number): void {
  clearTimeout(clearTimer)
  clearTimer = setTimeout(() => void clearClipboard(), delayMs)
}

// A page can only write to the clipboard while focused, and some browsers
// also need a user action, so a refused write is retried on the next of either.
async function clearClipboard(): Promise<void> {
  // Another page may have cleared already, or a later copy moved the deadline.
  const stored = localStorage.getItem(CLEAR_AT_KEY)
  if (!stored) return
  const remainingMs = Number(stored) - Date.now()
  if (remainingMs > 0) {
    scheduleClear(remainingMs)
    return
  }
  try {
    await navigator.clipboard.writeText('')
    if (localStorage.getItem(CLEAR_AT_KEY) === stored) {
      localStorage.removeItem(CLEAR_AT_KEY)
    }
  } catch {
    const retry = () => {
      window.removeEventListener('focus', retry)
      window.removeEventListener('pointerdown', retry)
      void clearClipboard()
    }
    window.addEventListener('focus', retry)
    window.addEventListener('pointerdown', retry)
  }
}

/**
 * Copies a secret and clears the clipboard after SECRET_CLIPBOARD_MS. The
 * clear overwrites whatever is on the clipboard then.
 */
export async function copySecretToClipboard(text: string): Promise<boolean> {
  const copied = await copyToClipboard(text)
  if (copied) {
    localStorage.setItem(CLEAR_AT_KEY, String(Date.now() + SECRET_CLIPBOARD_MS))
    scheduleClear(SECRET_CLIPBOARD_MS)
  }
  return copied
}

/**
 * Finishes a clear left pending by a page that closed first. Call once when a
 * vault page starts.
 */
export function clearPendingSecretFromClipboard(): void {
  const clearAt = Number(localStorage.getItem(CLEAR_AT_KEY))
  if (!clearAt) return
  scheduleClear(Math.max(0, clearAt - Date.now()))
}
