import { getApiContext as resolveApiContext } from '@evefrontier/wallet-core/jwt'

/** Gateway host pattern; `{tier}` is filled in from the token's resolved tier. */
const API_HOST_TEMPLATE = 'api.{tier}.pub.evefrontier.com'

/** Eve Frontier API base URL for a tier. */
export function apiBaseUrlForTier(tier: string): string {
  return `https://${API_HOST_TEMPLATE.replace('{tier}', tier)}`
}

/** Derives the Eve Frontier API base URL and tenant from a JWT id_token. */
export function getApiContext(token: string) {
  return resolveApiContext(token, { apiHostTemplate: API_HOST_TEMPLATE })
}

/**
 * Opens (or keeps warm) a connection to the tier's API host without sending a
 * token, so the first authenticated call after login skips TCP and TLS setup
 * (three round trips to the API origin while it negotiates TLS 1.2). The
 * response is ignored.
 */
export function warmApiConnection(tier: string): void {
  if (typeof fetch !== 'function') return
  void fetch(`${apiBaseUrlForTier(tier)}/auth/zklogin`, {
    method: 'HEAD',
    cache: 'no-store',
  }).catch(() => {})
}
