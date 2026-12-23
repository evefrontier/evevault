import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeJwt } from '#/testing'
import { ZKLOGIN_IDENTITY_STORAGE_KEY } from '#/utils/storageKeys'

const env = vi.hoisted(() => ({ extension: true }))
vi.mock('#/utils/environment', async (importActual) => ({
  ...(await importActual<typeof import('#/utils/environment')>()),
  isExtension: () => env.extension,
}))

/** In-memory stand-in for chrome.storage.session. */
function installSessionStorage() {
  const data: Record<string, unknown> = {}
  vi.stubGlobal('browser', {
    storage: {
      session: {
        get: vi.fn(async (key: string) =>
          key in data ? { [key]: structuredClone(data[key]) } : {},
        ),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(data, structuredClone(items))
        }),
        remove: vi.fn(async (key: string) => {
          delete data[key]
        }),
      },
    },
  })
  return data
}

const token = (claims: Record<string, unknown> = {}) =>
  makeJwt({
    iss: 'https://auth.example',
    aud: 'client-1',
    sub: 'user-1',
    exp: 4_000_000_000,
    ...claims,
  })

describe('zkLogin identity cache', () => {
  let data: Record<string, unknown>

  beforeEach(() => {
    env.extension = true
    data = installSessionStorage()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('misses before anything is cached', async () => {
    const { readCachedZkLoginIdentity } = await import(
      '#/auth/zkLoginIdentityCache'
    )
    expect(await readCachedZkLoginIdentity(token())).toBeNull()
  })

  it('serves a refreshed token for the same subject, and nothing for another', async () => {
    const { cacheZkLoginIdentity, readCachedZkLoginIdentity } = await import(
      '#/auth/zkLoginIdentityCache'
    )
    await cacheZkLoginIdentity(token({ iat: 1 }), {
      address: '0xabc',
      publicKey: 'pk',
    })

    expect(await readCachedZkLoginIdentity(token({ iat: 2 }))).toEqual({
      address: '0xabc',
      publicKey: 'pk',
    })
    expect(await readCachedZkLoginIdentity(token({ sub: 'user-2' }))).toBeNull()
    expect(
      await readCachedZkLoginIdentity(token({ aud: 'other-client' })),
    ).toBeNull()
  })

  it('stores only the address and public key, never a salt', async () => {
    const { cacheZkLoginIdentity } = await import('#/auth/zkLoginIdentityCache')
    await cacheZkLoginIdentity(token(), {
      address: '0xabc',
      publicKey: 'pk',
      salt: 'must-not-persist',
    } as { address: string; publicKey: string })

    expect(JSON.stringify(data)).not.toContain('must-not-persist')
    expect(Object.values(data[ZKLOGIN_IDENTITY_STORAGE_KEY] as object)).toEqual(
      [{ address: '0xabc', publicKey: 'pk' }],
    )
  })

  it('clears every cached identity', async () => {
    const {
      cacheZkLoginIdentity,
      clearCachedZkLoginIdentities,
      readCachedZkLoginIdentity,
    } = await import('#/auth/zkLoginIdentityCache')
    await cacheZkLoginIdentity(token(), { address: '0xabc', publicKey: 'pk' })
    await clearCachedZkLoginIdentities()
    expect(await readCachedZkLoginIdentity(token())).toBeNull()
  })

  it('is inert outside the extension', async () => {
    env.extension = false
    const { cacheZkLoginIdentity, readCachedZkLoginIdentity } = await import(
      '#/auth/zkLoginIdentityCache'
    )
    await cacheZkLoginIdentity(token(), { address: '0xabc', publicKey: 'pk' })
    expect(data).toEqual({})
    expect(await readCachedZkLoginIdentity(token())).toBeNull()
  })
})
