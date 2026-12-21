import type { DappRequestContext } from '@evevault/shared/types'
import {
  checkDappPermission,
  type DappPermissionResult,
  type DappPermissionStore,
  grantPermission,
  sanitizePermissionStore,
  WEB_DAPP_PERMISSIONS_KEY_PREFIX,
} from '@evevault/shared/utils'
import { normalizeSuiAddress } from '@mysten/sui/utils'
import type { SuiChain } from '@mysten/wallet-standard'

// Each account's connected sites have their own localStorage key, so logging
// out or switching servers keeps them, and another account doesn't see them.
function storageKey(address: string): string {
  return `${WEB_DAPP_PERMISSIONS_KEY_PREFIX}${normalizeSuiAddress(address)}`
}

// The sites the account connected through the popup, in the same shape as the
// extension's store.
function readPermissions(address: string): DappPermissionStore {
  try {
    const stored = localStorage.getItem(storageKey(address))
    return sanitizePermissionStore(stored ? JSON.parse(stored) : null)
  } catch {
    return {}
  }
}

const PERMISSIONS_LOCK = 'evevault:dapp-permissions'

function grant(
  address: string,
  context: DappRequestContext,
  chain: SuiChain,
): DappRequestContext {
  const granted = grantPermission(
    readPermissions(address),
    context,
    chain,
    Date.now(),
  )
  localStorage.setItem(storageKey(address), JSON.stringify(granted.store))
  return granted.context
}

/**
 * Connects the site for the account on `chain`. Held under a Web Lock so popups approving at
 * the same time don't overwrite each other's grant.
 */
export async function grantWebDappPermission(
  address: string,
  context: DappRequestContext,
  chain: SuiChain,
): Promise<DappRequestContext> {
  if (!navigator.locks) return grant(address, context, chain)
  return navigator.locks.request(PERMISSIONS_LOCK, () =>
    grant(address, context, chain),
  )
}

export function checkWebDappPermission(
  address: string,
  context: DappRequestContext,
  chain: SuiChain,
): DappPermissionResult {
  return checkDappPermission(readPermissions(address), context, chain)
}
