import type { TenantId } from '@evefrontier/wallet-core/tenant'
import { storeJwt } from '@evevault/shared'
import {
  exchangeCodeForToken,
  getJwt,
  getZkLoginAddress,
  resetZkLoginStateUnlessSameAccount,
} from '@evevault/shared/auth'
import { useContextStore, useDeviceStore } from '@evevault/shared/stores'
import {
  type LoginStep,
  loginStepOf,
  recordCount,
  recordLoginFailure,
  recordLoginSuccess,
} from '@evevault/shared/telemetry'
import {
  DappErrorCode,
  type DappRequestContext,
  isLocalnetChain,
  isZkLoginSuiChain,
  type JwtResponse,
  KeeperMessageTypes,
} from '@evevault/shared/types'
import { createLogger, toErrorMessage } from '@evevault/shared/utils'
import { Ed25519PublicKey } from '@mysten/sui/keypairs/ed25519'
import { type Browser, browser } from 'wxt/browser'
import { sendAuthErrorToTab } from '@/lib/background/messaging/tabAuthError'
import type { TabDocument } from '@/lib/background/messaging/tabMessaging'
import {
  getDappRequestContext,
  grantDappPermission,
  hasDappPermission,
} from '@/lib/background/services/dappPermissions'
import { getAuthRequest } from '@/lib/background/services/oauthService'
import { openPopupWindow } from '@/lib/background/services/popupWindow'
import { recordSignOutcome } from '@/lib/background/telemetry/signTelemetry'
import type { MessageWithId } from '@/lib/background/types'
import { APPROVAL_ALREADY_OPEN_ERROR } from '../approvalStorage'
import { sendToKeeper } from '../vaultHandlers'
import {
  ensureMessageId,
  extractAuthCode,
  extractState,
  getCurrentChain,
  isAuthAccessDenied,
  isAuthFlowCancelled,
  sendDappConnectSuccessToTab,
} from './authHelpers'
import { type ConnectAnswer, requestConnectApproval } from './connectApproval'
import {
  checkKeeperUnlocked,
  getEphemeralKeyPairSecretKeyFromStorage,
} from './keeperHelpers'
import {
  refreshDeviceStoreFromStorage,
  reusableStoredNonce,
} from './loginNonce'
import {
  addPendingDappId,
  KEEPER_RETRY_DELAY_MS,
  sendPendingAuthError,
  setPendingAuthAfterUnlock,
  setPendingAuthWindowId,
  takePendingAttempt,
} from './pendingAuth'

const log = createLogger()

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

// The background can wake before the keeper is ready. When device data exists we
// re-check after a short delay, then a second, longer one for the slower races
// the first misses, before falling back to opening the unlock popup.
const KEEPER_WAKE_RETRY_DELAY_MS = 300
const KEEPER_UNLOCK_RETRY_DELAYS_MS = [
  KEEPER_RETRY_DELAY_MS,
  KEEPER_WAKE_RETRY_DELAY_MS,
]

// Discriminated union so callers can access publicKeyBytes only when ready.
type KeeperReadyResult =
  | { ready: true; publicKeyBytes?: number[] }
  | { ready: false }

type DappAccountMetadata = {
  address: string
  publicKey?: string
}

// `step` is the login step a failed lookup belongs to.
type DappConnectAccountResult =
  | { ok: true; account: DappAccountMetadata }
  | { ok: false; error: string; code: DappErrorCode; step: LoginStep }

type ZkLoginAddressResult = Awaited<ReturnType<typeof getZkLoginAddress>>

type DappConnectCompletionOptions = {
  target: TabDocument
  ids: string[]
  jwt: JwtResponse
  chain: ReturnType<typeof getCurrentChain>
  dappContext: DappRequestContext
  silent?: boolean
}

// Context threaded into the launchWebAuthFlow callback, which runs outside the
// normal async scope and can't capture variables from the surrounding await chain.
type OAuthCallbackContext = {
  id: string
  additionalIds: string[]
  chain: ReturnType<typeof getCurrentChain>
  chromeRedirectUri: string
  tenant: TenantId
  codeVerifier: string
  state: string
  nonce: string
  target: TabDocument
  dappContext: DappRequestContext
  startedAt: number
}

