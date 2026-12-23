import { decodeJwt } from 'jose'
import { type IdTokenClaims, User } from 'oidc-client-ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeJwt } from '#/testing'
import type { OAuthTokenResponse } from '#/types/authTypes'
import {
  JWT_STORAGE_KEY,
  ZKLOGIN_IDENTITY_STORAGE_KEY,
} from '#/utils/storageKeys'

type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>
type Listener = (changes: Changes, areaName: string) => void

/**
 * An extension context's view of chrome.storage: session storage that, like
 * Chrome, reports every write and removal to the onChanged listeners of every
 * context, including ones that did not make the change.
 */
function installExtensionStorage() {
  const session: Record<string, unknown> = {}
  const listeners: Listener[] = []
  const notify = (changes: Changes) => {
    for (const listener of listeners) listener(changes, 'session')
  }
  const keyList = (keys: string | string[]) =>
    Array.isArray(keys) ? keys : [keys]
  const area = {
    get: vi.fn(async (keys: string | string[]) =>
      Object.fromEntries(
        keyList(keys)
          .filter((key) => key in session)
          .map((key) => [key, structuredClone(session[key])]),
      ),
    ),
    set: vi.fn(async (items: Record<string, unknown>) => {
      const changes: Changes = {}
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: session[key], newValue: value }
        session[key] = structuredClone(value)
      }
      notify(changes)
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      const changes: Changes = {}
      for (const key of keyList(keys)) {
        if (!(key in session)) continue
        changes[key] = { oldValue: session[key] }
        delete session[key]
      }
      if (Object.keys(changes).length > 0) notify(changes)
    }),
  }
  const noopArea = {
    get: vi.fn(async () => ({})),
    set: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
  }
  vi.stubGlobal('browser', {
    runtime: { id: 'extension-id' },
    storage: {
      session: area,
      local: noopArea,
      onChanged: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: vi.fn(),
      },
    },
  })
  return { session, sessionArea: area }
}

const idToken = (sub: string) =>
  makeJwt({
    tenant: 'tiaki',
    iss: 'https://auth.example',
    aud: 'client-1',
    sub,
    exp: 4_000_000_000,
  })
const ACCOUNT_A = idToken('user-a')
const ACCOUNT_B = idToken('user-b')

const tokenResponse = (id_token: string) =>
  ({
    id_token,
    access_token: 'access-token',
    token_type: 'Bearer',
  }) as OAuthTokenResponse

const userFor = (id_token: string) =>
  new User({
    id_token,
    access_token: 'access-token',
    token_type: 'Bearer',
    profile: decodeJwt(id_token) as IdTokenClaims,
  })

describe('zkLogin caches across an explicit logout (extension)', () => {
  let session: Record<string, unknown>
  let sessionArea: ReturnType<typeof installExtensionStorage>['sessionArea']
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.resetModules()
    ;({ session, sessionArea } = installExtensionStorage())
    // The vault API answers with the address of whichever account's JWT it
    // receives.
    fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const authorization = (init.headers as Record<string, string>)
        .Authorization
      const { sub } = decodeJwt(authorization.replace('Bearer ', ''))
      return {
        ok: true,
        status: 200,
        json: async () => ({
          salt: `salt-${sub}`,
          address: `0x${sub}`,
          publicKey: `pk-${sub}`,
        }),
      } as unknown as Response
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('logs the next account in to its own address with nothing kept from the previous one', async () => {
    const { enrichUserWithZkLoginIfNeeded } = await import('#/auth/userJwtSync')
    const { clearAllJwts, storeJwt } = await import('#/auth/storageService')

    await storeJwt(tokenResponse(ACCOUNT_A))
    const first = await enrichUserWithZkLoginIfNeeded(userFor(ACCOUNT_A))
    expect(first.profile.sui_address).toBe('0xuser-a')

    // Explicit logout clears the JWTs (clearAuthSession -> clearAllJwts).
    await clearAllJwts()
    expect(session[JWT_STORAGE_KEY]).toBeUndefined()
    expect(session[ZKLOGIN_IDENTITY_STORAGE_KEY]).toBeUndefined()

    await storeJwt(tokenResponse(ACCOUNT_B))
    const second = await enrichUserWithZkLoginIfNeeded(userFor(ACCOUNT_B))

    expect(second.profile.sui_address).toBe('0xuser-b')
    expect(second.profile.sui_public_key).toBe('pk-user-b')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    // Only the new account's address and key are cached, and no salt.
    expect(session[ZKLOGIN_IDENTITY_STORAGE_KEY]).toEqual({
      'https://auth.example|client-1|user-b': {
        address: '0xuser-b',
        publicKey: 'pk-user-b',
      },
    })
  })

  it('drops in-memory lookups in a context that did not run the logout', async () => {
    // e.g. the background worker looked the address up at login, and the
    // popup ran the logout: only the storage change reaches the worker.
    const { getZkLoginAddress } = await import('#/auth/getZkLoginAddress')
    await sessionArea.set({ [JWT_STORAGE_KEY]: { primary: ACCOUNT_A } })

    await getZkLoginAddress({ jwt: ACCOUNT_A })
    await getZkLoginAddress({ jwt: ACCOUNT_A })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await sessionArea.remove(JWT_STORAGE_KEY)

    const after = await getZkLoginAddress({ jwt: ACCOUNT_A })
    expect(after.address).toBe('0xuser-a')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('keeps in-memory lookups when the JWTs are rewritten, as on refresh', async () => {
    const { getZkLoginAddress } = await import('#/auth/getZkLoginAddress')
    await sessionArea.set({ [JWT_STORAGE_KEY]: { primary: ACCOUNT_A } })

    await getZkLoginAddress({ jwt: ACCOUNT_A })
    await sessionArea.set({ [JWT_STORAGE_KEY]: { primary: ACCOUNT_A } })
    await getZkLoginAddress({ jwt: ACCOUNT_A })

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
