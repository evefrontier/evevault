import { WalletStandardMessageTypes } from '@evevault/shared/types'
import { createLogger, hasNoTokenMaterial } from '@evevault/shared/utils'
import { CONTEXT_STORAGE_KEY } from '@evevault/shared/utils/storageKeys'
import { browser } from 'wxt/browser'

const log = createLogger()
const PUBLIC_WALLET_ACTIONS = new Set<string>([
  WalletStandardMessageTypes.SIGN_PERSONAL_MESSAGE,
  WalletStandardMessageTypes.SIGN_TRANSACTION,
  WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
  WalletStandardMessageTypes.EVEFRONTIER_SIGN_SPONSORED_TRANSACTION,
])

type PageMessageValidator = (data: Record<string, unknown>) => boolean

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isValidRequestId(value: unknown): value is string {
  if (typeof value !== 'string') return false

  return value.length > 0 && value.length <= 128
}

function getPageTargetOrigin(): string | null {
  const origin = window.location.origin
  return origin && origin !== 'null' ? origin : null
}

function isTrustedPageEvent(event: MessageEvent): boolean {
  const origin = getPageTargetOrigin()

  return event.source === window && !!origin && event.origin === origin
}

// Crash guard: the popup dereferences account.address without optional chaining, so
// account must be present and non-null.  The field always arrives as {} after
// window.postMessage's structured clone strips ReadonlyWalletAccount's prototype
// getters — isRecord({}) is true, so valid dapp requests still pass.
function hasNonNullAccount(data: Record<string, unknown>): boolean {
  return isRecord(data.account)
}

function hasOptionalObjectMetadata(data: Record<string, unknown>): boolean {
  return data.metadata === undefined || isRecord(data.metadata)
}

function hasOptionalBooleanOn(data: Record<string, unknown>): boolean {
  return data.on === undefined || typeof data.on === 'boolean'
}

// Create names a manifest; attach names an entity and a manifest; character
// actions name a manifest and character ids; other actions name an entity.
function hasSponsoredTarget(data: Record<string, unknown>): boolean {
  switch (data.action) {
    case 'manifest-create':
      return (
        typeof data.name === 'string' &&
        data.entityId === undefined &&
        data.manifestId === undefined
      )
    case 'manifest-attach':
      return (
        typeof data.entityId === 'string' &&
        typeof data.manifestId === 'string' &&
        data.name === undefined
      )
    case 'manifest-add-characters':
    case 'manifest-remove-characters':
      return (
        typeof data.manifestId === 'string' &&
        Array.isArray(data.characterIds) &&
        data.characterIds.every((id) => typeof id === 'number') &&
        data.entityId === undefined &&
        data.name === undefined
      )
    default:
      return (
        typeof data.entityId === 'string' &&
        data.manifestId === undefined &&
        data.name === undefined
      )
  }
}

function isEveVaultRequest(data: unknown): data is Record<string, unknown> {
  return isRecord(data) && data.__to === 'Eve Vault'
}

function isConnectMessage(data: Record<string, unknown>): boolean {
  return (
    data.type === WalletStandardMessageTypes.CONNECT &&
    isValidRequestId(data.id) &&
    (data.silent === undefined || typeof data.silent === 'boolean')
  )
}

function isDisconnectMessage(data: Record<string, unknown>): boolean {
  return (
    data.type === WalletStandardMessageTypes.DISCONNECT &&
    isValidRequestId(data.id)
  )
}

function isMessageBytes(value: unknown): boolean {
  if (Array.isArray(value)) return value.every((v) => typeof v === 'number')
  if (!isRecord(value)) return false
  return (
    Object.keys(value).every((k) => /^\d+$/.test(k)) &&
    Object.values(value).every((v) => typeof v === 'number')
  )
}

function isPersonalMessageRequest(data: Record<string, unknown>): boolean {
  return (
    isValidRequestId(data.id) &&
    isMessageBytes(data.message) &&
    hasNonNullAccount(data)
  )
}

