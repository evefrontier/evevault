import { SUI_DEVNET_CHAIN, SUI_TESTNET_CHAIN } from '@mysten/wallet-standard'
import { describe, expect, it } from 'vitest'
import { DappErrorCode } from '#/types'
import {
  checkDappPermission,
  connectedSites,
  type DappPermissionRecord,
  type DappPermissionStore,
  grantPermission,
  parsePageUrl,
  revokePermissions,
  sanitizePermissionStore,
} from '#/utils/dappPermissions'

const ORIGIN = 'https://dapp.example'

const record = (
  overrides: Partial<DappPermissionRecord> = {},
): DappPermissionRecord => ({
  origin: ORIGIN,
  chains: [SUI_TESTNET_CHAIN],
  connectedAt: 100,
  updatedAt: 200,
  ...overrides,
})

describe('parsePageUrl', () => {
  it('accepts http and https pages', () => {
    expect(parsePageUrl('https://dapp.example/app')?.origin).toBe(ORIGIN)
    expect(parsePageUrl('http://localhost:3000/')?.origin).toBe(
      'http://localhost:3000',
    )
  })

  it('refuses other schemes, opaque origins and non-URLs', () => {
    expect(parsePageUrl('javascript:alert(1)')).toBeNull()
    expect(parsePageUrl('data:text/html,hi')).toBeNull()
    expect(parsePageUrl('chrome-extension://abc/popup.html')).toBeNull()
    expect(parsePageUrl('not a url')).toBeNull()
    expect(parsePageUrl(undefined)).toBeNull()
  })
})

describe('sanitizePermissionStore', () => {
  it('keeps valid records and drops malformed ones', () => {
    const store = sanitizePermissionStore({
      [ORIGIN]: record({ title: 'Dapp', favIconUrl: '' }),
      'https://mismatch.example': record(),
      'https://bad-chain.example': {
        origin: 'https://bad-chain.example',
        chains: ['sui:moon'],
        connectedAt: 100,
        updatedAt: 200,
      },
      'https://no-dates.example': { origin: 'https://no-dates.example' },
    })

    expect(store).toEqual({ [ORIGIN]: record({ title: 'Dapp' }) })
  })

  it('reads anything that is not an object as an empty store', () => {
    expect(sanitizePermissionStore(undefined)).toEqual({})
    expect(sanitizePermissionStore('x')).toEqual({})
  })
})

describe('grantPermission', () => {
  it('adds a chain and keeps the first connect time', () => {
    const { store, context } = grantPermission(
      { [ORIGIN]: record() },
      { origin: ORIGIN, title: 'Dapp' },
      SUI_DEVNET_CHAIN,
      300,
    )

    expect(store[ORIGIN]).toEqual(
      record({
        chains: [SUI_TESTNET_CHAIN, SUI_DEVNET_CHAIN],
        updatedAt: 300,
        title: 'Dapp',
      }),
    )
    expect(context).toEqual({ origin: ORIGIN, connectedAt: 100, title: 'Dapp' })
  })

  it('creates a record for a new site without touching others', () => {
    const other = record({ origin: 'https://other.example' })
    const { store } = grantPermission(
      { 'https://other.example': other },
      { origin: ORIGIN },
      SUI_TESTNET_CHAIN,
      300,
    )

    expect(store).toEqual({
      'https://other.example': other,
      [ORIGIN]: record({ connectedAt: 300, updatedAt: 300 }),
    })
  })
})

describe('checkDappPermission', () => {
  const store: DappPermissionStore = { [ORIGIN]: record() }

  it('allows a site connected on the chain', () => {
    expect(
      checkDappPermission(store, { origin: ORIGIN }, SUI_TESTNET_CHAIN),
    ).toEqual({
      allowed: true,
      context: { origin: ORIGIN, connectedAt: 100 },
    })
  })

  it('refuses a site that is not connected', () => {
    expect(
      checkDappPermission(
        store,
        { origin: 'https://other.example' },
        SUI_TESTNET_CHAIN,
      ),
    ).toMatchObject({ allowed: false, code: DappErrorCode.NOT_CONNECTED })
  })

  it('refuses a site connected only on another chain', () => {
    expect(
      checkDappPermission(store, { origin: ORIGIN }, SUI_DEVNET_CHAIN),
    ).toMatchObject({ allowed: false, code: DappErrorCode.WRONG_NETWORK })
  })
})

describe('revokePermissions', () => {
  const store: DappPermissionStore = {
    [ORIGIN]: record(),
    'https://other.example': record({ origin: 'https://other.example' }),
  }

  it('removes the named origins that were connected', () => {
    expect(revokePermissions(store, [ORIGIN, 'https://never.example'])).toEqual(
      {
        store: { 'https://other.example': store['https://other.example'] },
        revoked: [ORIGIN],
      },
    )
  })

  it('removes every origin when none are named', () => {
    expect(revokePermissions(store)).toEqual({
      store: {},
      revoked: [ORIGIN, 'https://other.example'],
    })
  })
})

describe('connectedSites', () => {
  it('lists sites most recently connected first, with their chains', () => {
    const store: DappPermissionStore = {
      [ORIGIN]: record(),
      'https://newer.example': record({
        origin: 'https://newer.example',
        connectedAt: 150,
      }),
    }

    expect(connectedSites(store).map((site) => site.origin)).toEqual([
      'https://newer.example',
      ORIGIN,
    ])
    expect(connectedSites(store)[1]).toEqual({
      origin: ORIGIN,
      connectedAt: 100,
      chains: [SUI_TESTNET_CHAIN],
    })
  })
})
