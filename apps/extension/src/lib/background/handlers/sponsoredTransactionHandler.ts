import {
  executeSponsoredTransaction,
  fetchUnsignedSponsoredTransaction,
  SponsoredTransactionActions,
  type SponsoredTransactionApiContext,
  SponsoredTransactionError,
  type SponsoredTransactionInput,
} from '@evefrontier/wallet-core/sponsored-transaction'
import {
  getTenantWorldPackageIds,
  type TenantId,
} from '@evefrontier/wallet-core/tenant'
import {
  type PendingSponsoredTransaction,
  WalletActions,
  WalletStandardMessageTypes,
} from '@evevault/shared'
import {
  getApiContext,
  getJwt,
  getStoredChain,
  getUserForNetwork,
} from '@evevault/shared/auth'
import { createSuiClient } from '@evevault/shared/sui'
import {
  getTelemetryRequestHeaders,
  recordCount,
  recordDuration,
} from '@evevault/shared/telemetry'
import { DappError, DappErrorCode } from '@evevault/shared/types'
import { createLogger, isRecord } from '@evevault/shared/utils'
import { SUI_TESTNET_CHAIN, type SuiChain } from '@mysten/wallet-standard'
import type { Browser } from 'wxt/browser'
import {
  senderDocument,
  sendToTab,
  type TabDocument,
} from '@/lib/background/messaging/tabMessaging'
import { openPopupWindow } from '@/lib/background/services/popupWindow'
import {
  recordSignOutcome,
  signOutcomeFor,
} from '@/lib/background/telemetry/signTelemetry'
import type { EveFrontierSponsoredTransactionMessage } from '@/lib/background/types'
import {
  APPROVAL_ALREADY_OPEN_ERROR,
  beginApproval,
  releaseApproval,
  setPendingAction,
} from './approvalStorage'
import {
  APPROVAL_WINDOW_CLOSED_ERROR,
  popupErrorCode,
  waitForApproval,
} from './approvalWait'
import { requireSigningPermission } from './signingPermissions'

const log = createLogger()

// Sent instead of wallet-core's refusal when the world package lookup failed,
// so the dApp can tell a network problem from a bad transaction.
const WORLD_PACKAGE_LOOKUP_FAILED_ERROR =
  'Could not check the transaction against the world contracts; please try again'

// Sent to the dApp when wallet-core has no world packages for the tenant.
const UNVERIFIABLE_TENANT_ERROR =
  'Sponsored transactions are not available on this server yet: the transaction cannot be verified'

// The code for a gateway refusal: 401/403 means the session is no longer
// valid, 429 asks the dApp to retry later, and another 4xx refuses the dApp's
// request. A 408 is not a refusal: the request may have run.
function gatewayRefusalCode(httpStatus?: number): DappErrorCode | null {
  if (httpStatus === 401 || httpStatus === 403) {
    return DappErrorCode.NOT_LOGGED_IN
  }
  if (httpStatus === 429) return DappErrorCode.BUSY
  if (httpStatus === 408) return null
  if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500) {
    return DappErrorCode.INVALID_REQUEST
  }
  return null
}

// The code for a sponsored request that failed before anything was submitted.
// wallet-core's refusals of the dApp's input or of the transaction it builds
// are the dApp's request.
function sponsoredErrorCode(error: unknown): DappErrorCode {
  if (error instanceof DappError) return error.code
  if (error instanceof SponsoredTransactionError) {
    if (
      error.code === 'invalid_input' ||
      error.code === 'verification_failed'
    ) {
      return DappErrorCode.INVALID_REQUEST
    }
    if (error.httpStatus === 408) return DappErrorCode.TIMEOUT
    return gatewayRefusalCode(error.httpStatus) ?? DappErrorCode.INTERNAL_ERROR
  }
  return DappErrorCode.INTERNAL_ERROR
}

// The code for a failed execute. Once the signed transaction is sent it may
// have run, unless the gateway refused it or reported how it ran.
function executeErrorCode(error: unknown): DappErrorCode {
  if (
    error instanceof SponsoredTransactionError &&
    error.code === 'execute_failed'
  ) {
    const refusal = gatewayRefusalCode(error.httpStatus)
    if (refusal) return refusal
    const ran =
      isRecord(error.raw) &&
      typeof error.raw.executionStatus === 'string' &&
      error.raw.executionStatus !== ''
    if (ran) return DappErrorCode.INTERNAL_ERROR
  }
  return DappErrorCode.OUTCOME_UNKNOWN
}

