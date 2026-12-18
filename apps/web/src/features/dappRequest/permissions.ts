import type { DappRequestContext } from '@evevault/shared/types'
import {
  checkDappPermission,
  DAPP_PERMISSIONS_STORAGE_KEY,
  type DappPermissionResult,
  type DappPermissionStore,
  grantPermission,
  sanitizePermissionStore,
} from '@evevault/shared/utils'
import type { SuiChain } from '@mysten/wallet-standard'

// The sites connected through the popup, kept in this browser's localStorage
// in the same shape as the extension's store.
function readPermissions(): DappPermissionStore {
  try {
    const stored = localStorage.getItem(DAPP_PERMISSIONS_STORAGE_KEY)
    return sanitizePermissionStore(stored ? JSON.parse(stored) : null)
  } catch {
    return {}
  }
}

export function grantWebDappPermission(
  context: DappRequestContext,
  chain: SuiChain,
): DappRequestContext {
  const granted = grantPermission(readPermissions(), context, chain, Date.now())
  localStorage.setItem(
    DAPP_PERMISSIONS_STORAGE_KEY,
    JSON.stringify(granted.store),
  )
  return granted.context
}

export function checkWebDappPermission(
  context: DappRequestContext,
  chain: SuiChain,
): DappPermissionResult {
  return checkDappPermission(readPermissions(), context, chain)
}
