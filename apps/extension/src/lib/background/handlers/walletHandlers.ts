import { WalletStandardMessageTypes } from '@evevault/shared'
import { getStoredChain } from '@evevault/shared/auth'
import { createLogger, toErrorMessage } from '@evevault/shared/utils'
import type { SuiChain } from '@mysten/wallet-standard'
import type { Browser } from 'wxt/browser'
import {
  type SigningErrorType,
  sendToTab,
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
  senderTabId: number | undefined,
  action: string,
  messageId: string | undefined,
  error: string,
): void {
  const errorType = getImmediateSigningErrorType(action)

  if (typeof senderTabId !== 'number' || !messageId) return

  sendToTab(senderTabId, {
    type: errorType,
    error,
    id: messageId,
  })
}

// Sends the signed result back to the originating tab. Sign-and-execute has a
// richer payload and validates required fields before sending.
function sendApprovalSuccess(
  result: Record<string, unknown>,
  isSignAndExecute: boolean,
  senderTabId: number,
  messageId: string,
): void {
  if (isSignAndExecute) {
    const hasRequired =
      result.bytes != null &&
      result.signature != null &&
      result.digest != null &&
      result.effects != null
    if (!hasRequired) {
      sendToTab(senderTabId, {
        type: 'sign_and_execute_transaction_error',
        error: 'Missing required fields in sign_and_execute transaction result',
        id: messageId,
      })
    } else {
      sendToTab(senderTabId, {
        type: 'sign_and_execute_transaction_success',
        result: {
          bytes: result.bytes,
          signature: result.signature,
          digest: result.digest,
          effects: result.effects,
        },
        id: messageId,
      })
    }
  } else {
    sendToTab(senderTabId, {
      type: 'sign_success',
      bytes: result.bytes,
      signature: result.signature,
      id: messageId,
    })
  }
}

// Sends the appropriate error type to the originating tab. Sign-and-execute uses
// a dedicated error type; other actions derive their type from the action string.
function sendApprovalError(
  result: Record<string, unknown>,
  isSignAndExecute: boolean,
  senderTabId: number | undefined,
  action: string,
  messageId: string,
): void {
  const error = toErrorMessage(result.error, 'Unknown error occurred')
  if (isSignAndExecute && typeof senderTabId === 'number') {
    sendToTab(senderTabId, {
      type: 'sign_and_execute_transaction_error',
      error,
      id: messageId,
    })
  } else if (typeof senderTabId === 'number') {
    const errorType = getSignErrorType(action)
    sendToTab(senderTabId, {
      type: errorType,
      error,
      id: messageId,
    })
  }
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
    const permission = await requireSigningPermission(
      sender,
      await getRequestedChain(message),
    )
    if (!permission.allowed) {
      recordSignOutcome(signAction, 'no_permission')
      sendImmediateSigningError(
        senderTabId,
        action,
        message.id,
        permission.error,
      )
      sendResponse({
        type: getImmediateSigningErrorType(action),
        error: permission.error,
        id: message.id,
      })
      return false
    }

    // One approval at a time, so a second request can't replace the one the
    // user is looking at.
    if (!(await beginApproval())) {
      throw new Error(APPROVAL_ALREADY_OPEN_ERROR)
    }
    claimed = true

    const windowId = await openPopupWindow(action)

    if (!windowId) {
      throw new Error('Failed to open approval popup')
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
          if (typeof senderTabId === 'number') {
            sendApprovalSuccess(
              result,
              isSignAndExecute,
              senderTabId,
              message.id,
            )
          }
        } else {
          sendApprovalError(
            result,
            isSignAndExecute,
            senderTabId,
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
          isSignAndExecute,
          senderTabId,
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
    sendImmediateSigningError(sender.tab?.id, action, message.id, errorMessage)
    sendResponse({
      type: getImmediateSigningErrorType(action),
      error: errorMessage,
      id: message.id,
    })
    return false
  }
}

export { handleApprovePopup }