/** A dapp connect bound to the page document that sent it. */
export type DappConnectRequest = {
  id: string
  additionalIds: string[]
  target: TabDocument
  dappContext: DappRequestContext
  /** Declined without UI when it can't be satisfied; never becomes pending. */
  silent?: boolean
}

// Declines a silent connect; the adapter answers it with no accounts.
function declineSilentConnect(
  target: TabDocument,
  ids: string[],
  dappContext: DappRequestContext,
  code: DappErrorCode,
  reason: string,
): void {
  log.debug('Declined silent connect', { origin: dappContext.origin, reason })
  sendAuthErrorToTabIds(
    target,
    ids,
    code,
    `Silent connect declined: ${reason}.`,
  )
}

function sendAuthErrorToTabIds(
  target: TabDocument,
  ids: string[],
  code: DappErrorCode,
  message: string,
): void {
  ids.forEach((id) => {
    sendAuthErrorToTab(target, id, code, message)
  })
}

// Returns true if the device store contains a persisted encrypted secret key,
// indicating the vault has been set up and can be unlocked without a fresh setup flow.
function checkHasDeviceData(): boolean {
  const key = useDeviceStore.getState().ephemeralKeyPairSecretKey
  if (!key || typeof key !== 'object') return false

  return ['iv', 'data'].every((field) => field in key)
}

// Checks the keeper, retrying briefly if device data exists (handles the race
// where the background script wakes before keeper is ready).
async function waitForKeeperUnlock(hasDeviceData: boolean) {
  let keeperStatus = await checkKeeperUnlocked()

  if (!keeperStatus.unlocked && hasDeviceData) {
    for (const ms of KEEPER_UNLOCK_RETRY_DELAYS_MS) {
      await delay(ms)
      keeperStatus = await checkKeeperUnlocked()
      if (keeperStatus.unlocked) break
    }
  }

  return keeperStatus
}

// Opens the vault popup for a locked or unset vault and deduplicates
// concurrent requests. The request is answered after unlock, or with an error.
async function openVaultForConnect(
  { id, target, dappContext }: DappConnectRequest,
  hasDeviceData: boolean,
): Promise<void> {
  if (addPendingDappId(target, id, dappContext)) {
    log.debug('Connect deduplicated for tab', { tabId: target.tabId, id })
    return
  }

  useDeviceStore.setState({ isLocked: true })
  const attempt = hasDeviceData
    ? setPendingAuthAfterUnlock({ id, type: 'dapp', target, dappContext })
    : undefined

  const windowId = await openPopupWindow('popup')

  if (windowId === undefined) {
    log.warn('Failed to open vault popup window')
    const message = 'Failed to open vault window. Please try again.'
    if (attempt === undefined) {
      sendAuthErrorToTab(target, id, DappErrorCode.INTERNAL_ERROR, message)
    } else {
      // The pending may have gained or swapped ids and documents while the
      // popup was opening. If a newer attempt replaced it, its requests were
      // already notified.
      const pending = takePendingAttempt(attempt)
      if (pending)
        sendPendingAuthError(pending, DappErrorCode.INTERNAL_ERROR, message)
    }
  } else if (attempt !== undefined) {
    setPendingAuthWindowId(attempt, windowId)
  } else {
    sendAuthErrorToTab(
      target,
      id,
      DappErrorCode.VAULT_LOCKED,
      'Please set up or unlock the vault in the window we opened, then try again.',
      { vaultOpened: true },
    )
  }
}

// Checks that the keeper is unlocked. If still locked, declines a silent
// request, otherwise opens the vault popup.
async function ensureKeeperReady(
  request: DappConnectRequest,
  chain: ReturnType<typeof getCurrentChain>,
  hasDeviceData: boolean,
): Promise<KeeperReadyResult> {
  const keeperStatus = await waitForKeeperUnlock(hasDeviceData)

  if (keeperStatus.unlocked) {
    return { ready: true, publicKeyBytes: keeperStatus.publicKeyBytes }
  }

  if (request.silent) {
    declineSilentConnect(
      request.target,
      [request.id],
      request.dappContext,
      DappErrorCode.VAULT_LOCKED,
      hasDeviceData ? 'vault is locked' : 'vault is not set up',
    )
  } else {
    log.error('Cannot login: vault not set up or locked', {
      chain,
      hasDeviceData,
    })
    await openVaultForConnect(request, hasDeviceData)
  }
  return { ready: false }
}

