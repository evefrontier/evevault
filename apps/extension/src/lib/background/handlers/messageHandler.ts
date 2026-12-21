import { VaultMessageTypes, WalletStandardMessageTypes } from '@evevault/shared'
import {
  recordObservation,
  TELEMETRY_RECORD_MESSAGE,
} from '@evevault/shared/telemetry'
import { DappErrorCode } from '@evevault/shared/types'
import { createLogger, redactSensitive } from '@evevault/shared/utils'
import { type Browser, browser } from 'wxt/browser'
import { ConnectedSitesMessageTypes } from '@/features/wallet/connectedSites'
import { sendAuthErrorToTab } from '@/lib/background/messaging/tabAuthError'
import {
  senderDocument,
  sendToTab,
} from '@/lib/background/messaging/tabMessaging'
import { isDappSender, isExtensionSender } from '@/lib/background/senderGuard'
import { revokeDappPermission } from '@/lib/background/services/dappPermissions'
import type {
  BackgroundMessage,
  EveFrontierSponsoredTransactionMessage,
  VaultMessage,
  WalletActionMessage,
  WebUnlockMessage,
} from '@/lib/background/types'
import { sendAuthError } from './auth/authHelpers'
import {
  handleDappLogin,
  handleExtLogin,
  handleWebUnlock,
} from './authHandlers'
import {
  handleDisconnectSites,
  handleListConnectedSites,
} from './connectedSitesHandlers'
import { handleSponsoredTransaction } from './sponsoredTransactionHandler'
import {
  _handleClearZkProof,
  _handleCreateKeypair,
  _handleGetPublicKey,
  _handleGetUnlockRemaining,
  _handleGetZkProof,
  _handleLocalnetGetAddress,
  _handleLocalnetSetKeypair,
  _handleLocalnetSignBytes,
  _handleRotateKeypair,
  _handleSetZkProof,
  _handleZkEphSignBytes,
  handleLock,
  handleUnlockVault,
} from './vaultHandlers'
import { handleApprovePopup } from './walletHandlers'

const log = createLogger()

type MsgSender = Browser.runtime.MessageSender
type SendResponse = (response?: unknown) => void
type RouteField = 'action' | 'type'
type RouteAccess = 'dapp' | 'extension'
type RouteHandler = (
  m: BackgroundMessage,
  s: MsgSender,
  sr: SendResponse,
  tabId?: number,
) => unknown
type VaultHandler = (m: VaultMessage, s: MsgSender, sr: SendResponse) => unknown
type MessageRoute = {
  access: RouteAccess
  handle: RouteHandler
}
type DisconnectResponseMessage =
  | { id?: string; type: 'disconnect_success' }
  | {
      id?: string
      type: 'disconnect_error'
      error: { message: string }
      code: DappErrorCode
    }

/**
 * Builds the normalized lookup key used by MESSAGE_ROUTES for fields that can
 * route a message. Keeping the field in the key avoids collisions between
 * identical action and type values.
 */
function routeKey(field: RouteField, value: string): string {
  return `${field}:${value}`
}

/**
 * Starts an async route without blocking Chrome's message listener and keeps
 * the channel open by returning true. Route-specific error handling can attach
 * a fallback response through onError.
 */
function runAsyncRoute(
  name: string,
  task: Promise<unknown>,
  onError?: (error: unknown) => void,
): true {
  void task.catch((error) => {
    log.error(`${name} failed`, error)
    onError?.(error)
  })
  return true
}

/**
 * Starts an async route whose result is delivered out-of-band via a separate
 * runtime.sendMessage, so it returns undefined to close the message channel
 * immediately. Firefox rejects the sender's sendMessage when a listener claims
 * an async response by returning true but never calls sendResponse.
 */
function runOutOfBandRoute(
  name: string,
  task: Promise<unknown>,
  onError?: (error: unknown) => void,
): undefined {
  void task.catch((error) => {
    log.error(`${name} failed`, error)
    onError?.(error)
  })
  return undefined
}

/**
 * Sends a disconnect result through the immediate runtime response and, when
 * the request came from a tab, mirrors it back through the content-script path.
 */
function sendDisconnectResponse(
  sender: MsgSender,
  sendResponse: SendResponse,
  response: DisconnectResponseMessage,
): void {
  sendResponse(response)

  const tabId = sender.tab?.id
  if (typeof tabId !== 'number') return

  sendToTab(tabId, response)
}

/**
 * Converts unexpected route failures into a stable message for dApp-facing
 * disconnect errors.
 */
function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error occurred'
}

/**
 * Revokes the stored permission for the sender's dApp origin and reports the
 * disconnect outcome using the Wallet Standard response shape.
 */