function isTransactionRequest(data: Record<string, unknown>): boolean {
  return (
    isValidRequestId(data.id) &&
    typeof data.transaction === 'string' &&
    hasNonNullAccount(data)
  )
}

function isSponsoredTransactionRequest(data: Record<string, unknown>): boolean {
  const message = data.message
  if (!isRecord(message)) return false

  return (
    isValidRequestId(data.id) &&
    typeof message.action === 'string' &&
    hasSponsoredTarget(message) &&
    hasOptionalObjectMetadata(message) &&
    hasOptionalBooleanOn(message)
  )
}

const WALLET_ACTION_VALIDATORS: Partial<Record<string, PageMessageValidator>> =
  {
    [WalletStandardMessageTypes.SIGN_PERSONAL_MESSAGE]:
      isPersonalMessageRequest,
    [WalletStandardMessageTypes.SIGN_TRANSACTION]: isTransactionRequest,
    [WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION]:
      isTransactionRequest,
    [WalletStandardMessageTypes.EVEFRONTIER_SIGN_SPONSORED_TRANSACTION]:
      isSponsoredTransactionRequest,
  }

function isAllowedWalletAction(data: Record<string, unknown>): boolean {
  const action = typeof data.action === 'string' ? data.action : ''
  const validator = WALLET_ACTION_VALIDATORS[action]

  return PUBLIC_WALLET_ACTIONS.has(action) && !!validator?.(data)
}

function isAllowedBridgePayload(data: Record<string, unknown>): boolean {
  if (data.type === WalletStandardMessageTypes.CONNECT)
    return isConnectMessage(data)
  if (data.type === WalletStandardMessageTypes.DISCONNECT)
    return isDisconnectMessage(data)

  return isAllowedWalletAction(data)
}

export function isAllowedPageMessage(
  data: unknown,
): data is Record<string, unknown> {
  if (!isEveVaultRequest(data)) return false

  return isAllowedBridgePayload(data)
}