// Copies the ephemeral public key from the keeper response into deviceStore if
// it isn't already there — handles the case where the store rehydrates after
// the keeper has already unlocked.
async function syncPublicKeyFromKeeper(
  publicKeyBytes: number[] | undefined,
  id: string,
  target: TabDocument,
): Promise<boolean> {
  const deviceStore = useDeviceStore.getState()
  if (deviceStore.ephemeralPublicKey || !publicKeyBytes?.length) return true

  log.info('Syncing ephemeral public key from keeper to deviceStore')
  try {
    const publicKey = new Ed25519PublicKey(new Uint8Array(publicKeyBytes))
    const secretKeyToPreserve =
      deviceStore.ephemeralKeyPairSecretKey ||
      (await getEphemeralKeyPairSecretKeyFromStorage())
    useDeviceStore.setState({
      ephemeralPublicKey: publicKey,
      ephemeralPublicKeyBytes: publicKeyBytes,
      ephemeralPublicKeyFlag: publicKey.flag(),
      ephemeralKeyPairSecretKey: secretKeyToPreserve,
      isLocked: false,
    })
    log.debug('Successfully synced ephemeral public key to deviceStore')
    return true
  } catch (error) {
    log.error('Failed to sync public key from keeper', error)
    sendAuthErrorToTab(
      target,
      id,
      DappErrorCode.VAULT_LOCKED,
      'Failed to sync vault state. Please try unlocking again.',
    )
    return false
  }
}

async function resolveDappConnectAccount(
  jwt: JwtResponse,
  chain: ReturnType<typeof getCurrentChain>,
): Promise<DappConnectAccountResult> {
  return isLocalnetChain(chain)
    ? resolveLocalnetDappConnectAccount()
    : resolveZkLoginDappConnectAccount(jwt)
}

async function resolveLocalnetDappConnectAccount(): Promise<DappConnectAccountResult> {
  const response = await sendToKeeper({
    type: KeeperMessageTypes.LOCALNET_GET_ADDRESS,
  })
  const address = response?.ok ? response.address : undefined

  if (!address) {
    return {
      ok: false,
      error: 'Could not retrieve localnet address',
      code: DappErrorCode.INTERNAL_ERROR,
      step: 'done',
    }
  }

  return { ok: true, account: { address } }
}

async function resolveZkLoginDappConnectAccount(
  jwt: Awaited<ReturnType<typeof getJwt>>,
): Promise<DappConnectAccountResult> {
  const accessToken = jwt?.access_token
  if (!accessToken) {
    return {
      ok: false,
      error: 'Authentication response missing account metadata.',
      code: DappErrorCode.NOT_LOGGED_IN,
      step: 'token_exchange',
    }
  }

  const zkLoginResponse = await fetchDappZkLoginAddress(accessToken)

  return parseDappZkLoginAccount(zkLoginResponse)
}

async function fetchDappZkLoginAddress(
  accessToken: string,
): Promise<ZkLoginAddressResult | null> {
  return getZkLoginAddress({
    jwt: accessToken,
  }).catch((error) => {
    log.error('Failed to resolve dApp account metadata', error)
    return null
  })
}

function parseDappZkLoginAccount(
  zkLoginResponse: ZkLoginAddressResult | null,
): DappConnectAccountResult {
  if (!zkLoginResponse) {
    return {
      ok: false,
      error: 'Could not resolve wallet account metadata.',
      code: DappErrorCode.INTERNAL_ERROR,
      step: 'zklogin_address',
    }
  }

  const { address, publicKey } = zkLoginResponse
  const account = buildDappAccountMetadata(address, publicKey)
  if (!account) {
    return {
      ok: false,
      error: 'Could not resolve wallet account metadata.',
      code: DappErrorCode.INTERNAL_ERROR,
      step: 'zklogin_address',
    }
  }

  return { ok: true, account }
}

function buildDappAccountMetadata(
  address?: string,
  publicKey?: string,
): DappAccountMetadata | null {
  if (!address || !publicKey) return null

  return { address, publicKey }
}

