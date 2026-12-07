// @vitest-environment node

import { SignJWT } from 'jose'
import { describe, expect, it } from 'vitest'
import { getApiContext } from '#/auth/getApiContext'

const HS256_SECRET = new TextEncoder().encode(
  'unit-test-hs256-secret-32-chars!!',
)

async function makeIdToken(claims: Record<string, unknown>): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(HS256_SECRET)
}

describe('getApiContext', () => {
  it('stillness: uses decoded.tier for pub host segment', async () => {
    const token = await makeIdToken({
      tenant: 'stillness',
      tier: 'live',
    })
    const { apiBaseUrl, tenant, claims } = getApiContext(token)
    expect(tenant).toBe('stillness')
    expect(claims.tier).toBe('live')
    expect(apiBaseUrl).toBe('https://api.live.pub.evefrontier.com')
  })

  it('stillness: defaults tier to live when tier claim is missing', async () => {
    const token = await makeIdToken({ tenant: 'stillness' })
    const { apiBaseUrl, tenant } = getApiContext(token)
    expect(tenant).toBe('stillness')
    expect(apiBaseUrl).toBe('https://api.live.pub.evefrontier.com')
  })

  it('utopia: defaults tier to uat when tier claim is missing', async () => {
    const token = await makeIdToken({ tenant: 'utopia' })
    const { apiBaseUrl, tenant } = getApiContext(token)
    expect(tenant).toBe('utopia')
    expect(apiBaseUrl).toBe('https://api.uat.pub.evefrontier.com')
  })

  it('utopia: rejects a tier claim other than uat', async () => {
    const token = await makeIdToken({ tenant: 'utopia', tier: 'live' })
    expect(() => getApiContext(token)).toThrow(/invalid tier/i)
  })

  it('test tenant: uses decoded.tier for .pub host segment', async () => {
    const token = await makeIdToken({
      tenant: 'tiaki',
      tier: 'dev',
    })
    const { apiBaseUrl, tenant } = getApiContext(token)
    expect(tenant).toBe('tiaki')
    expect(apiBaseUrl).toBe('https://api.dev.pub.evefrontier.com')
  })

  it('test tenant: defaults tier to test when tier claim is missing', async () => {
    const token = await makeIdToken({ tenant: 'tiaki' })
    const { apiBaseUrl, tenant } = getApiContext(token)
    expect(tenant).toBe('tiaki')
    expect(apiBaseUrl).toBe('https://api.test.pub.evefrontier.com')
  })

  it('rejects an unknown tenant', async () => {
    const token = await makeIdToken({ tenant: 'frontier', tier: 'test' })
    expect(() => getApiContext(token)).toThrow(/unknown tenant/i)
  })

  it('rejects a token without a tenant claim', async () => {
    const token = await makeIdToken({ tier: 'dev' })
    expect(() => getApiContext(token)).toThrow(/unknown tenant/i)
  })

  it('rejects a tier the tenant may not use', async () => {
    const token = await makeIdToken({ tenant: 'stillness', tier: 'dev' })
    expect(() => getApiContext(token)).toThrow(/invalid tier/i)
  })

  it('rejects a tier claim that injects a hostname', async () => {
    const token = await makeIdToken({
      tenant: 'tiaki',
      tier: 'evil.com/x',
    })
    expect(() => getApiContext(token)).toThrow(/invalid tier/i)
  })

  it('rejects a tier claim containing an "@" to smuggle a redirect target', async () => {
    const token = await makeIdToken({
      tenant: 'tiaki',
      tier: 'test@evil.com',
    })
    expect(() => getApiContext(token)).toThrow(/invalid tier/i)
  })

  it('rejects a tier claim with path traversal or scheme characters', async () => {
    const token = await makeIdToken({
      tenant: 'tiaki',
      tier: '../attacker',
    })
    expect(() => getApiContext(token)).toThrow(/invalid tier/i)
  })
})
