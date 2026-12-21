import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkWebDappPermission, grantWebDappPermission } from '../permissions'

const ACCOUNT = `0x${'a'.repeat(64)}`
const OTHER_ACCOUNT = `0x${'b'.repeat(64)}`

const stored = (account = ACCOUNT) =>
  JSON.parse(localStorage.getItem(`dappPermissions:${account}`) ?? '{}')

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

    await grantWebDappPermission(
      ACCOUNT,
      { origin: 'https://a.example' },
      'sui:testnet',
    )

    expect(request).toHaveBeenCalledWith(
      'evevault:dapp-permissions',
      expect.any(Function),
    )
    expect(stored()['https://a.example'].chains).toEqual(['sui:testnet'])
  })

  it('keeps every site when several are granted', async () => {
    await Promise.all([
      grantWebDappPermission(
        ACCOUNT,
        { origin: 'https://a.example' },
        'sui:testnet',
      ),
      grantWebDappPermission(
        ACCOUNT,
        { origin: 'https://b.example' },
        'sui:testnet',
      ),
    ])

    expect(Object.keys(stored()).sort()).toEqual([
      'https://a.example',
      'https://b.example',
    ])
    expect(
      checkWebDappPermission(
        ACCOUNT,
        { origin: 'https://b.example' },
        'sui:testnet',
      ).allowed,
    ).toBe(true)
  })

  it('reads unreadable saved data as no permissions', () => {
    localStorage.setItem(`dappPermissions:${ACCOUNT}`, '{not json')

    expect(
      checkWebDappPermission(
        ACCOUNT,
        { origin: 'https://a.example' },
        'sui:testnet',
      ),
    ).toMatchObject({ allowed: false, code: 'not_connected' })
  })

  it('keeps the sites of each account apart', async () => {
    await grantWebDappPermission(
      ACCOUNT,
      { origin: 'https://a.example' },
      'sui:testnet',
    )

    expect(
      checkWebDappPermission(
        OTHER_ACCOUNT,
        { origin: 'https://a.example' },
        'sui:testnet',
      ),
    ).toMatchObject({ allowed: false, code: 'not_connected' })
    expect(stored(OTHER_ACCOUNT)).toEqual({})
  })

  it('finds an account however its address is written', async () => {
    await grantWebDappPermission(
      '0x' + 'A'.repeat(64),
      { origin: 'https://a.example' },
      'sui:testnet',
    )

    expect(
      checkWebDappPermission(
        ACCOUNT,
        { origin: 'https://a.example' },
        'sui:testnet',
      ).allowed,
    ).toBe(true)
  })
})