// What the site is told, and what is recorded, for each unapproved answer.
const CONNECT_REFUSALS = {
  rejected: {
    code: DappErrorCode.USER_REJECTED,
    message: 'Connection request was rejected.',
    outcome: 'rejected',
  },
  busy: {
    code: DappErrorCode.BUSY,
    message: APPROVAL_ALREADY_OPEN_ERROR,
    outcome: 'error',
  },
  failed: {
    code: DappErrorCode.INTERNAL_ERROR,
    message: 'Could not open the connection approval. Please try again.',
    outcome: 'error',
  },
  timeout: {
    code: DappErrorCode.TIMEOUT,
    message: 'Connection request timed out.',
    outcome: 'abandoned',
  },
} as const satisfies Record<
  Exclude<ConnectAnswer, 'approved'>,
  { code: DappErrorCode; message: string; outcome: string }
>

// Asks the user to approve the site. Resolves false, after telling the site
// why, when the site was not approved.
async function approveConnect(
  target: TabDocument,
  ids: string[],
  dappContext: DappRequestContext,
  chain: ReturnType<typeof getCurrentChain>,
): Promise<boolean> {
  const answer = await requestConnectApproval(dappContext, chain)
  if (answer === 'approved') return true
  const refusal = CONNECT_REFUSALS[answer]
  recordSignOutcome('connect', refusal.outcome)
  sendAuthErrorToTabIds(target, ids, refusal.code, refusal.message)
  return false
}

// Returns the login step that failed when the account lookup failed and an
// error was sent, 'rejected' when the connection was not approved, or null.
async function completeDappConnect({
  target,
  ids,
  jwt,
  chain,
  dappContext,
  silent = false,
}: DappConnectCompletionOptions): Promise<LoginStep | 'rejected' | null> {
  // A site not yet connected on this chain needs the user's approval before it
  // is granted or told anything about the account. A silent connect never
  // asks: it is declined below.
  const returning = await hasDappPermission(dappContext.origin, chain)
  const approve = () => approveConnect(target, ids, dappContext, chain)
  if (!silent && !returning && !(await approve())) return 'rejected'

  const result = await resolveDappConnectAccount(jwt, chain)
  if (!result.ok) {
    if (!silent) recordSignOutcome('connect', 'error')
    sendAuthErrorToTabIds(target, ids, result.code, result.error)
    return result.step
  }

  // A silent connect never grants. It re-checks the permission after the
  // account lookup, so a disconnect made meanwhile is not undone.
  if (silent) {
    if (!(await hasDappPermission(dappContext.origin, chain))) {
      declineSilentConnect(
        target,
        ids,
        dappContext,
        DappErrorCode.NOT_CONNECTED,
        'site not connected',
      )
      return null
    }
  } else {
    // A site disconnected during the account lookup is asked again.
    if (
      returning &&
      !(await hasDappPermission(dappContext.origin, chain)) &&
      !(await approve())
    ) {
      return 'rejected'
    }
    await grantDappPermission(dappContext, chain)
    recordSignOutcome('connect', 'approved')
    recordCount('vault_connect_requests_total', {
      origin: returning ? 'returning' : 'first_time',
    })
  }

  log.debug('Connect: sending auth_success with account metadata', {
    chain,
  })
  sendDappConnectSuccessToTab(target, ids, {
    chain,
    address: result.account.address,
    publicKey: result.account.publicKey,
  })
  return null
}

// If the tab already has a valid JWT, sends auth_success immediately without
// going through the OAuth flow. Returns true if handled (caller should return).
async function checkExistingAuth(
  { id, additionalIds, target, dappContext, silent }: DappConnectRequest,
  chain: ReturnType<typeof getCurrentChain>,
): Promise<boolean> {
  const existingJwt = await getJwt()
  if (!existingJwt?.id_token) return false

  log.debug('Connect: already connected, sending auth_success without OIDC')
  await completeDappConnect({
    target,
    ids: [id, ...additionalIds],
    jwt: existingJwt,
    chain,
    dappContext,
    silent,
  })
  return true
}