function hasStringIdAndType(data: Record<string, unknown>): boolean {
  return isValidRequestId(data.id) && typeof data.type === 'string'
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function isPublicAuthSuccess(data: Record<string, unknown>): boolean {
  return (
    hasStringIdAndType(data) &&
    data.type === 'auth_success' &&
    // chain/address are present on dApp connect success but absent on the bare
    // web-unlock auth_success ({ id, type }); both are valid, token-free shapes.
    [data.chain, data.address, data.publicKey].every(isOptionalString)
  )
}

function isPublicAuthError(data: Record<string, unknown>): boolean {
  return (
    hasStringIdAndType(data) &&
    data.type === 'auth_error' &&
    data.error !== undefined
  )
}

// Carries bytes or a digest, plus a signature or effects.
function hasSignatureOutput(data: Record<string, unknown>): boolean {
  return (
    (typeof data.bytes === 'string' || typeof data.digest === 'string') &&
    (typeof data.signature === 'string' || typeof data.effects === 'string')
  )
}

function isSignatureSuccess(data: Record<string, unknown>): boolean {
  return (
    hasStringIdAndType(data) &&
    data.type === 'sign_success' &&
    hasSignatureOutput(data)
  )
}

// Sponsored transactions resolve with a digest (the txid) and an execution
// status; unlike sign/personal-message success they carry no bytes/signature or
// effects, so they need their own validator. Both fields are required because
// the consumer (#signEveFrontierSponsoredTransaction) reads them as strings.
function isSponsoredSuccess(data: Record<string, unknown>): boolean {
  return (
    hasStringIdAndType(data) &&
    data.type === 'sign_success' &&
    typeof data.digest === 'string' &&
    typeof data.executionStatus === 'string'
  )
}

function isSignAndExecuteSuccess(data: Record<string, unknown>): boolean {
  return (
    hasStringIdAndType(data) &&
    data.type === 'sign_and_execute_transaction_success' &&
    isRecord(data.result)
  )
}

const PUBLIC_ERROR_TYPES = new Set([
  'sign_error',
  'sign_personal_message_error',
  'sign_transaction_error',
  'sign_and_execute_transaction_error',
  'sign_sponsored_transaction_error',
])

function isPublicErrorType(value: unknown): value is string {
  return typeof value === 'string' && PUBLIC_ERROR_TYPES.has(value)
}

function isPublicSigningError(data: Record<string, unknown>): boolean {
  return (
    hasStringIdAndType(data) &&
    isPublicErrorType(data.type) &&
    data.error !== undefined
  )
}

function isPublicDisconnectResponse(data: Record<string, unknown>): boolean {
  if (!hasStringIdAndType(data)) return false
  if (data.type === 'disconnect_success') return true

  return data.type === 'disconnect_error' && data.error !== undefined
}

function isPublicChangeEvent(data: Record<string, unknown>): boolean {
  return data.event === 'change' && isRecord(data.payload)
}

const PUBLIC_EXTENSION_MESSAGE_VALIDATORS: readonly PageMessageValidator[] = [
  isPublicAuthSuccess,
  isPublicAuthError,
  isSignatureSuccess,
  isSponsoredSuccess,
  isSignAndExecuteSuccess,
  isPublicSigningError,
  isPublicDisconnectResponse,
  isPublicChangeEvent,
]

export function isAllowedExtensionMessage(
  data: unknown,
): data is Record<string, unknown> {
  if (!isRecord(data) || !hasNoTokenMaterial(data)) return false

  return PUBLIC_EXTENSION_MESSAGE_VALIDATORS.some((validator) =>
    validator(data),
  )
}

function postToPage(message: Record<string, unknown>): void {
  const targetOrigin = getPageTargetOrigin()
  if (!targetOrigin) return
  window.postMessage(message, targetOrigin)
}

async function resolveCurrentChain(): Promise<string> {
  let chain = 'sui:testnet'
  try {
    const result = await browser.storage.local.get([CONTEXT_STORAGE_KEY])
    const stored = result[CONTEXT_STORAGE_KEY]
    if (stored) {
      const parsed = typeof stored === 'string' ? JSON.parse(stored) : stored
      if (parsed?.state?.chain) chain = parsed.state.chain
    }
  } catch {
    // fall back to testnet
  }
  return chain
}

async function handleGetCurrentChain() {
  const chain = await resolveCurrentChain()
  postToPage({
    __from: 'Eve Vault',
    event: 'change',
    payload: { chains: [chain] },
  })
}

export function handleWindowMessage(event: MessageEvent) {
  if (!isTrustedPageEvent(event)) return

  const data = (event.data || {}) as Record<string, unknown>
  if (data.__from === 'Eve Vault') return

  if (data.__to === 'Eve Vault' && data.type === 'get_current_chain') {
    void handleGetCurrentChain()
    return
  }

  if (isAllowedPageMessage(data)) {
    // Fire-and-forget to the background; ignore rejection when it's unavailable
    // (e.g. mid-reload) rather than surfacing an unhandled promise rejection.
    void browser.runtime.sendMessage(data).catch(() => {})
  }
}

export function forwardToPage(message: Record<string, unknown>) {
  if (!isAllowedExtensionMessage(message)) return
  // An event addressed to one origin is dropped by frames of any other.
  const { origin, ...forwarded } = message
  if (origin !== undefined && origin !== getPageTargetOrigin()) return

  const id = (message.id as string) || undefined
  const type = (message.type as string) || ''
  // Spread first so the forwarded message can never override the authenticity
  // marker (__from) or the normalized id/type the page relies on.
  postToPage({ ...forwarded, __from: 'Eve Vault', id, type })
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  main() {
    log.info('Eve Vault content script loaded')

    const injectScript = document.createElement('script')
    injectScript.src = browser.runtime.getURL('/injected.js')
    ;(document.head || document.documentElement).appendChild(injectScript)

    window.addEventListener('message', handleWindowMessage)
    browser.runtime.onMessage.addListener(forwardToPage)
  },
})