// wallet-core pins world packages from its testnet MVR cache for every
// tenant, so their upgrades are looked up on testnet whatever the account's
// chain. One client serves the whole background worker.
let worldPackageClient: ReturnType<typeof createSuiClient> | undefined
function getWorldPackageClient() {
  worldPackageClient ??= createSuiClient(SUI_TESTNET_CHAIN)
  return worldPackageClient
}

// Builds the wallet-core API context. With `expectedSender` set, wallet-core
// rejects prepared bytes that don't do what was requested, and asks the
// fullnode whether a package it does not pin is an upgrade of a pinned world
// package. Requests carry the usage-statistics headers when consent is granted.
function sponsoredApiContext(
  apiBaseUrl: string,
  idToken: string,
  expectedSender?: string,
  onWorldPackageLookupError?: () => void,
): SponsoredTransactionApiContext {
  return {
    getApiGatewayUrl: (path) => `${apiBaseUrl}/${path}`,
    getApiGatewayToken: () => idToken,
    ...(expectedSender !== undefined && {
      expectedSender,
      suiGrpcClient: getWorldPackageClient(),
      onWorldPackageLookupError: (error: unknown) => {
        log.warn('World package lookup failed; unpinned packages are refused', {
          error,
        })
        onWorldPackageLookupError?.()
      },
    }),
    fetch: (input, init) => {
      const headers = new Headers(init?.headers)
      for (const [name, value] of Object.entries(
        getTelemetryRequestHeaders(),
      )) {
        headers.set(name, value)
      }
      return fetch(input, { ...init, headers })
    },
  }
}

// Builds the wallet-core input with only the fields the action uses. Throws
// when the action is unknown or a field it needs is missing.
function toSponsoredInput({
  action,
  entityId,
  metadata,
  on,
  manifestId,
  characterIds,
  name,
}: EveFrontierSponsoredTransactionMessage['message']): SponsoredTransactionInput {
  if (
    action === SponsoredTransactionActions.UPDATE_METADATA &&
    entityId !== undefined &&
    metadata
  ) {
    return { txAction: action, entityId, metadata }
  }
  if (
    action === SponsoredTransactionActions.SET_POWER_GRID &&
    entityId !== undefined &&
    on !== undefined
  ) {
    return { txAction: action, entityId, on }
  }
  if (action === SponsoredTransactionActions.MANIFEST_CREATE && name?.trim()) {
    return { txAction: action, name }
  }
  if (
    action === SponsoredTransactionActions.MANIFEST_ATTACH &&
    entityId !== undefined &&
    manifestId !== undefined
  ) {
    return { txAction: action, entityId, manifestId }
  }
  if (
    action === SponsoredTransactionActions.MANIFEST_DETACH &&
    entityId !== undefined
  ) {
    return { txAction: action, entityId }
  }
  if (
    (action === SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS ||
      action === SponsoredTransactionActions.MANIFEST_REMOVE_CHARACTERS) &&
    manifestId !== undefined &&
    characterIds !== undefined
  ) {
    return { txAction: action, manifestId, characterIds }
  }
  throw new DappError(
    DappErrorCode.INVALID_REQUEST,
    `Invalid sponsored transaction request: ${action}`,
  )
}

// The request fields shown in the approval popup.
function pendingDetails(
  input: SponsoredTransactionInput,
): Pick<
  PendingSponsoredTransaction,
  'entityId' | 'metadata' | 'on' | 'manifestId' | 'characterIds' | 'name'
> {
  switch (input.txAction) {
    case SponsoredTransactionActions.UPDATE_METADATA:
      return { entityId: input.entityId, metadata: input.metadata }
    case SponsoredTransactionActions.SET_POWER_GRID:
      return { entityId: input.entityId, on: input.on }
    case SponsoredTransactionActions.MANIFEST_CREATE:
      return { name: input.name }
    case SponsoredTransactionActions.MANIFEST_ATTACH:
      return { entityId: input.entityId, manifestId: input.manifestId }
    case SponsoredTransactionActions.MANIFEST_DETACH:
      return { entityId: input.entityId }
    case SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS:
    case SponsoredTransactionActions.MANIFEST_REMOVE_CHARACTERS:
      return {
        manifestId: input.manifestId,
        characterIds: [...input.characterIds],
      }
  }
}