// Returns the zkLogin nonce for the chain: the stored one while it is unexpired
// and bound to the keeper's key, otherwise a fresh one. Returns null (and sends
// an error to the tab) if the chain isn't zkLogin-capable or if initialization
// fails.
async function ensureNonce(
  chain: ReturnType<typeof getCurrentChain>,
  id: string,
  target: TabDocument,
  keeperPublicKeyBytes: number[] | undefined,
): Promise<string | null> {
  if (!isZkLoginSuiChain(chain)) return null

  const reusable = reusableStoredNonce(chain, keeperPublicKeyBytes)
  if (reusable) return reusable

  try {
    await useDeviceStore.getState().initializeForChain(chain)
  } catch (error) {
    log.error('Failed to initialize device data for chain', { chain, error })
    sendAuthErrorToTab(
      target,
      id,
      DappErrorCode.INTERNAL_ERROR,
      'Could not prepare sign-in. Please try again.',
    )
    return null
  }
  const nonce = useDeviceStore.getState().networkData[chain]?.nonce
  if (!nonce) {
    sendAuthErrorToTab(
      target,
      id,
      DappErrorCode.INTERNAL_ERROR,
      'Could not prepare sign-in. Please try again.',
    )
    return null
  }
  return nonce
}

// Processes the redirect URL from browser.identity.launchWebAuthFlow: exchanges
// the auth code for a JWT, stores it, and sends auth_success to the originating tab.
// `error` carries a launchWebAuthFlow rejection (user-cancel, no redirect).
async function handleOAuthCallback(
  responseUrl: string | undefined,
  ctx: OAuthCallbackContext,
  error?: unknown,
): Promise<void> {
  const {
    id,
    additionalIds,
    chain,
    chromeRedirectUri,
    tenant,
    codeVerifier,
    state,
    nonce,
    target,
    dappContext,
    startedAt,
  } = ctx
  // The success path notifies the dApp via the tab; every failure path must do
  // the same, or the dApp's connect request hangs until it times out.
  const ids = [id, ...additionalIds]

  if (!responseUrl) {
    log.error('Auth flow returned no response', error)
    const cancelled = isAuthFlowCancelled(error)
    recordSignOutcome('connect', cancelled ? 'rejected' : 'error')
    recordLoginFailure('dapp_connect', 'idp', cancelled ? 'cancel' : 'error')
    sendAuthErrorToTabIds(
      target,
      ids,
      cancelled ? DappErrorCode.USER_REJECTED : DappErrorCode.INTERNAL_ERROR,
      (error instanceof Error ? error.message : undefined) ??
        'Sign-in did not complete. Please try again.',
    )
    return
  }

  if (extractState(responseUrl) !== state) {
    recordSignOutcome('connect', 'error')
    recordLoginFailure('dapp_connect', 'idp', 'error')
    sendAuthErrorToTabIds(
      target,
      ids,
      DappErrorCode.INTERNAL_ERROR,
      'Invalid OAuth response (state mismatch)',
    )
    return
  }

  const authCode = extractAuthCode(responseUrl)
  if (!authCode) {
    const denied = isAuthAccessDenied(responseUrl)
    recordSignOutcome('connect', denied ? 'rejected' : 'error')
    recordLoginFailure('dapp_connect', 'idp', denied ? 'cancel' : 'error')
    sendAuthErrorToTabIds(
      target,
      ids,
      denied ? DappErrorCode.USER_REJECTED : DappErrorCode.INTERNAL_ERROR,
      'Authorization code not found in response.',
    )
    return
  }

  log.debug('Auth code received')

  try {
    const jwtResponse = await exchangeCodeForToken(
      authCode,
      chromeRedirectUri,
      tenant,
      { codeVerifier, nonce },
    )
    await resetZkLoginStateUnlessSameAccount(jwtResponse.id_token)
    await storeJwt(jwtResponse)

    const outcome = await completeDappConnect({
      target,
      ids,
      jwt: jwtResponse,
      chain,
      dappContext,
    })
    if (outcome === 'rejected') {
      recordLoginFailure('dapp_connect', 'done', 'cancel')
    } else if (outcome) {
      recordLoginFailure('dapp_connect', outcome, 'error')
    } else {
      recordLoginSuccess('dapp_connect', startedAt)
    }
  } catch (error) {
    log.error('Token exchange failed', error)
    recordSignOutcome('connect', 'error')
    recordLoginFailure('dapp_connect', loginStepOf(error, 'done'), 'error')
    sendAuthErrorToTabIds(
      target,
      ids,
      DappErrorCode.INTERNAL_ERROR,
      toErrorMessage(error, 'Sign-in failed. Please try again.'),
    )
  }
}

