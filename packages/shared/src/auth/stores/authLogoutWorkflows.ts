import type { TenantId } from '@evefrontier/wallet-core/tenant'
import { clearZkLoginAddressCache } from '#/auth/getZkLoginAddress'
import { clearAllJwts } from '#/auth/storageService'
import { zkProofService } from '#/services/vaultService'
import { useDeviceStore } from '#/stores'
import { getCurrentTenantId } from '#/stores/tenantStore'
import { performFullCleanup } from '#/utils'
import { createLogger } from '#/utils/logger'
import { getTenantConfig } from '#/utils/tenantConfig'
import {
  getExtensionLogoutRedirectUri,
  launchExtensionLogout,
} from './authExtensionWorkflows'
import type { AuthSet, GetUserManagerInstance } from './authWorkflowUtils'

const log = createLogger()

export async function clearAuthSession(
  set: AuthSet,
  getUserManagerInstance: GetUserManagerInstance,
): Promise<void> {
  /*
   * Logout clears identity, cached JWTs, zkLogin address/proof data, and locks
   * device state. Device keys remain persisted; users can unlock again later.
   *
   * Every step runs even if an earlier one fails: a failed OIDC cleanup must
   * not leave the previous account's JWTs or ZK proofs behind for whoever logs
   * in next. The first failure is rethrown once all steps have run.
   */
  const steps: ReadonlyArray<readonly [string, () => unknown]> = [
    ['remove OIDC user', () => getUserManagerInstance().removeUser()],
    ['clean OIDC storage', () => performFullCleanup()],
    ['clear JWTs', () => clearAllJwts()],
    ['clear zkLogin address cache', () => clearZkLoginAddressCache()],
    ['clear user', () => set({ user: null })],
    ['clear ZK proofs', () => zkProofService.clear()],
    ['lock device', () => useDeviceStore.getState().lock()],
  ]
  let failed = false
  let firstError: unknown
  for (const [name, step] of steps) {
    try {
      await step()
    } catch (error) {
      log.error(`Logout step failed: ${name}`, error)
      if (!failed) firstError = error
      failed = true
    }
  }
  if (failed) throw firstError
}

function buildLogoutUrl(tenant: TenantId, redirectUri: string): string {
  // Construct directly to avoid relying on OIDC discovery during logout.
  const tenantConfig = getTenantConfig(tenant)
  const logoutUrl = new URL(
    `${tenantConfig.serverUrl.replace(/\/$/, '')}/oauth2/logout`,
  )
  logoutUrl.searchParams.set('client_id', tenantConfig.clientId)
  logoutUrl.searchParams.set('post_logout_redirect_uri', redirectUri)
  return logoutUrl.toString()
}

export function finishExtensionLogout(): void {
  const logoutUrl = buildLogoutUrl(
    getCurrentTenantId(),
    getExtensionLogoutRedirectUri(),
  )
  launchExtensionLogout(logoutUrl)
}