async function handleDappDisconnect(
  message: BackgroundMessage,
  sender: MsgSender,
  sendResponse: SendResponse,
): Promise<void> {
  const result = await revokeDappPermission(sender)
  if (result.ok) {
    log.info('Revoked dApp permission', {
      origin: result.context.origin,
      hadPermission: result.hadPermission,
    })
    sendDisconnectResponse(sender, sendResponse, {
      id: message.id,
      type: 'disconnect_success',
    })
    return
  }

  sendDisconnectResponse(sender, sendResponse, {
    id: message.id,
    type: 'disconnect_error',
    code: DappErrorCode.INVALID_REQUEST,
    error: { message: result.error },
  })
}

/**
 * Adapts vault-only handlers into MessageRoute entries that are restricted to
 * extension senders and run through the shared async route wrapper.
 */
function vaultRoute(handler: VaultHandler): MessageRoute {
  return {
    access: 'extension',
    handle: (m, s, sr) =>
      runAsyncRoute(
        'vaultHandler',
        Promise.resolve(handler(m as VaultMessage, s, sr)),
      ),
  }
}

const MESSAGE_ROUTES: Record<string, MessageRoute> = {
  [routeKey('action', 'ext_login')]: {
    access: 'extension',
    handle: (m, s, sr) =>
      runOutOfBandRoute('handleExtLogin', handleExtLogin(m, s, sr), (error) => {
        // The channel is already closed, so an unexpected throw before the
        // handler sends its own auth_success/auth_error would hang the popup
        // (extensionLogin has no timeout). Send a correlated auth_error so the
        // waiting listener settles.
        if (typeof m.id === 'string') {
          sendAuthError(m.id, { message: getErrorMessage(error) })
        }
      }),
  },
  // Wallet Standard connect arrives as type='connect', not action='connect'.
  [routeKey('type', 'connect')]: {
    access: 'dapp',
    handle: (m, s, sr, tabId) =>
      runOutOfBandRoute(
        'handleDappLogin',
        handleDappLogin(m, s, sr, tabId),
        () => {
          // Settles the page's connect instead of leaving it to time out. The
          // error's own text stays in the log, away from the page.
          const target = senderDocument(s)
          if (target && typeof m.id === 'string') {
            sendAuthErrorToTab(
              target,
              m.id,
              DappErrorCode.INTERNAL_ERROR,
              'Connection failed. Please try again.',
            )
          }
        },
      ),
  },
  [routeKey('type', WalletStandardMessageTypes.DISCONNECT)]: {
    access: 'dapp',
    handle: (m, s, sr) =>
      runAsyncRoute(
        'handleDappDisconnect',
        handleDappDisconnect(m, s, sr),
        // The error's own text stays in the log, away from the page.
        () =>
          sendDisconnectResponse(s, sr, {
            id: m.id,
            type: 'disconnect_error',
            code: DappErrorCode.INTERNAL_ERROR,
            error: { message: 'Disconnect failed. Please try again.' },
          }),
      ),
  },
  [routeKey('action', 'web_unlock')]: {
    access: 'extension',
    handle: (m, s, sr) =>
      runOutOfBandRoute(
        'handleWebUnlock',
        handleWebUnlock(m as WebUnlockMessage, s, sr),
      ),
  },
  [routeKey('action', WalletStandardMessageTypes.SIGN_PERSONAL_MESSAGE)]: {
    access: 'dapp',
    handle: (m, s, sr) => handleApprovePopup(m as WalletActionMessage, s, sr),
  },
  [routeKey('action', WalletStandardMessageTypes.SIGN_TRANSACTION)]: {
    access: 'dapp',
    handle: (m, s, sr) => handleApprovePopup(m as WalletActionMessage, s, sr),
  },
  [routeKey('action', WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION)]:
    {
      access: 'dapp',
      handle: (m, s, sr) => handleApprovePopup(m as WalletActionMessage, s, sr),
    },
  [routeKey(
    'action',
    WalletStandardMessageTypes.EVEFRONTIER_SIGN_SPONSORED_TRANSACTION,
  )]: {
    access: 'dapp',
    handle: (m, s, sr) =>
      runOutOfBandRoute(
        'handleSponsoredTransaction',
        handleSponsoredTransaction(
          m as EveFrontierSponsoredTransactionMessage,
          s,
          sr,
        ),
      ),
  },
  [routeKey('type', TELEMETRY_RECORD_MESSAGE)]: {
    access: 'extension',
    handle: (m) => {
      recordObservation(m.observation)
      return undefined
    },
  },
  [routeKey('type', ConnectedSitesMessageTypes.LIST)]: {
    access: 'extension',
    handle: (m, _s, sr) =>
      runAsyncRoute(
        'handleListConnectedSites',
        handleListConnectedSites(m, sr),
      ),
  },
  [routeKey('type', ConnectedSitesMessageTypes.DISCONNECT)]: {
    access: 'extension',
    handle: (m, _s, sr) =>
      runAsyncRoute('handleDisconnectSites', handleDisconnectSites(m, sr)),
  },
  [routeKey('type', VaultMessageTypes.UNLOCK_VAULT)]:
    vaultRoute(handleUnlockVault),
  [routeKey('type', VaultMessageTypes.LOCK)]: vaultRoute(handleLock),
  [routeKey('type', VaultMessageTypes.CREATE_KEYPAIR)]:
    vaultRoute(_handleCreateKeypair),
  [routeKey('type', VaultMessageTypes.ROTATE_KEYPAIR)]:
    vaultRoute(_handleRotateKeypair),
  [routeKey('type', VaultMessageTypes.GET_PUBLIC_KEY)]:
    vaultRoute(_handleGetPublicKey),
  [routeKey('type', VaultMessageTypes.GET_UNLOCK_REMAINING)]: vaultRoute(
    _handleGetUnlockRemaining,
  ),
  [routeKey('type', VaultMessageTypes.ZK_EPH_SIGN_BYTES)]: vaultRoute(
    _handleZkEphSignBytes,
  ),
  [routeKey('type', VaultMessageTypes.SET_ZKPROOF)]:
    vaultRoute(_handleSetZkProof),
  [routeKey('type', VaultMessageTypes.GET_ZKPROOF)]:
    vaultRoute(_handleGetZkProof),
  [routeKey('type', VaultMessageTypes.CLEAR_ZKPROOF)]:
    vaultRoute(_handleClearZkProof),
  [routeKey('type', VaultMessageTypes.LOCALNET_SET_KEYPAIR)]: vaultRoute(
    _handleLocalnetSetKeypair,
  ),
  [routeKey('type', VaultMessageTypes.LOCALNET_GET_ADDRESS)]: vaultRoute(
    _handleLocalnetGetAddress,
  ),
  [routeKey('type', VaultMessageTypes.LOCALNET_SIGN_BYTES)]: vaultRoute(
    _handleLocalnetSignBytes,
  ),
}

