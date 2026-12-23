import { DappErrorCode, type DappRequestContext } from '@evevault/shared/types'
import { parsePageUrl } from '@evevault/shared/utils'
import { fromBase64 } from '@mysten/sui/utils'
import { SUI_CHAINS, type SuiChain } from '@mysten/wallet-standard'
import { WalletPostMessageChannel } from '@mysten/window-wallet-core'

// The encoded request, kept for this tab so it survives a login redirect,
// which drops the URL hash.
export const DAPP_REQUEST_STORAGE_KEY = 'evevault:dapp-request'

type ReplyPayload = Parameters<WalletPostMessageChannel['sendMessage']>[0]

export type DappRequestPlan =
  | { kind: 'reject'; code: DappErrorCode; message: string }
  | { kind: 'connect'; dapp: DappRequestContext }
  | {
      kind: 'sign-personal-message'
      dapp: DappRequestContext
      chain: SuiChain
      address: string
      message: Uint8Array
    }
  | {
      kind: 'sign-transaction' | 'sign-and-execute-transaction'
      dapp: DappRequestContext
      chain: SuiChain
      address: string
      /** The transaction as the site serialized it, still to be parsed. */
      transaction: string
    }

export type LoadedDappRequest =
  | { ok: true; channel: WalletPostMessageChannel; plan: DappRequestPlan }
  | { ok: false; error: string }

const replied = new WeakSet<WalletPostMessageChannel>()

function isSuiChain(value: string): value is SuiChain {
  return SUI_CHAINS.includes(value as SuiChain)
}

function decodeMessage(message: string): Uint8Array | null {
  try {
    return fromBase64(message)
  } catch {
    return null
  }
}

function planRequest(
  request: ReturnType<WalletPostMessageChannel['getRequestData']>,
  dapp: DappRequestContext,
): DappRequestPlan {
  const { payload } = request
  if (payload.type === 'connect') return { kind: 'connect', dapp }

  if (
    payload.type === 'sign-transaction' ||
    payload.type === 'sign-and-execute-transaction'
  ) {
    if (!isSuiChain(payload.chain) || !payload.transaction) {
      return {
        kind: 'reject',
        code: DappErrorCode.INVALID_REQUEST,
        message: 'The transaction request is malformed.',
      }
    }
    return {
      kind: payload.type,
      dapp,
      chain: payload.chain,
      address: payload.address,
      transaction: payload.transaction,
    }
  }

  const message = decodeMessage(payload.message)
  if (!isSuiChain(payload.chain) || !message) {
    return {
      kind: 'reject',
      code: DappErrorCode.INVALID_REQUEST,
      message: 'The signing request is malformed.',
    }
  }

  // Whether the site is connected depends on the account, which is only
  // known after login: the sign screen checks it.
  return {
    kind: 'sign-personal-message',
    dapp,
    chain: payload.chain,
    address: payload.address,
    message,
  }
}

/**
 * Reads the request a site sent this popup: from the URL hash, or from this
 * tab's session after a login redirect. A request that fails here gets no
 * reply, since there is no site that can safely receive one.
 */
export function loadDappRequest(): LoadedDappRequest {
  const hash = window.location.hash.slice(1)
  if (hash) sessionStorage.setItem(DAPP_REQUEST_STORAGE_KEY, hash)
  const encoded = hash || sessionStorage.getItem(DAPP_REQUEST_STORAGE_KEY)
  if (!encoded) {
    return { ok: false, error: 'There is no request from a site to approve.' }
  }

  // A request that can't be handled now never can be, so forget it.
  const loaded = readRequest(encoded)
  if (!loaded.ok) sessionStorage.removeItem(DAPP_REQUEST_STORAGE_KEY)
  return loaded
}

function readRequest(encoded: string): LoadedDappRequest {
  if (!window.opener) {
    return {
      ok: false,
      error:
        'The site that sent this request can no longer be reached. Close this window and try again from the site.',
    }
  }

  let channel: WalletPostMessageChannel
  try {
    channel = WalletPostMessageChannel.fromUrlHash(encoded)
  } catch {
    return { ok: false, error: 'This request could not be read.' }
  }

  const request = channel.getRequestData()
  const appUrl = parsePageUrl(request.appUrl)
  if (!appUrl) {
    return {
      ok: false,
      error: 'EVE Vault only accepts requests from http and https sites.',
    }
  }

  const dapp: DappRequestContext = {
    origin: appUrl.origin,
    url: appUrl.href,
    ...(request.appName && { title: request.appName }),
  }
  return { ok: true, channel, plan: planRequest(request, dapp) }
}

/** Sends the one reply this request allows, to the site that sent it, and closes the popup. */
export function replyAndClose(
  channel: WalletPostMessageChannel,
  payload: ReplyPayload,
): void {
  if (replied.has(channel)) return
  replied.add(channel)
  sessionStorage.removeItem(DAPP_REQUEST_STORAGE_KEY)
  channel.close(payload)
}

/** Refuses the request. The reason starts with the error code. */
export function rejectRequest(
  channel: WalletPostMessageChannel,
  code: DappErrorCode,
  message: string,
): void {
  replyAndClose(channel, { type: 'reject', reason: `${code}: ${message}` })
}
