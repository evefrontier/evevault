import { WalletStandardMessageTypes } from '@evevault/shared'
import { getStoredChain } from '@evevault/shared/auth'
import { DappError, DappErrorCode } from '@evevault/shared/types'
import { createLogger, toErrorMessage } from '@evevault/shared/utils'
import type { SuiChain } from '@mysten/wallet-standard'
import type { Browser } from 'wxt/browser'
import {
  type SigningErrorType,
  senderDocument,
  sendToTab,
  type TabDocument,
} from '@/lib/background/messaging/tabMessaging'
import { openPopupWindow } from '@/lib/background/services/popupWindow'
import {
  recordSignOutcome,
  signActionFor,
  signOutcomeFor,
} from '@/lib/background/telemetry/signTelemetry'
import type { WalletActionMessage } from '@/lib/background/types'
import {
  APPROVAL_ALREADY_OPEN_ERROR,
  beginApproval,
  releaseApproval,
  setPendingAction,
} from './approvalStorage'
import {
  APPROVAL_WINDOW_CLOSED_ERROR,
  APPROVAL_WINDOW_CLOSED_WHILE_SUBMITTING_ERROR,
  popupErrorCode,
  waitForApproval,
} from './approvalWait'
import { requireSigningPermission } from './signingPermissions'

const log = createLogger()

// Maps a wallet action string to its corresponding error message type so
// the dApp's listener can route the rejection correctly.
function getSignErrorType(action: string): SigningErrorType {
  if (action === WalletStandardMessageTypes.SIGN_TRANSACTION)
    return 'sign_transaction_error'
  if (action === WalletStandardMessageTypes.SIGN_PERSONAL_MESSAGE)
    return 'sign_personal_message_error'
  log.warn('Unknown action', { action })
  return 'sign_error'
}

// The chain the request names, or the vault's current chain when it names none.
async function getRequestedChain(
  message: WalletActionMessage,
): Promise<SuiChain> {
  return typeof message.chain === 'string'
    ? (message.chain as SuiChain)
    : getStoredChain()
}

function getImmediateSigningErrorType(action: string): SigningErrorType {
  return action === WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION
    ? 'sign_and_execute_transaction_error'
    : getSignErrorType(action)
}

function sendImmediateSigningError(
  target: TabDocument | undefined,
  action: string,
  messageId: string | undefined,
  code: DappErrorCode,
  error: string,
): void {
  const errorType = getImmediateSigningErrorType(action)

  if (!target || !messageId) return

  sendToTab(target, {
    type: errorType,
    code,
    error,
    id: messageId,
  })
}

// Popup result fields read from untyped storage.
type PopupSignResult = {
  bytes?: string
  signature?: string
  digest?: string
  effects?: string
}

// Sends the signed result to the document that requested it. Sign-and-execute
// has a richer payload and validates required fields before sending.
function sendApprovalSuccess(
  result: PopupSignResult,
  isSignAndExecute: boolean,
  target: TabDocument,
  messageId: string | undefined,
): void {
  if (!messageId) return
  const { bytes, signature, digest, effects } = result
  if (isSignAndExecute) {
    const hasRequired =
      bytes != null && signature != null && digest != null && effects != null
    if (!hasRequired) {
      // The popup stores this result only after the transaction has run.
      sendToTab(target, {
        type: 'sign_and_execute_transaction_error',
        code: DappErrorCode.OUTCOME_UNKNOWN,
        error:
          'The transaction was submitted, but its result is incomplete. Check it before retrying.',
        id: messageId,
      })
    } else {
      sendToTab(target, {
        type: 'sign_and_execute_transaction_success',
        result: { bytes, signature, digest, effects },
        id: messageId,
      })
    }
  } else {
    sendToTab(target, {
      type: 'sign_success',
      bytes,
      signature,
      id: messageId,
    })
  }
}

// Sends the appropriate error type to the document that requested it.
// Sign-and-execute uses a dedicated error type; other actions derive their type
// from the action string.
function sendApprovalError(
  result: Record<string, unknown>,
  code: DappErrorCode,
  isSignAndExecute: boolean,
  target: TabDocument,
  action: string,
  messageId: string | undefined,
): void {
  if (!messageId) return
  sendToTab(target, {
    type: isSignAndExecute
      ? 'sign_and_execute_transaction_error'
      : getSignErrorType(action),
    code,
    error: toErrorMessage(result.error, 'Unknown error occurred'),
    id: messageId,
  })
}

