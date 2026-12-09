import { TENANT_CONFIG, TenantId } from '@evefrontier/wallet-core/tenant'
import { describe, expect, it } from 'vitest'
import type { TenantConfig } from '#/types'
import { TENANT_KEYS } from '#/utils/constants'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const TIER_HOSTS: Record<
  TenantConfig['tier'],
  Pick<TenantConfig, 'serverUrl' | 'webOrigin'>
> = {
  live: {
    serverUrl: 'https://auth.evefrontier.com',
    webOrigin: 'https://evevault.evefrontier.com',
  },
  ptu: {
    serverUrl: 'https://ptu.auth.evefrontier.com',
    webOrigin: 'https://ptu.evevault.evefrontier.com',
  },
  uat: {
    serverUrl: 'https://test.auth.evefrontier.com',
    webOrigin: 'https://uat.evevault.evefrontier.com',
  },
  test: {
    serverUrl: 'https://test.auth.evefrontier.com',
    webOrigin: 'https://test.evevault.evefrontier.com',
  },
}

const PUBLIC_TENANTS = [TenantId.STILLNESS, TenantId.LIMINALITY]

const entries = Object.entries(TENANT_KEYS) as [TenantId, TenantConfig][]

describe('TENANT_KEYS', () => {
  it('has exactly the wallet-core tenants', () => {
    expect(Object.keys(TENANT_KEYS).sort()).toEqual(
      Object.values(TenantId).sort(),
    )
  })

  it.each(entries)("%s uses wallet-core's world tier", (id, config) => {
    expect(config.tier).toBe(TENANT_CONFIG[id].worldTier)
  })

  it.each(
    entries,
  )("%s uses its tier's auth server and web origin", (_, config) => {
    expect(config).toMatchObject(TIER_HOSTS[config.tier])
  })

  it('has stillness as the only live tenant', () => {
    expect(
      entries.filter(([, c]) => c.tier === 'live').map(([id]) => id),
    ).toEqual([TenantId.STILLNESS])
  })

  it('marks every tenant dev-only except stillness and liminality', () => {
    for (const [id, config] of entries) {
      expect({ id, isDev: config.isDev === true }).toEqual({
        id,
        isDev: !PUBLIC_TENANTS.includes(id),
      })
    }
  })

  it('has a unique UUID client id per tenant', () => {
    const ids = entries.map(([, c]) => c.clientId)
    for (const id of ids) expect(id).toMatch(UUID)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
