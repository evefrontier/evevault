import { browser } from '@wxt-dev/browser'
import { getTelemetryRequestHeaders } from '#/telemetry/context'
import { timedFetch } from '#/telemetry/dependency'
import type { ZkLoginAddressData } from '#/types/zkLogin'
import { isExtension } from '#/utils/environment'
import { JWT_STORAGE_KEY } from '#/utils/storageKeys'
import { getApiContext } from './getApiContext'
import type { GetZkLoginAddressParams } from './types'
import { clearCachedZkLoginIdentities } from './zkLoginIdentityCache'

// Keyed by JWT: the token uniquely identifies the user/session the address
// is derived for.
const cache = new Map<string, ZkLoginAddressData>()

/**
 * Each extension context (popup, background worker, approval windows) holds
 * its own copy of this cache, salt included, and logout runs in only one of
 * them. Logout removes the JWTs from chrome.storage.session; whichever context
 * does that, every context drops its copy, so no address or salt outlives the
 * session it was fetched for.
 */
if (isExtension() && browser?.storage?.onChanged) {
  browser.storage.onChanged.addListener((changes, areaName) => {
    const change = changes[JWT_STORAGE_KEY]
    if (areaName === 'session' && change && change.newValue === undefined) {
      cache.clear()
    }
  })
}

/**
 * Clear the in-memory cache of zkLogin address lookups and the extension's
 * session-storage identity cache. Call on logout so a new login gets a fresh
 * API call.
 */
export function clearZkLoginAddressCache(): void {
  cache.clear()
  void clearCachedZkLoginIdentities()
}

export async function getZkLoginAddress(
  params: GetZkLoginAddressParams,
): Promise<ZkLoginAddressData> {
  const { jwt } = params

  const cached = cache.get(jwt)
  if (cached !== undefined) {
    return cached
  }

  const { apiBaseUrl, tenant } = getApiContext(jwt)

  const response = await timedFetch('vault_api', `${apiBaseUrl}/auth/zklogin`, {
    method: 'GET',
    headers: {
      ...getTelemetryRequestHeaders(),
      'X-Tenant': tenant,
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt}`,
    },
  })

  if (!response.ok) {
    // The endpoint returns errors in more than one shape (`{ error: string }`
    // for proxy/tenant failures, RFC-7807 `{ title, status, detail }` from the
    // handler). Surface the raw body so the real cause isn't masked by a
    // generic "no data" error downstream.
    const body = await response.text()
    throw new Error(
      `zkLogin address request failed (${response.status}): ${body}`,
    )
  }

  const responseJson = (await response.json()) as unknown as ZkLoginAddressData

  if (!responseJson.salt || !responseJson.address || !responseJson.publicKey) {
    throw new Error(
      `zkLogin address response missing salt/address/publicKey: ${JSON.stringify(responseJson)}`,
    )
  }

  cache.set(jwt, responseJson)

  return responseJson
}