async function handleApprovePopup(
  message: WalletActionMessage,
  sender: Browser.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
): Promise<boolean> {
  const { action } = message
  const signAction = signActionFor(action)
  let claimed = false

  try {
    log.info('Wallet action request received', { action: message.action })

    const senderTabId = sender.tab?.id
    // Every reply goes only to the document that asked, so a page the tab
    // navigates to while the popup is open never receives it.
    const replyTarget = senderDocument(sender)
    const permission = await requireSigningPermission(
      sender,
      await getRequestedChain(message),
    )
    if (!permission.allowed) {
      recordSignOutcome(signAction, 'no_permission')
      sendImmediateSigningError(
        replyTarget,
        action,
        message.id,
        permission.code,
        permission.error,
      )
      sendResponse({
        type: getImmediateSigningErrorType(action),
        error: permission.error,
        id: message.id,
      })
      return false
    }

    if (!replyTarget) {
      throw new DappError(
        DappErrorCode.INVALID_REQUEST,
        'Signing requests must come from an identifiable page.',
      )
    }

    // One approval at a time, so a second request can't replace the one the
    // user is looking at.
    if (!(await beginApproval())) {
      throw new DappError(DappErrorCode.BUSY, APPROVAL_ALREADY_OPEN_ERROR)
    }
    claimed = true

    const windowId = await openPopupWindow(action)

    if (!windowId) {
      throw new DappError(
        DappErrorCode.INTERNAL_ERROR,
        'Failed to open approval popup',
      )
    }

    const requestId = crypto.randomUUID()

    await setPendingAction({
      ...message,
      windowId,
      requestId,
      senderTabId,
      timestamp: Date.now(),
      dapp: permission.context,
    })

    const isSignAndExecute =
      action === WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION

    waitForApproval({
      windowId,
      requestId,
      onResult: (result) => {
        // Anything else leaves the request, and its timeout, pending.
        const outcome = signOutcomeFor(result.status)
        if (!outcome) return false

        recordSignOutcome(signAction, outcome)
        if (outcome === 'approved') {
          sendApprovalSuccess(
            result as PopupSignResult,
            isSignAndExecute,
            replyTarget,
            message.id,
          )
        } else {
          sendApprovalError(
            result,
            popupErrorCode(result),
            isSignAndExecute,
            replyTarget,
            action,
            message.id,
          )
        }
        return true
      },
      onAbandoned: (reason) => {
        if (reason === 'timeout') {
          recordSignOutcome(signAction, 'abandoned')
          log.warn('Transaction approval timed out', { action, senderTabId })
          return
        }
        // The user approved before closing; the transaction may still land.
        const submitting = reason === 'closed_while_submitting'
        recordSignOutcome(signAction, submitting ? 'approved' : 'abandoned')
        // The dApp gets an answer now instead of waiting for its own timeout.
        sendApprovalError(
          {
            error: submitting
              ? APPROVAL_WINDOW_CLOSED_WHILE_SUBMITTING_ERROR
              : APPROVAL_WINDOW_CLOSED_ERROR,
          },
          submitting
            ? DappErrorCode.OUTCOME_UNKNOWN
            : DappErrorCode.USER_REJECTED,
          isSignAndExecute,
          replyTarget,
          action,
          message.id,
        )
        log.info('Approval window closed before the result was stored', {
          action,
          reason,
        })
      },
    })

    return true
  } catch (error) {
    log.error('Transaction signing failed', error)
    if (claimed) releaseApproval()
    recordSignOutcome(signAction, 'error')
    const errorMessage = toErrorMessage(error, 'Unknown error occurred')
    sendImmediateSigningError(
      senderDocument(sender),
      action,
      message.id,
      error instanceof DappError ? error.code : DappErrorCode.INTERNAL_ERROR,
      errorMessage,
    )
    sendResponse({
      type: getImmediateSigningErrorType(action),
      error: errorMessage,
      id: message.id,
    })
    return false
  }
}

export { handleApprovePopup }
