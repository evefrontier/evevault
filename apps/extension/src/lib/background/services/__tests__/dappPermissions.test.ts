import { DappErrorCode } from '@evevault/shared/types'
import { DAPP_PERMISSIONS_STORAGE_KEY } from '@evevault/shared/utils'
import { SUI_DEVNET_CHAIN, SUI_TESTNET_CHAIN } from '@mysten/wallet-standard'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'wxt/browser'
import {
  getDappRequestContext,
  grantDappPermission,
  hasDappPermission,
  listConnectedSites,
  requireDappPermission,
  revokeConnectedSites,
  revokeDappPermission,
} from '../dappPermissions'

describe('dappPermissions', () => {
  let storage: Record<string, unknown>

  beforeEach(() => {
    storage = {}
    vi.stubGlobal('browser', {
      storage: {
        local: {
          get: vi.fn(async (key: string | string[]) => {
            const keys = Array.isArray(key) ? key : [key]
            return Object.fromEntries(keys.map((item) => [item, storage[item]]))
          }),
          set: vi.fn(async (values: Record<string, unknown>) => {
            Object.assign(storage, values)
          }),
        },
      },
    } as unknown as typeof browser)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('extracts web origin context from the sender', () => {
    const context = getDappRequestContext({
      origin: 'https://app.example',
      url: 'https://app.example/dashboard?tab=wallet',
      tab: {
        title: 'Example App',
        favIconUrl: 'https://app.example/favicon.ico',
      },
    } as Browser.runtime.MessageSender)

    expect(context).toEqual({
      origin: 'https://app.example',
      url: 'https://app.example/dashboard?tab=wallet',
      title: 'Example App',
      favIconUrl: 'https://app.example/favicon.ico',
    })
  })

  it('rejects non-web senders', () => {
    const context = getDappRequestContext({
      origin: 'chrome-extension://extension-id',
      url: 'chrome-extension://extension-id/page.html',
    } as Browser.runtime.MessageSender)

    expect(context).toBeNull()
  })

  it('grants and requires a permission for the same origin and chain', async () => {
    const context = {
      origin: 'https://app.example',
      url: 'https://app.example/play',
    }

    await grantDappPermission(context, SUI_TESTNET_CHAIN)

    await expect(
      requireDappPermission(
        {
          origin: 'https://app.example',
          url: 'https://app.example/inventory',
        } as Browser.runtime.MessageSender,
        SUI_TESTNET_CHAIN,
      ),
    ).resolves.toMatchObject({
      allowed: true,
      context: {
        origin: 'https://app.example',
        url: 'https://app.example/inventory',
      },
    })

    expect(storage[DAPP_PERMISSIONS_STORAGE_KEY]).toMatchObject({
      'https://app.example': {
        origin: 'https://app.example',
        chains: [SUI_TESTNET_CHAIN],
      },
    })
  })

  it('reports a permission only for a granted origin and chain', async () => {
    await grantDappPermission(
      { origin: 'https://app.example' },
      SUI_TESTNET_CHAIN,
    )

    await expect(
      hasDappPermission('https://app.example', SUI_TESTNET_CHAIN),
    ).resolves.toBe(true)
    await expect(
      hasDappPermission('https://app.example', SUI_DEVNET_CHAIN),
    ).resolves.toBe(false)
    await expect(
      hasDappPermission('https://other.example', SUI_TESTNET_CHAIN),
    ).resolves.toBe(false)
  })

  it('reports permissions only after queued grants and revokes are written', async () => {
    const sender = {
      origin: 'https://app.example',
    } as Browser.runtime.MessageSender

    void grantDappPermission(
      { origin: 'https://app.example' },
      SUI_TESTNET_CHAIN,
    )
    await expect(
      hasDappPermission('https://app.example', SUI_TESTNET_CHAIN),
    ).resolves.toBe(true)

    void revokeDappPermission(sender)
    await expect(
      hasDappPermission('https://app.example', SUI_TESTNET_CHAIN),
    ).resolves.toBe(false)
    await expect(requireDappPermission(sender)).resolves.toMatchObject({
      allowed: false,
    })
  })

  it('merges chain grants without replacing the original connected time', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    await grantDappPermission(
      { origin: 'https://app.example' },
      SUI_TESTNET_CHAIN,
    )

    vi.setSystemTime(2000)
    await grantDappPermission(
      { origin: 'https://app.example' },
      SUI_DEVNET_CHAIN,
    )

    expect(storage[DAPP_PERMISSIONS_STORAGE_KEY]).toMatchObject({
      'https://app.example': {
        connectedAt: 1000,
        updatedAt: 2000,
        chains: [SUI_TESTNET_CHAIN, SUI_DEVNET_CHAIN],
      },
    })
  })

  it('preserves unrelated origins when revoking one permission', async () => {
    await grantDappPermission(
      { origin: 'https://app.example' },
      SUI_TESTNET_CHAIN,
    )
    await grantDappPermission(
      { origin: 'https://other.example' },
      SUI_DEVNET_CHAIN,
    )

    await revokeDappPermission({
      origin: 'https://app.example',
    } as Browser.runtime.MessageSender)

    expect(storage[DAPP_PERMISSIONS_STORAGE_KEY]).toMatchObject({
      'https://other.example': {
        origin: 'https://other.example',
        chains: [SUI_DEVNET_CHAIN],
      },
    })
    expect(
      (storage[DAPP_PERMISSIONS_STORAGE_KEY] as Record<string, unknown>)[
        'https://app.example'
      ],
    ).toBeUndefined()
  })

  it('cleans malformed entries when updating the permission store', async () => {
    storage[DAPP_PERMISSIONS_STORAGE_KEY] = {
      'https://broken.example': {
        origin: 'https://broken.example',
        chains: ['sui:testnet'],
      },
    }

    await grantDappPermission(
      { origin: 'https://app.example' },
      SUI_TESTNET_CHAIN,
    )

    expect(storage[DAPP_PERMISSIONS_STORAGE_KEY]).toMatchObject({
      'https://app.example': {
        origin: 'https://app.example',
        chains: [SUI_TESTNET_CHAIN],
      },
    })
    expect(
      (storage[DAPP_PERMISSIONS_STORAGE_KEY] as Record<string, unknown>)[
        'https://broken.example'
      ],
    ).toBeUndefined()
  })

  it('cleans entries with malformed chain values when updating the permission store', async () => {
    storage[DAPP_PERMISSIONS_STORAGE_KEY] = {
      'https://broken.example': {
        origin: 'https://broken.example',
        connectedAt: 1000,
        updatedAt: 1000,
        chains: ['', 'localnet', 'sui:unknown', 'sui:*', 'sui:testnet'],
      },
    }

    await grantDappPermission(
      { origin: 'https://app.example' },
      SUI_TESTNET_CHAIN,
    )

    expect(storage[DAPP_PERMISSIONS_STORAGE_KEY]).toMatchObject({
      'https://app.example': {
        origin: 'https://app.example',
        chains: [SUI_TESTNET_CHAIN],
      },
    })
    expect(
      (storage[DAPP_PERMISSIONS_STORAGE_KEY] as Record<string, unknown>)[
        'https://broken.example'
      ],
    ).toBeUndefined()
  })

  it('serializes concurrent grants so updates do not overwrite each other', async () => {
    await Promise.all([
      grantDappPermission({ origin: 'https://app.example' }, SUI_TESTNET_CHAIN),
      grantDappPermission(
        { origin: 'https://other.example' },
        SUI_DEVNET_CHAIN,
      ),
    ])

    expect(storage[DAPP_PERMISSIONS_STORAGE_KEY]).toMatchObject({
      'https://app.example': {
        origin: 'https://app.example',
        chains: [SUI_TESTNET_CHAIN],
      },
      'https://other.example': {
        origin: 'https://other.example',
        chains: [SUI_DEVNET_CHAIN],
      },
    })
  })

  it('denies an origin that has not connected', async () => {
    await expect(
      requireDappPermission({
        origin: 'https://unknown.example',
      } as Browser.runtime.MessageSender),
    ).resolves.toEqual({
      allowed: false,
      code: DappErrorCode.NOT_CONNECTED,
      context: { origin: 'https://unknown.example' },
      error: 'Connect this site to EVE Vault before requesting a signature.',
    })
  })

  it('denies a connected origin on a chain it has not connected to', async () => {
    await grantDappPermission(
      { origin: 'https://app.example' },
      SUI_TESTNET_CHAIN,
    )

    await expect(
      requireDappPermission(
        { origin: 'https://app.example' } as Browser.runtime.MessageSender,
        SUI_DEVNET_CHAIN,
      ),
    ).resolves.toEqual({
      allowed: false,
      code: DappErrorCode.WRONG_NETWORK,
      context: { origin: 'https://app.example' },
      error: 'Connect this site on the selected network before signing.',
    })
  })

  it('revokes a permission for the sender origin', async () => {
    await grantDappPermission(
      { origin: 'https://app.example' },
      SUI_TESTNET_CHAIN,
    )

    await expect(
      revokeDappPermission({
        origin: 'https://app.example',
      } as Browser.runtime.MessageSender),
    ).resolves.toEqual({
      ok: true,
      context: { origin: 'https://app.example' },
      hadPermission: true,
    })

    expect(storage[DAPP_PERMISSIONS_STORAGE_KEY]).toEqual({})
    await expect(
      requireDappPermission({
        origin: 'https://app.example',
      } as Browser.runtime.MessageSender),
    ).resolves.toMatchObject({
      allowed: false,
      error: 'Connect this site to EVE Vault before requesting a signature.',
    })
  })

  it('treats revocation without a stored permission as success', async () => {
    await expect(
      revokeDappPermission({
        origin: 'https://app.example',
      } as Browser.runtime.MessageSender),
    ).resolves.toEqual({
      ok: true,
      context: { origin: 'https://app.example' },
      hadPermission: false,
    })
  })

  it('rejects revocation from non-web senders', async () => {
    await expect(
      revokeDappPermission({
        origin: 'chrome-extension://extension-id',
      } as Browser.runtime.MessageSender),
    ).resolves.toEqual({
      ok: false,
      error: 'Disconnect requests must come from a valid web page origin.',
    })
  })

  describe('connected sites', () => {
    beforeEach(async () => {
      vi.useFakeTimers()
      vi.setSystemTime(1_000)
      await grantDappPermission(
        { origin: 'https://one.example', title: 'One' },
        SUI_TESTNET_CHAIN,
      )
      vi.setSystemTime(2_000)
      await grantDappPermission(
        { origin: 'https://two.example' },
        SUI_DEVNET_CHAIN,
      )
    })

    it('lists connected sites, most recently connected first', async () => {
      await expect(listConnectedSites()).resolves.toEqual([
        {
          origin: 'https://two.example',
          connectedAt: 2_000,
          chains: [SUI_DEVNET_CHAIN],
        },
        {
          origin: 'https://one.example',
          connectedAt: 1_000,
          title: 'One',
          chains: [SUI_TESTNET_CHAIN],
        },
      ])
    })

    it('revokes only the named origins that were connected', async () => {
      await expect(
        revokeConnectedSites(['https://one.example', 'https://none.example']),
      ).resolves.toEqual(['https://one.example'])

      expect(
        await hasDappPermission('https://one.example', SUI_TESTNET_CHAIN),
      ).toBe(false)
      expect(
        await hasDappPermission('https://two.example', SUI_DEVNET_CHAIN),
      ).toBe(true)
    })

    it('revokes every site when no origins are named', async () => {
      await expect(revokeConnectedSites()).resolves.toEqual([
        'https://one.example',
        'https://two.example',
      ])
      await expect(listConnectedSites()).resolves.toEqual([])
    })
  })
})
