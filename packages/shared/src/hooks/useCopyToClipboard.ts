import { useToast } from '#/components/Toast'
import { copyToClipboard } from '#/utils/address'
import {
  copySecretToClipboard,
  SECRET_CLIPBOARD_MS,
} from '#/utils/secretClipboard'

const SECRET_COPIED_MESSAGE = `Copied. The clipboard is cleared after ${SECRET_CLIPBOARD_MS / 1000} seconds, or when the vault is next opened.`

export function useCopyToClipboard(
  successMessage: string = 'Copied!',
  errorMessage: string = 'Failed to copy',
  messageDuration: number = 2000,
) {
  const { showToast } = useToast()

  const copy = async (text: string): Promise<boolean> => {
    const success = await copyToClipboard(text)

    if (success) {
      showToast(successMessage, messageDuration)
    } else {
      showToast(errorMessage, messageDuration)
    }

    return success
  }

  /** Copies a secret; the clipboard is cleared again shortly after. */
  const copySecret = async (text: string): Promise<boolean> => {
    const success = await copySecretToClipboard(text)
    showToast(success ? SECRET_COPIED_MESSAGE : errorMessage, messageDuration)
    return success
  }

  return { copy, copySecret }
}
