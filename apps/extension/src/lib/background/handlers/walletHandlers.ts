import { WalletStandardMessageTypes } from '@evevault/shared'
import { createLogger, isRecord, toErrorMessage } from '@evevault/shared/utils'
import type { SuiChain } from '@mysten/wallet-standard'
import { type Browser, browser } from 'wxt/browser'
import {
  type SigningErrorType,
  sendToTab,
} from '@/lib/background/messaging/tabMessaging'
import { openPopupWindow } from '@/lib/background/services/popupWindow'
import {
  recordSignOutcome,
  recordTxConfirmed,
  signActionFor,
  signOutcomeFor,
} from '@/lib/background/telemetry/signTelemetry'
import type { WalletActionMessage } from '@/lib/background/types'
import { requireSigningPermission } from './signingPermissions'

const log = createLogger()

// Binds the popup's result to this specific request: the windowId must match and
// the popup must echo back the requestId minted when the popup was opened. This
// prevents a stale/forged result for a reused windowId from settling the request.
function isApprovalResultForRequest(
  result: unknown,
  windowId: number,
  requestId: string,
): result is Record<string, unknown> {
  return (
    isRecord(result) &&
    result.windowId === windowId &&
    result.requestId === requestId
  )
}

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

function getRequestedChain(message: WalletActionMessage): SuiChain | undefined {
  return typeof message.chain === 'string'
    ? (message.chain as SuiChain)
    : undefined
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

  try {
    log.info('Wallet action request received', { action: message.action })

    const senderTabId = sender.tab?.id
    const permission = await requireSigningPermission(
      sender,
      getRequestedChain(message),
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

    const windowId = await openPopupWindow(action)

    if (!windowId) {
      throw new Error('Failed to open approval popup')
    }

    const requestId = crypto.randomUUID()
    const requestedAt = Date.now()

    await browser.storage.local.set({
      pendingAction: {
        ...message,
        windowId,
        requestId,
        senderTabId,
        timestamp: requestedAt,
        dapp: permission.context,
      },
    })

    const isSignAndExecute =
      action === WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION

    let timeoutId: ReturnType<typeof setTimeout>
    let registeredListener: (changes: {
      [key: string]: Browser.storage.StorageChange
    }) => void

    const detachApprovalListener = () => {
      clearTimeout(timeoutId)
      browser.storage.onChanged.removeListener(registeredListener)
    }

    const coreListener = (changes: {
      [key: string]: Browser.storage.StorageChange
    }) => {
      const result = changes.transactionResult?.newValue
      if (!isApprovalResultForRequest(result, windowId, requestId)) return

      const outcome = signOutcomeFor(result.status)
      if (outcome) recordSignOutcome(signAction, outcome)
      if (result.status === 'signed_and_executed') {
        recordTxConfirmed('dapp', requestedAt)
      }

      const isSuccess =
        result?.status === 'signed' || result?.status === 'signed_and_executed'

      if (isSuccess && typeof senderTabId === 'number') {
        sendApprovalSuccess(result, isSignAndExecute, senderTabId, message.id)
        browser.storage.local.remove(['pendingAction', 'transactionResult'])
        detachApprovalListener()
      } else if (outcome === 'error' || outcome === 'rejected') {
        sendApprovalError(
          result,
          isSignAndExecute,
          senderTabId,
          action,
          message.id,
        )
        browser.storage.local.remove(['pendingAction', 'transactionResult'])
        detachApprovalListener()
      }
    }

    registeredListener = (changes: {
      [key: string]: Browser.storage.StorageChange
    }) => {
      clearTimeout(timeoutId)
      coreListener(changes)
    }

    timeoutId = setTimeout(
      () => {
        detachApprovalListener()
        browser.storage.local.remove(['pendingAction', 'transactionResult'])
        recordSignOutcome(signAction, 'abandoned')
        log.warn('Transaction approval timed out', { action, senderTabId })
      },
      10 * 60 * 1000,
    )

    browser.storage.onChanged.addListener(registeredListener)

    return true
  } catch (error) {
    log.error('Transaction signing failed', error)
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
