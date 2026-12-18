import { fromBase64 } from '@mysten/sui/utils'
import { decodeJwtSession, verifyJwtSession } from '@mysten/window-wallet-core'
import { afterEach, describe, expect, it } from 'vitest'
import { createSessionToken } from '../sessionToken'

const params = {
  address: '0xabc',
  publicKey: 'public-key',
  chain: 'sui:testnet',
  audience: 'https://dapp.example',
} as const

afterEach(() => localStorage.clear())

describe('createSessionToken', () => {
  it('names the account and chain, for the site that connected', async () => {
    const session = decodeJwtSession(await createSessionToken(params))

    expect(session).toMatchObject({
      aud: 'https://dapp.example',
      iss: window.location.origin,
      payload: {
        accounts: [
          {
            address: '0xabc',
            publicKey: 'public-key',
            chains: ['sui:testnet'],
          },
        ],
      },
    })
  })

  it('lasts 30 days, whatever the login expiry', async () => {
    const session = decodeJwtSession(await createSessionToken(params))

    expect(session.exp - session.iat).toBe(30 * 24 * 60 * 60)
  })

  it('signs every token with the key this browser made once', async () => {
    const first = await createSessionToken(params)
    const key = localStorage.getItem('evevault:dapp-session-key')
    const second = await createSessionToken(params)

    expect(key).not.toBeNull()
    expect(localStorage.getItem('evevault:dapp-session-key')).toBe(key)
    const secret = fromBase64(key as string)
    await expect(verifyJwtSession(first, secret)).resolves.toBeDefined()
    await expect(verifyJwtSession(second, secret)).resolves.toBeDefined()
  })
})
