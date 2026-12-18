import { PersonalMessageApproval } from '@evevault/shared/screens'
import type { PendingPersonalMessage } from '@evevault/shared/types'
import { useMemo } from 'react'
import { usePendingAction } from '@/features/wallet/hooks'

/**
 * Converts the message field from a PendingPersonalMessage into a Uint8Array.
 * The message may arrive as a Uint8Array, a plain object with numeric keys
 * (after chrome.storage serialization), or a number array.
 */
function toMessageBytes(
  message: Uint8Array | Record<string, number> | number[],
): Uint8Array {
  if (message instanceof Uint8Array) {
    return message
  }
  if (Array.isArray(message)) {
    return new Uint8Array(message)
  }
  return new Uint8Array(Object.values(message))
}

function parsePendingMessage(pendingAction: unknown): PendingPersonalMessage {
  return pendingAction as PendingPersonalMessage
}

function SignPersonalMessage() {
  const { pending, loadError, storeResult } = usePendingAction({
    parsePending: parsePendingMessage,
    missingError: 'No pending message found',
    getWindowId: (pendingMessage) => pendingMessage.windowId,
  })

  const request = useMemo(
    () =>
      pending
        ? { message: toMessageBytes(pending.message), dapp: pending.dapp }
        : null,
    [pending],
  )

  return (
    <PersonalMessageApproval
      request={request}
      loadError={loadError}
      onResult={(result) => storeResult(result)}
      onClose={() => window.close()}
    />
  )
}

export default SignPersonalMessage
