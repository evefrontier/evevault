import { getTelemetryRequestHeaders } from '#/telemetry/context'
import { timedFetch } from '#/telemetry/dependency'
import type { JwtResponse, OAuthTokenResponse } from '#/types/authTypes'
import { getApiContext } from './getApiContext'

export const vendJwt = async (
  token: OAuthTokenResponse['id_token'],
  deviceParams: {
    nonce: string
  },
): Promise<JwtResponse['id_token']> => {
  const { apiBaseUrl, tenant } = getApiContext(token)
  const vendUrl = `${apiBaseUrl}/auth/zklogin/vend-jwt`

  const requestBody: Record<string, unknown> = {
    nonce: deviceParams.nonce,
  }

  const response = await timedFetch('vault_api', vendUrl, {
    method: 'POST',
    headers: {
      ...getTelemetryRequestHeaders(),
      'X-Tenant': tenant,
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    body: JSON.stringify(requestBody),
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`JWT vend failed: ${errorText}`)
  }

  const result = await response.json()

  if (!result.token || typeof result.token !== 'string') {
    throw new Error('JWT vend failed: no token in response')
  }

  return result.token as JwtResponse['id_token']
}