/**
 * Finds the first route registered for the message's action or type field.
 * Action is checked first because Wallet Standard signing requests route by
 * action, while connect/disconnect and vault messages route by type.
 */
function findRoute(message: BackgroundMessage): MessageRoute | undefined {
  const candidates: Array<[RouteField, unknown]> = [
    ['action', message.action],
    ['type', message.type],
  ]

  for (const [field, value] of candidates) {
    if (typeof value !== 'string') continue
    const route = MESSAGE_ROUTES[routeKey(field, value)]
    if (route) return route
  }

  return undefined
}

/**
 * Emits a consistent authorization failure for routes called from the wrong
 * sender class and logs only routing metadata.
 */
function rejectUnauthorized(
  message: BackgroundMessage,
  sendResponse: SendResponse,
): false {
  log.warn('Rejected unauthorized background message', {
    action: message.action,
    type: message.type,
    event: message.event,
  })
  sendResponse({
    type: 'auth_error',
    error: { message: 'Unauthorized message sender' },
  })
  return false
}

/**
 * Checks whether a sender is allowed to call a route based on the route's
 * declared access policy.
 */
function hasRequiredSender(sender: MsgSender, access: RouteAccess): boolean {
  return access === 'extension'
    ? isExtensionSender(sender)
    : isDappSender(sender)
}

/**
 * Broadcasts extension-originated account/chain change events to all tabs via
 * the guarded tab messaging path.
 */
function broadcastChangeEvent(payload: unknown): void {
  log.info('Broadcasting chain change event', payload)
  void browser.tabs.query({}).then((tabs) => {
    tabs.forEach((tab) => {
      if (tab.id) {
        sendToTab(tab.id, {
          __from: 'Eve Vault',
          event: 'change',
          payload,
        })
      }
    })
  })
}

export function handleMessage(
  message: BackgroundMessage,
  sender: Browser.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
) {
  const route = findRoute(message)
  if (route) {
    if (!hasRequiredSender(sender, route.access)) {
      return rejectUnauthorized(message, sendResponse)
    }
    return route.handle(message, sender, sendResponse, sender.tab?.id)
  }

  if (message.event === 'change' && message.payload) {
    if (!hasRequiredSender(sender, 'extension')) {
      return rejectUnauthorized(message, sendResponse)
    }
    broadcastChangeEvent(message.payload)
    return true
  }

  log.warn('Unknown background message', redactSensitive(message))
}