// The account the prepared bytes must be sent from. Throws when wallet-core
// doesn't know the tenant's world packages, so the bytes can't be verified, or
// when the account can't be resolved.
async function resolveExpectedSender(
  chain: SuiChain,
  tenant: string,
): Promise<string> {
  if (getTenantWorldPackageIds(tenant as TenantId).length === 0) {
    throw new DappError(DappErrorCode.UNSUPPORTED, UNVERIFIABLE_TENANT_ERROR)
  }
  const address = (await getUserForNetwork(chain))?.profile.sui_address
  if (typeof address !== 'string' || !address) {
    throw new DappError(
      DappErrorCode.NOT_LOGGED_IN,
      'Could not resolve the account to verify the transaction',
    )
  }
  return address
}

// Options for executeSponsoredTx — bundles the API context and the signed result
// so the function signature stays below qlty's parameter count threshold.
type ExecuteSponsoredTxOptions = {
  apiBaseUrl: string
  tenant: string
  idToken: string
  preparationId: string
  zkSignature: string
  target: TabDocument
  messageId: string | undefined
}

// Sends a sign_sponsored_transaction_error to the requesting document, or logs a
// warning if there's none to send to (e.g. request came from a background context).
function sendSponsoredError(
  target: TabDocument | undefined,
  messageId: string | undefined,
  code: DappErrorCode,
  error: string,
): void {
  if (target && messageId) {
    sendToTab(target, {
      type: 'sign_sponsored_transaction_error',
      code,
      error,
      id: messageId,
    })
  } else {
    log.warn('No sender tab id, cannot send error to page', { error })
  }
}

// POSTs the signed sponsored transaction to the backend execute endpoint and
// forwards the digest/executionStatus back to the originating tab on success.
async function executeSponsoredTx({
  apiBaseUrl,
  idToken,
  preparationId,
  zkSignature,
  target,
  messageId,
}: ExecuteSponsoredTxOptions): Promise<void> {
  try {
    const submittedAt = Date.now()
    const { digest, executionStatus } = await executeSponsoredTransaction(
      { preparationId, userSignatureB64Bytes: zkSignature },
      sponsoredApiContext(apiBaseUrl, idToken),
    )
    recordCount('vault_tx_submit_total', {
      source: 'sponsored',
      outcome: executionStatus === 'success' ? 'success' : 'onchain_failure',
    })
    if (executionStatus === 'success') {
      recordDuration(
        'vault_tx_confirm_seconds',
        { source: 'sponsored' },
        Date.now() - submittedAt,
      )
    }
    if (messageId) {
      sendToTab(target, {
        type: 'sign_success',
        digest,
        executionStatus,
        id: messageId,
      })
    }
  } catch (err) {
    log.error('Sponsored execute failed', err)
    recordCount('vault_tx_submit_total', {
      source: 'sponsored',
      outcome: 'rpc_error',
    })
    sendSponsoredError(
      target,
      messageId,
      executeErrorCode(err),
      err instanceof Error ? err.message : 'Unknown error occurred',
    )
  }
}