// Binds a connect message to the page document that sent it, then runs the connect.
export async function handleDappLogin(
  message: MessageWithId,
  sender: Browser.runtime.MessageSender,
  _sendResponse: (response?: unknown) => void,
  tabId?: number,
): Promise<void> {
  const id = ensureMessageId(message)
  if (typeof tabId !== 'number') return

  // Without a documentId no reply can be bound to the sender, so none is sent;
  // the page's own connect timeout settles the request.
  const { documentId } = sender
  if (!documentId) {
    log.warn('Dropping connect without a sender documentId', { tabId })
    return
  }
  const target = { tabId, documentId }

  const dappContext = getDappRequestContext(sender)
  if (!dappContext) {
    sendAuthErrorToTab(
      target,
      id,
      DappErrorCode.INVALID_REQUEST,
      'Connect requests must come from a valid web page origin.',
    )
    return
  }

  await connectDapp({
    id,
    additionalIds: [],
    target,
    dappContext,
    silent: message.silent === true,
  })
}

// Waits for the keeper and syncs its public key into deviceStore. Not ready
// (after replying to the tab) when the vault isn't ready to connect.
async function prepareVaultForConnect(
  request: DappConnectRequest,
  chain: ReturnType<typeof getCurrentChain>,
): Promise<KeeperReadyResult> {
  const { id, target } = request
  const keeperResult = await ensureKeeperReady(
    request,
    chain,
    checkHasDeviceData(),
  )
  if (!keeperResult.ready) return keeperResult

  if (!(await syncPublicKeyFromKeeper(keeperResult.publicKeyBytes, id, target)))
    return { ready: false }

  if (
    !useDeviceStore.getState().ephemeralPublicKey &&
    !isLocalnetChain(chain)
  ) {
    log.error('Keeper is unlocked but no public key bytes available', { chain })
    sendAuthErrorToTab(
      target,
      id,
      DappErrorCode.VAULT_LOCKED,
      'Vault state is inconsistent. Please unlock the vault again.',
    )
    return { ready: false }
  }
  return keeperResult
}

// Starts the OAuth flow; the callback replies to the tab.
async function launchOAuthConnect(
  { id, additionalIds, target, dappContext }: DappConnectRequest,
  chain: ReturnType<typeof getCurrentChain>,
  tenant: TenantId,
  keeperPublicKeyBytes: number[] | undefined,
): Promise<void> {
  const nonce = await ensureNonce(chain, id, target, keeperPublicKeyBytes)
  if (!nonce) return

  const chromeRedirectUri = browser.identity.getRedirectURL()
  const { authUrl, codeVerifier, state } = await getAuthRequest({
    tenantId: tenant,
    nonce,
  })
  const ctx: OAuthCallbackContext = {
    id,
    additionalIds,
    chain,
    chromeRedirectUri,
    tenant,
    codeVerifier,
    state,
    nonce,
    target,
    dappContext,
    startedAt: Date.now(),
  }
  void browser.identity
    .launchWebAuthFlow({ url: authUrl.toString(), interactive: true })
    .then((responseUrl) => handleOAuthCallback(responseUrl, ctx))
    .catch((error) => handleOAuthCallback(undefined, ctx, error))
}

// Runs a dapp connect: waits for the vault, then replies from the existing
// session or the OAuth flow. Every reply goes only to the request's document.
// A silent connect only replies from the existing session for an origin already
// permitted on the current chain, and is declined otherwise.
export async function connectDapp(request: DappConnectRequest): Promise<void> {
  const { id, target, dappContext, silent = false } = request
  const tenant = useContextStore.getState().tenantId
  const chain = getCurrentChain()

  if (silent && !(await hasDappPermission(dappContext.origin, chain))) {
    declineSilentConnect(
      target,
      [id],
      dappContext,
      DappErrorCode.NOT_CONNECTED,
      'site not connected',
    )
    return
  }

  // The vault may have been set up or unlocked in the popup since this worker
  // last read the device store (a resumed connect always has).
  await refreshDeviceStoreFromStorage()
  const vault = await prepareVaultForConnect(request, chain)
  if (!vault.ready) return

  if (await checkExistingAuth(request, chain)) return

  if (silent) {
    declineSilentConnect(
      target,
      [id],
      dappContext,
      DappErrorCode.NOT_LOGGED_IN,
      'not signed in',
    )
    return
  }

  await launchOAuthConnect(request, chain, tenant, vault.publicKeyBytes)
}
