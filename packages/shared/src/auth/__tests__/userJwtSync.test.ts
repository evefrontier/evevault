import { User } from 'oidc-client-ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeJwt } from '#/testing'

const mockGetZkLoginAddress = vi.fn()
const mockStoreJwt = vi.fn()
const mockWarn = vi.fn()

vi.mock('#/auth/getZkLoginAddress', () => ({
  getZkLoginAddress: (...args: unknown[]) => mockGetZkLoginAddress(...args),
}))

vi.mock('#/auth/storageService', () => ({
  storeJwt: (...args: unknown[]) => mockStoreJwt(...args),
}))

// The session identity cache is extension-only; outside these tests' own
// cases it misses, which is what web and pre-cache behaviour look like.
const mockReadCachedIdentity = vi.fn(async (_token: string) => null as unknown)
const mockCacheIdentity = vi.fn(async (..._args: unknown[]) => {})
vi.mock('#/auth/zkLoginIdentityCache', () => ({
  readCachedZkLoginIdentity: (token: string) => mockReadCachedIdentity(token),
  cacheZkLoginIdentity: (...args: unknown[]) => mockCacheIdentity(...args),
}))

vi.mock('#/utils/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: mockWarn,
    error: vi.fn(),
  }),
}))
function baseUser(overrides: Partial<ConstructorParameters<typeof User>[0]>) {
  return new User({
    id_token: makeJwt({ sub: 'user-1', exp: 4_000_000_000 }),
    access_token: 'access',
    token_type: 'Bearer',
    scope: 'openid',
    refresh_token: 'refresh-1',
    profile: { sub: 'user-1' } as User['profile'],
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  })
}

describe('enrichUserWithZkLoginIfNeeded', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('returns the same user when id_token is missing', async () => {
    const { enrichUserWithZkLoginIfNeeded } = await import('#/auth/userJwtSync')
    const user = baseUser({ id_token: undefined })

    const out = await enrichUserWithZkLoginIfNeeded(user)

    expect(out).toBe(user)
    expect(mockGetZkLoginAddress).not.toHaveBeenCalled()
  })

  it('returns the same user when profile has sui_address, salt and public key', async () => {
    const { enrichUserWithZkLoginIfNeeded } = await import('#/auth/userJwtSync')
    const user = baseUser({
      profile: {
        sub: 'user-1',
        sui_address: '0xsui',
        salt: 'salt-abc',
        sui_public_key: 'pk',
      } as unknown as User['profile'],
    })

    const out = await enrichUserWithZkLoginIfNeeded(user)

    expect(out).toBe(user)
    expect(mockGetZkLoginAddress).not.toHaveBeenCalled()
  })

  it('re-derives salt when sui_address is present but salt is missing (stripped from sessionStorage)', async () => {
    const { enrichUserWithZkLoginIfNeeded } = await import('#/auth/userJwtSync')
    mockGetZkLoginAddress.mockResolvedValue({
      address: '0xsui',
      salt: 'salt-re-derived',
      publicKey: 'pk',
    })
    const user = baseUser({
      profile: {
        sub: 'user-1',
        sui_address: '0xsui',
      } as unknown as User['profile'],
    })

    const out = await enrichUserWithZkLoginIfNeeded(user)

    expect(mockGetZkLoginAddress).toHaveBeenCalledOnce()
    expect(out.profile?.salt).toBe('salt-re-derived')
  })

  it('fetches and merges sui_address and salt when sui_address is missing', async () => {
    const { enrichUserWithZkLoginIfNeeded } = await import('#/auth/userJwtSync')
    mockGetZkLoginAddress.mockResolvedValue({
      address: '0xzkLogin',
      salt: 'salt-99',
      publicKey: 'pk',
    })

    const user = baseUser({
      profile: { sub: 'user-1' } as User['profile'],
    })

    const out = await enrichUserWithZkLoginIfNeeded(user)

    expect(mockGetZkLoginAddress).toHaveBeenCalledWith({
      jwt: user.id_token,
    })
    expect(out).not.toBe(user)
    expect(out.profile?.sui_address).toBe('0xzkLogin')
    expect(out.profile?.salt).toBe('salt-99')
    expect(out.profile?.sui_public_key).toBe('pk')
  })

  it('fetches the public key when sui_address and salt are present without it', async () => {
    const { enrichUserWithZkLoginIfNeeded } = await import('#/auth/userJwtSync')
    mockGetZkLoginAddress.mockResolvedValue({
      address: '0xsui',
      salt: 'salt-abc',
      publicKey: 'pk',
    })
    const user = baseUser({
      profile: {
        sub: 'user-1',
        sui_address: '0xsui',
        salt: 'salt-abc',
      } as unknown as User['profile'],
    })

    const out = await enrichUserWithZkLoginIfNeeded(user)

    expect(mockGetZkLoginAddress).toHaveBeenCalledOnce()
    expect(out.profile?.sui_public_key).toBe('pk')
  })

  it('propagates the error when the zkLogin address request fails', async () => {
    const { enrichUserWithZkLoginIfNeeded } = await import('#/auth/userJwtSync')
    mockGetZkLoginAddress.mockRejectedValue(
      new Error('zkLogin address request failed (401): unauthorized'),
    )

    const user = baseUser({})

    await expect(enrichUserWithZkLoginIfNeeded(user)).rejects.toThrow(
      /failed \(401\)/,
    )
  })
})

