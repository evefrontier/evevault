import { SUI_CHAINS, type SuiChain } from '@mysten/wallet-standard'
import { DappErrorCode, type DappRequestContext } from '#/types'
import { isRecord } from './predicates'

/**
 * The sites a player has connected, keyed by origin. Each app keeps the store
 * in its own storage; this module only reads and changes the store's value.
 */
export type DappPermissionRecord = DappRequestContext & {
  chains: SuiChain[]
  connectedAt: number
  updatedAt: number
}

export type DappPermissionStore = Record<string, DappPermissionRecord>

/** A site the user has connected, as listed in the vault. */
export type ConnectedSite = DappRequestContext & { chains: SuiChain[] }

export type DappPermissionResult =
  | { allowed: true; context: DappRequestContext }
  | {
      allowed: false
      error: string
      code: DappErrorCode
      context?: DappRequestContext
    }

const ALLOWED_PAGE_PROTOCOLS = new Set(['http:', 'https:'])

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** The URL of a web page that may connect: http or https, with a real origin. */
export function parsePageUrl(value: unknown): URL | null {
  if (typeof value !== 'string') return null

  try {
    const url = new URL(value)
    return ALLOWED_PAGE_PROTOCOLS.has(url.protocol) && url.origin !== 'null'
      ? url
      : null
  } catch {
    return null
  }
}

function isSuiChainValue(value: unknown): value is SuiChain {
  return typeof value === 'string' && SUI_CHAINS.includes(value as SuiChain)
}

function isSuiChainArray(value: unknown): value is SuiChain[] {
  return Array.isArray(value) && value.every(isSuiChainValue)
}

function toPermissionRecord(
  origin: string,
  value: unknown,
): DappPermissionRecord | null {
  if (!isRecord(value) || value.origin !== origin) return null
  if (
    typeof value.connectedAt !== 'number' ||
    typeof value.updatedAt !== 'number' ||
    !isSuiChainArray(value.chains)
  ) {
    return null
  }

  const url = stringOrUndefined(value.url)
  const title = stringOrUndefined(value.title)
  const favIconUrl = stringOrUndefined(value.favIconUrl)
  return {
    origin,
    chains: value.chains,
    connectedAt: value.connectedAt,
    updatedAt: value.updatedAt,
    ...(url && { url }),
    ...(title && { title }),
    ...(favIconUrl && { favIconUrl }),
  }
}

/** The stored value as a permission store, without malformed entries. */
export function sanitizePermissionStore(value: unknown): DappPermissionStore {
  if (!isRecord(value)) return {}

  const entries = Object.entries(value).flatMap(([origin, entry]) => {
    const record = toPermissionRecord(origin, entry)
    return record ? [[origin, record] as const] : []
  })

  return Object.fromEntries(entries)
}

function mergeChains(
  chains: SuiChain[] | undefined,
  chain: SuiChain,
): SuiChain[] {
  return Array.from(new Set([...(chains ?? []), chain]))
}

export function toRequestContext(
  record: DappPermissionRecord,
): DappRequestContext {
  return {
    origin: record.origin,
    connectedAt: record.connectedAt,
    ...(record.url && { url: record.url }),
    ...(record.title && { title: record.title }),
    ...(record.favIconUrl && { favIconUrl: record.favIconUrl }),
  }
}

/** The store with the site connected on `chain`, keeping its first connect time. */
export function grantPermission(
  store: DappPermissionStore,
  context: DappRequestContext,
  chain: SuiChain,
  now: number,
): { store: DappPermissionStore; context: DappRequestContext } {
  const existing = store[context.origin]
  const record: DappPermissionRecord = {
    origin: context.origin,
    connectedAt: existing?.connectedAt ?? now,
    updatedAt: now,
    chains: mergeChains(existing?.chains, chain),
    ...(context.url && { url: context.url }),
    ...(context.title && { title: context.title }),
    ...(context.favIconUrl && { favIconUrl: context.favIconUrl }),
  }

  return {
    store: { ...store, [context.origin]: record },
    context: toRequestContext(record),
  }
}

/** Whether the site may ask for a signature, on `chain` when one is given. */
export function checkDappPermission(
  store: DappPermissionStore,
  context: DappRequestContext,
  chain?: SuiChain,
): DappPermissionResult {
  const permission = store[context.origin]
  if (!permission) {
    return {
      allowed: false,
      context,
      code: DappErrorCode.NOT_CONNECTED,
      error: 'Connect this site to EVE Vault before requesting a signature.',
    }
  }

  if (chain && !permission.chains.includes(chain)) {
    return {
      allowed: false,
      context,
      code: DappErrorCode.WRONG_NETWORK,
      error: 'Connect this site on the selected network before signing.',
    }
  }

  return {
    allowed: true,
    context: toRequestContext({ ...permission, ...context }),
  }
}

/**
 * The store without each given origin, or without every origin when none are
 * given, and the origins that were connected.
 */
export function revokePermissions(
  store: DappPermissionStore,
  origins?: string[],
): { store: DappPermissionStore; revoked: string[] } {
  const revoked = (origins ?? Object.keys(store)).filter(
    (origin) => origin in store,
  )
  return {
    store: Object.fromEntries(
      Object.entries(store).filter(([origin]) => !revoked.includes(origin)),
    ),
    revoked,
  }
}

/** Every connected site, most recently connected first. */
export function connectedSites(store: DappPermissionStore): ConnectedSite[] {
  return Object.values(store)
    .sort((a, b) => b.connectedAt - a.connectedAt)
    .map((record) => ({ ...toRequestContext(record), chains: record.chains }))
}
