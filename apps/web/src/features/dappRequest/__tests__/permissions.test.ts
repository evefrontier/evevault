import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkWebDappPermission, grantWebDappPermission } from '../permissions'

const stored = () => JSON.parse(localStorage.getItem('dappPermissions') ?? '{}')

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('web dApp permissions', () => {
  it('grants under a Web Lock shared by every popup', async () => {
    const request = vi.fn((_name: string, callback: () => unknown) =>
      Promise.resolve(callback()),
    )
    vi.stubGlobal('navigator', { ...navigator, locks: { request } })

    await grantWebDappPermission({ origin: 'https://a.example' }, 'sui:testnet')

    expect(request).toHaveBeenCalledWith(
      'evevault:dapp-permissions',
      expect.any(Function),
    )
    expect(stored()['https://a.example'].chains).toEqual(['sui:testnet'])
  })

  it('keeps every site when several are granted', async () => {
    await Promise.all([
      grantWebDappPermission({ origin: 'https://a.example' }, 'sui:testnet'),
      grantWebDappPermission({ origin: 'https://b.example' }, 'sui:testnet'),
    ])

    expect(Object.keys(stored()).sort()).toEqual([
      'https://a.example',
      'https://b.example',
    ])
    expect(
      checkWebDappPermission({ origin: 'https://b.example' }, 'sui:testnet')
        .allowed,
    ).toBe(true)
  })

  it('reads unreadable saved data as no permissions', () => {
    localStorage.setItem('dappPermissions', '{not json')

    expect(
      checkWebDappPermission({ origin: 'https://a.example' }, 'sui:testnet'),
    ).toMatchObject({ allowed: false, code: 'not_connected' })
  })
})