describe('syncPrimaryJwtFromUser', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('warns and skips storeJwt when refresh_token is missing', async () => {
    const { syncPrimaryJwtFromUser } = await import('#/auth/userJwtSync')
    const user = baseUser({ refresh_token: undefined })

    await syncPrimaryJwtFromUser(user)

    expect(mockWarn).toHaveBeenCalledWith(
      '[syncPrimaryJwtFromUser] no refresh token, skipping evevault:jwt mirror',
    )
    expect(mockStoreJwt).not.toHaveBeenCalled()
  })

  it('warns and skips storeJwt when refresh_token is blank', async () => {
    const { syncPrimaryJwtFromUser } = await import('#/auth/userJwtSync')
    const user = baseUser({ refresh_token: '   ' })

    await syncPrimaryJwtFromUser(user)

    expect(mockWarn).toHaveBeenCalled()
    expect(mockStoreJwt).not.toHaveBeenCalled()
  })

  it('calls storeJwt with OAuth payload when refresh_token is present', async () => {
    const { syncPrimaryJwtFromUser } = await import('#/auth/userJwtSync')
    const user = baseUser({})

    await syncPrimaryJwtFromUser(user)

    expect(mockWarn).not.toHaveBeenCalled()
    expect(mockStoreJwt).toHaveBeenCalledOnce()
    const [jwtArg] = mockStoreJwt.mock.calls[0] ?? []
    expect(jwtArg).toMatchObject({
      id_token: user.id_token,
      access_token: 'access',
      refresh_token: 'refresh-1',
    })
  })
})

describe('zkLogin identity cache (extension)', () => {
  afterEach(() => {
    vi.clearAllMocks()
    mockReadCachedIdentity.mockImplementation(async () => null)
  })

  it('renders from the cached address and public key without a lookup or a salt', async () => {
    const { enrichUserWithZkLoginIfNeeded } = await import('#/auth/userJwtSync')
    mockReadCachedIdentity.mockResolvedValue({
      address: '0xcached',
      publicKey: 'pk-cached',
    })

    const out = await enrichUserWithZkLoginIfNeeded(baseUser({}))

    expect(mockGetZkLoginAddress).not.toHaveBeenCalled()
    expect(out.profile.sui_address).toBe('0xcached')
    expect(out.profile.sui_public_key).toBe('pk-cached')
    expect(out.profile).not.toHaveProperty('salt')
  })

  it('caches the address and public key, but not the salt, after a lookup', async () => {
    const { enrichUserWithZkLoginIfNeeded } = await import('#/auth/userJwtSync')
    mockGetZkLoginAddress.mockResolvedValue({
      address: '0xsui',
      salt: 'salt-1',
      publicKey: 'pk',
    })
    const user = baseUser({})

    const out = await enrichUserWithZkLoginIfNeeded(user)

    expect(out.profile.salt).toBe('salt-1')
    expect(mockCacheIdentity).toHaveBeenCalledWith(user.id_token, {
      address: '0xsui',
      publicKey: 'pk',
    })
  })

  it('primeZkLoginIdentity looks up and caches once, and swallows failures', async () => {
    const { primeZkLoginIdentity } = await import('#/auth/userJwtSync')
    const idToken = baseUser({}).id_token as string
    mockGetZkLoginAddress.mockResolvedValue({
      address: '0xsui',
      salt: 'salt-1',
      publicKey: 'pk',
    })

    await primeZkLoginIdentity(idToken)
    expect(mockCacheIdentity).toHaveBeenCalledWith(idToken, {
      address: '0xsui',
      publicKey: 'pk',
    })

    mockReadCachedIdentity.mockResolvedValue({
      address: '0xsui',
      publicKey: 'pk',
    })
    mockGetZkLoginAddress.mockClear()
    await primeZkLoginIdentity(idToken)
    expect(mockGetZkLoginAddress).not.toHaveBeenCalled()

    mockReadCachedIdentity.mockResolvedValue(null)
    mockGetZkLoginAddress.mockRejectedValue(new Error('vault api down'))
    await expect(primeZkLoginIdentity(idToken)).resolves.toBeUndefined()
    expect(mockWarn).toHaveBeenCalled()
  })
})
