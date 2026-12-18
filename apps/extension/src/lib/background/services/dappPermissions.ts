import { DappErrorCode, type DappRequestContext } from '@evevault/shared/types'
import {
  type ConnectedSite,
  checkDappPermission,
  connectedSites,
  DAPP_PERMISSIONS_STORAGE_KEY,
  type DappPermissionResult,
  type DappPermissionStore,
  grantPermission,
  parsePageUrl,
  revokePermissions,
  sanitizePermissionStore,
} from '@evevault/shared/utils'
import type { SuiChain } from '@mysten/wallet-standard'
import { type Browser, browser } from 'wxt/browser'

export type { ConnectedSite, DappPermissionResult }

type PermissionStoreUpdate<T> = {
  store: DappPermissionStore
  result: T
}

export type DappPermissionRevocationResult =
  | { ok: true; context: DappRequestContext; hadPermission: boolean }
  | { ok: false; error: string }

let permissionStoreUpdateQueue: Promise<unknown> = Promise.resolve()

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function getSenderUrl(
  sender: Browser.runtime.MessageSender,
): string | undefined {
  return sender.url ?? sender.tab?.url
}

export function getDappRequestContext(
  sender: Browser.runtime.MessageSender,
): DappRequestContext | null {
  const originUrl =
    parsePageUrl(sender.origin) ??
    parsePageUrl(sender.url) ??
    parsePageUrl(sender.tab?.url)

  if (!originUrl) return null

  const senderUrl = parsePageUrl(getSenderUrl(sender))

  return {
    origin: originUrl.origin,
    ...(senderUrl && { url: senderUrl.href }),
    ...(stringOrUndefined(sender.tab?.title) && { title: sender.tab?.title }),
    ...(stringOrUndefined(sender.tab?.favIconUrl) && {
      favIconUrl: sender.tab?.favIconUrl,
    }),
  }
}

async function readPermissionStore(): Promise<DappPermissionStore> {
  const result = await browser.storage.local.get(DAPP_PERMISSIONS_STORAGE_KEY)
  return sanitizePermissionStore(result[DAPP_PERMISSIONS_STORAGE_KEY])
}

// Reads the store after every write queued before the call.
function readSettledPermissionStore(): Promise<DappPermissionStore> {
  return permissionStoreUpdateQueue.then(readPermissionStore)
}

async function updatePermissionStore<T>(
  update: (permissions: DappPermissionStore) => PermissionStoreUpdate<T>,
): Promise<T> {
  const nextUpdate = permissionStoreUpdateQueue.then(async () => {
    const permissions = await readPermissionStore()
    const { store, result } = update(permissions)
    await browser.storage.local.set({ [DAPP_PERMISSIONS_STORAGE_KEY]: store })
    return result
  })

  permissionStoreUpdateQueue = nextUpdate.catch(() => undefined)
  return nextUpdate
}

export async function grantDappPermission(
  context: DappRequestContext,
  chain: SuiChain,
): Promise<DappRequestContext> {
  return updatePermissionStore((permissions) => {
    const granted = grantPermission(permissions, context, chain, Date.now())
    return { store: granted.store, result: granted.context }
  })
}

export async function hasDappPermission(
  origin: string,
  chain: SuiChain,
): Promise<boolean> {
  const permissions = await readSettledPermissionStore()
  return permissions[origin]?.chains.includes(chain) ?? false
}

export async function requireDappPermission(
  sender: Browser.runtime.MessageSender,
  chain?: SuiChain,
): Promise<DappPermissionResult> {
  const context = getDappRequestContext(sender)
  if (!context) {
    return {
      allowed: false,
      code: DappErrorCode.INVALID_REQUEST,
      error: 'Signing requests must come from a valid web page origin.',
    }
  }

  return checkDappPermission(await readSettledPermissionStore(), context, chain)
}

export async function revokeDappPermission(
  sender: Browser.runtime.MessageSender,
): Promise<DappPermissionRevocationResult> {
  const context = getDappRequestContext(sender)
  if (!context) {
    return {
      ok: false,
      error: 'Disconnect requests must come from a valid web page origin.',
    }
  }

  return updatePermissionStore<DappPermissionRevocationResult>(
    (permissions) => {
      const { store, revoked } = revokePermissions(permissions, [
        context.origin,
      ])
      return {
        store,
        result: { ok: true, context, hadPermission: revoked.length > 0 },
      }
    },
  )
}

/** Every connected site, most recently connected first. */
export async function listConnectedSites(): Promise<ConnectedSite[]> {
  return connectedSites(await readSettledPermissionStore())
}

/**
 * Removes the stored permission of each given origin, or of every origin when
 * none are given. Returns the origins that were connected.
 */
export async function revokeConnectedSites(
  origins?: string[],
): Promise<string[]> {
  return updatePermissionStore((permissions) => {
    const { store, revoked } = revokePermissions(permissions, origins)
    return { store, result: revoked }
  })
}