async function handleSponsoredTransaction(
  message: EveFrontierSponsoredTransactionMessage,
  sender: Browser.runtime.MessageSender,
  _sendResponse: (response?: unknown) => void,
): Promise<boolean> {
  const senderTabId = sender.tab?.id
  // Every reply goes only to the document that asked, so a page the tab
  // navigates to while the popup is open never receives it.
  const replyTarget = senderDocument(sender)
  let claimed = false
  try {
    if (!replyTarget) {
      throw new DappError(
        DappErrorCode.INVALID_REQUEST,
        'Signing requests must come from an identifiable page.',
      )
    }

    const chain = await getStoredChain()
    const jwt = await getJwt()
    if (!jwt?.id_token) {
      recordSignOutcome('sign_sponsored_tx', 'error')
      sendSponsoredError(
        replyTarget,
        message.id,
        DappErrorCode.NOT_LOGGED_IN,
        'No valid JWT found. Please re-authenticate.',
      )
      return true
    }

    const permission = await requireSigningPermission(sender, chain)
    if (!permission.allowed) {
      recordSignOutcome('sign_sponsored_tx', 'no_permission')
      sendSponsoredError(
        replyTarget,
        message.id,
        permission.code,
        permission.error,
      )
      return true
    }

    const input = toSponsoredInput(message.message)
    log.info('Eve Frontier sponsored transaction request received', {
      chain,
      ...input,
    })

    const { apiBaseUrl, tenant } = getApiContext(jwt.id_token)
    const expectedSender = await resolveExpectedSender(chain, tenant)

    let worldPackageLookupFailed = false
    const sponsoredTxReturn = await fetchUnsignedSponsoredTransaction(
      input,
      sponsoredApiContext(apiBaseUrl, jwt.id_token, expectedSender, () => {
        worldPackageLookupFailed = true
      }),
    ).catch((error: unknown) => {
      if (
        worldPackageLookupFailed &&
        error instanceof Error &&
        error.message.includes('which is not a world package')
      ) {
        log.warn('Refused unverified world package', { error: error.message })
        throw new DappError(
          DappErrorCode.INTERNAL_ERROR,
          WORLD_PACKAGE_LOOKUP_FAILED_ERROR,
        )
      }
      throw error
    })

    // One approval at a time, so a second request can't replace the one the
    // user is looking at.
    if (!(await beginApproval())) {
      throw new DappError(DappErrorCode.BUSY, APPROVAL_ALREADY_OPEN_ERROR)
    }
    claimed = true

    const actionType =
      WalletStandardMessageTypes.EVEFRONTIER_SIGN_SPONSORED_TRANSACTION
    const windowId = await openPopupWindow(actionType)

    if (!windowId) {
      throw new DappError(
        DappErrorCode.INTERNAL_ERROR,
        'Failed to open sponsored transaction popup',
      )
    }

    const requestId = crypto.randomUUID()

    const pendingAction: PendingSponsoredTransaction = {
      action: WalletActions.SIGN_SPONSORED_TRANSACTION,
      id: message.id,
      senderTabId,
      timestamp: Date.now(),
      windowId,
      requestId,
      sponsoredTxB64: sponsoredTxReturn.bcsDataB64Bytes,
      preparationId: sponsoredTxReturn.preparationId,
      chain,
      tenant,
      dapp: permission.context,
      sponsoredAction: input.txAction,
      ...pendingDetails(input),
    }

    await setPendingAction(pendingAction)

    waitForApproval({
      windowId,
      requestId,
      onResult: (popupResult) => {
        // Untyped storage; describe the popup result fields this reads.
        const result = popupResult as {
          status?: string
          zkSignature?: string | null
          preparationId?: string | null
          error?: string
        }

        const outcome = signOutcomeFor(result.status)
        if (outcome) recordSignOutcome('sign_sponsored_tx', outcome)

        if (
          result.status === 'signed' &&
          result.zkSignature != null &&
          result.preparationId != null
        ) {
          void executeSponsoredTx({
            apiBaseUrl,
            tenant,
            idToken: jwt.id_token,
            preparationId: result.preparationId,
            zkSignature: result.zkSignature,
            target: replyTarget,
            messageId: message.id,
          })
        } else {
          // Any other result, including a signed one missing its fields.
          sendSponsoredError(
            replyTarget,
            message.id,
            popupErrorCode(result),
            result.error ?? 'Transaction rejected or failed',
          )
        }
        return true
      },
      onAbandoned: (reason) => {
        recordSignOutcome('sign_sponsored_tx', 'abandoned')
        if (reason !== 'timeout') {
          // The dApp gets an answer now instead of waiting for its own timeout.
          sendSponsoredError(
            replyTarget,
            message.id,
            DappErrorCode.USER_REJECTED,
            APPROVAL_WINDOW_CLOSED_ERROR,
          )
          log.info('Sponsored approval window closed without an answer')
        } else {
          log.warn('Sponsored transaction approval timed out', { senderTabId })
        }
      },
    })

    return true
  } catch (error) {
    log.error('Transaction signing failed', error)
    if (claimed) releaseApproval()
    recordSignOutcome('sign_sponsored_tx', 'error')
    sendSponsoredError(
      replyTarget,
      message.id,
      sponsoredErrorCode(error),
      error instanceof Error ? error.message : 'Unknown error occurred',
    )
    return true
  }
}

export { handleSponsoredTransaction, toSponsoredInput }
