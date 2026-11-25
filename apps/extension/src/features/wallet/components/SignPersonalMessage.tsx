import type { PendingPersonalMessage } from '@evevault/shared/types'
import { createLogger, toErrorMessage } from '@evevault/shared/utils'
import { useWalletSigningContext } from '@evevault/shared/wallet'
import { SUI_TESTNET_CHAIN } from '@mysten/wallet-standard'
import { usePendingSignAction } from '@/features/wallet/hooks'
import { assertCanSign } from '@/features/wallet/transactionSigning'
import { SignRequestView } from './SignRequestView'

const log = createLogger()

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

const BINARY_MESSAGE_ACKNOWLEDGEMENT =
  'This message is not readable text. I want to sign it anyway.'

// Control and format characters, which are invisible or change how text is
// laid out (C0 and C1 controls, bidi overrides, zero-width characters).
const HIDDEN_CHARACTER = /[\p{Cc}\p{Cf}]/u

// True when the text has a hidden character other than tab, line feed or
// carriage return.
function hasHiddenCharacters(text: string): boolean {
  return HIDDEN_CHARACTER.test(text.replace(/[\t\n\r]/g, ''))
}

/**
 * The message as shown to the user: its text when the bytes are printable
 * UTF-8, otherwise the bytes as hex.
 */
export function describeMessage(bytes: Uint8Array): {
  readable: boolean
  display: string
} {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (!hasHiddenCharacters(text)) return { readable: true, display: text }
  } catch {
    // Not UTF-8: shown as hex below.
  }
  return {
    readable: false,
    display: Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join(' '),
  }
}

function parsePendingMessage(pendingAction: unknown): PendingPersonalMessage {
  return pendingAction as PendingPersonalMessage
}

function SignPersonalMessage() {
  const { chain, isLocalnet, sign } = useWalletSigningContext()
  const {
    pending: pendingMessage,
    loading,
    setLoading,
    error,
    setError,
    auth,
    handleReject,
    recoverIfLocked,
    storeResult,
    storeErrorResult,
  } = usePendingSignAction({
    parsePending: parsePendingMessage,
    missingError: 'No pending message found',
    rejectError: 'Message signing rejected by user',
    rejectFailureError: 'Failed to reject message signing',
    rejectLogMessage: 'Failed to reject message signing',
    getWindowId: (pending) => pending.windowId,
  })

  const handleSignPersonalMessage = async () => {
    if (!pendingMessage) {
      log.error('No pending message found')
      return
    }
    try {
      setLoading(true)
      setError(null)

      const { message } = pendingMessage

      assertCanSign(auth, isLocalnet)

      const messageBytes = toMessageBytes(message)

      log.debug('Signing personal message', { length: messageBytes.length })

      const { bytes, signature } = await sign('PersonalMessage', messageBytes)

      const stored = await storeResult({ status: 'signed', bytes, signature })
      // A refused write (e.g. missing requestId) would strand the dApp request,
      // so keep the popup open and surface the error instead of closing.
      if (!stored) {
        setError('Failed to record the signing result. Please try again.')
        return
      }

      log.debug('Signed personal message')

      window.close()
    } catch (err) {
      const errorMessage = toErrorMessage(err, 'Unknown error occurred')
      if (await recoverIfLocked(errorMessage)) return
      log.error('Personal message signing failed', err)
      setError(errorMessage)
      await storeErrorResult(errorMessage)
    } finally {
      setLoading(false)
    }
  }

  const message = pendingMessage
    ? describeMessage(toMessageBytes(pendingMessage.message))
    : null

  return (
    <SignRequestView
      auth={auth}
      title="Sign Personal Message"
      hasPending={!!pendingMessage}
      loading={loading}
      error={error}
      loadingMessage="Loading message..."
      chain={chain || SUI_TESTNET_CHAIN}
      dapp={pendingMessage?.dapp}
      accountAddress={pendingMessage?.account?.address}
      requestKind="Personal message"
      requireAcknowledgement={message?.readable === false}
      acknowledgementLabel={BINARY_MESSAGE_ACKNOWLEDGEMENT}
      onApprove={handleSignPersonalMessage}
      onReject={handleReject}
    >
      {message && (
        <div className="approval-tabs c-panel">
          <div className="approval-tabs__list">
            <span className="approval-tabs__tab approval-tabs__tab--static">
              {message.readable
                ? 'Message'
                : 'Message (not text, shown as hex)'}
            </span>
          </div>
          <div className="approval-tabs__panel">
            <pre className="sign-view__message">{message.display}</pre>
          </div>
        </div>
      )}
    </SignRequestView>
  )
}

export default SignPersonalMessage
