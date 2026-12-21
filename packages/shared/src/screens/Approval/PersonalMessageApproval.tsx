import { SUI_TESTNET_CHAIN } from '@mysten/wallet-standard'
import { Text } from '#/components'
import { useSignPopupAuth } from '#/hooks/useSignPopupAuth'
import {
  type DappErrorCode,
  type DappRequestContext,
  dappErrorCodeOf,
} from '#/types'
import { createLogger, toErrorMessage } from '#/utils'
import { assertCanSign, useWalletSigningContext } from '#/wallet'
import { SignRequestView } from './SignRequestView'
import { type ReportResult, useApprovalState } from './useApprovalState'

const log = createLogger()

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

export type PersonalMessageApprovalRequest = {
  message: Uint8Array
  dapp?: DappRequestContext
}

export type PersonalMessageApprovalResult =
  | { status: 'signed'; bytes: string; signature: string }
  | { status: 'error'; error: string; code: DappErrorCode }

type PersonalMessageApprovalProps = {
  /** Null while the request loads. */
  request: PersonalMessageApprovalRequest | null
  loadError?: string | null
  onResult: ReportResult<PersonalMessageApprovalResult>
  onClose: () => void
}

export function PersonalMessageApproval({
  request,
  loadError = null,
  onResult,
  onClose,
}: PersonalMessageApprovalProps) {
  const { chain, isLocalnet, sign, senderAddress } = useWalletSigningContext()
  const auth = useSignPopupAuth()
  const {
    loading,
    setLoading,
    error,
    setError,
    handleReject,
    recoverIfLocked,
  } = useApprovalState({
    onResult,
    onClose,
    lock: auth.lock,
    canReject: !!request,
    rejectError: 'Message signing rejected by user',
    rejectFailureError: 'Failed to reject message signing',
    rejectLogMessage: 'Failed to reject message signing',
  })

  const handleSign = async () => {
    if (!request) {
      log.error('No pending message found')
      return
    }
    try {
      setLoading(true)
      setError(null)

      assertCanSign(auth, isLocalnet)

      log.debug('Signing personal message', { length: request.message.length })

      const { bytes, signature } = await sign(
        'PersonalMessage',
        request.message,
      )

      // A refused write (e.g. missing requestId) would strand the dApp request,
      // so keep the screen open and surface the error instead of closing.
      if (!(await onResult({ status: 'signed', bytes, signature }))) {
        setError('Failed to record the signing result. Please try again.')
        return
      }

      log.debug('Signed personal message')

      onClose()
    } catch (err) {
      const errorMessage = toErrorMessage(err, 'Unknown error occurred')
      if (await recoverIfLocked(errorMessage)) return
      log.error('Personal message signing failed', err)
      setError(errorMessage)
      await onResult({
        status: 'error',
        error: errorMessage,
        code: dappErrorCodeOf(err),
      })
    } finally {
      setLoading(false)
    }
  }

  const message = request ? describeMessage(request.message) : null

  return (
    <SignRequestView
      auth={auth}
      title="Sign Personal Message"
      hasPending={!!request}
      loading={loading}
      error={error ?? loadError}
      loadingMessage="Loading message..."
      chain={chain || SUI_TESTNET_CHAIN}
      dapp={request?.dapp}
      accountAddress={senderAddress ?? undefined}
      requestKind="Personal message"
      requireAcknowledgement={message?.readable === false}
      acknowledgementLabel={BINARY_MESSAGE_ACKNOWLEDGEMENT}
      onApprove={handleSign}
      onReject={handleReject}
    >
      {message && (
        <div className="w-[320px] max-w-[88vw] border border-(--matter-05) p-3">
          <Text size="small" color="grey-neutral">
            {message.readable ? 'Message' : 'Message (not text, shown as hex)'}
          </Text>
          <Text className="mt-2 max-h-28 overflow-y-auto wrap-break-word text-left">
            {message.display}
          </Text>
        </div>
      )}
    </SignRequestView>
  )
}
