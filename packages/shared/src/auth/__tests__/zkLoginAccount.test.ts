import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getJwtMock = vi.hoisted(() => vi.fn())
const clearAllZkLoginJwtsMock = vi.hoisted(() => vi.fn())
const clearZkProofsMock = vi.hoisted(() => vi.fn())
const warnMock = vi.hoisted(() => vi.fn())

vi.mock('#/auth/storageService', () => ({
  getJwt: getJwtMock,
  clearAllZkLoginJwts: clearAllZkLoginJwtsMock,
}))
vi.mock('#/services/vaultService', () => ({
  zkProofService: { clear: clearZkProofsMock },
}))
vi.mock('#/utils/logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    error: vi.fn(),
    warn: warnMock,
    debug: vi.fn(),
  }),
}))

import { resetZkLoginStateUnlessSameAccount } from '#/auth/zkLoginAccount'

const ISSUER = 'https://auth.example'

/** An unsigned JWT with the given claims; only the payload is read here. */
function idToken(claims: Record<string, unknown>): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'none' })}.${encode(claims)}.sig`
}

const ACCOUNT_A = idToken({ iss: ISSUER, sub: 'user-a', exp: 1 })
const ACCOUNT_A_REFRESHED = idToken({ iss: ISSUER, sub: 'user-a', exp: 2 })
const ACCOUNT_B = idToken({ iss: ISSUER, sub: 'user-b', exp: 1 })

describe('resetZkLoginStateUnlessSameAccount', () => {
  beforeEach(() => {
    clearAllZkLoginJwtsMock.mockResolvedValue(undefined)
    clearZkProofsMock.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  const expectCleared = () => {
    expect(clearAllZkLoginJwtsMock).toHaveBeenCalledOnce()
    expect(clearZkProofsMock).toHaveBeenCalledOnce()
  }

  it('keeps vended JWTs and proofs when the same account logs in again', async () => {
    getJwtMock.mockResolvedValue({ id_token: ACCOUNT_A })

    await resetZkLoginStateUnlessSameAccount(ACCOUNT_A_REFRESHED)

    expect(clearAllZkLoginJwtsMock).not.toHaveBeenCalled()
    expect(clearZkProofsMock).not.toHaveBeenCalled()
  })

  it('clears them when a different account logs in', async () => {
    getJwtMock.mockResolvedValue({ id_token: ACCOUNT_A })

    await resetZkLoginStateUnlessSameAccount(ACCOUNT_B)

    expectCleared()
  })

  it('clears them when the same subject comes from another issuer', async () => {
    getJwtMock.mockResolvedValue({ id_token: ACCOUNT_A })

    await resetZkLoginStateUnlessSameAccount(
      idToken({ iss: 'https://other.example', sub: 'user-a' }),
    )

    expectCleared()
  })

  it('clears them when there is no previous token (after logout)', async () => {
    getJwtMock.mockResolvedValue(null)

    await resetZkLoginStateUnlessSameAccount(ACCOUNT_A)

    expectCleared()
  })

  it('clears them when the previous token cannot be decoded', async () => {
    getJwtMock.mockResolvedValue({ id_token: 'not-a-jwt' })

    await resetZkLoginStateUnlessSameAccount(ACCOUNT_A)

    expectCleared()
  })

  it('clears them when neither token names an account', async () => {
    const anonymous = idToken({ iss: ISSUER })
    getJwtMock.mockResolvedValue({ id_token: anonymous })

    await resetZkLoginStateUnlessSameAccount(anonymous)

    expectCleared()
  })

  it('clears them when the previous token cannot be read', async () => {
    getJwtMock.mockRejectedValue(new Error('storage unavailable'))

    await resetZkLoginStateUnlessSameAccount(ACCOUNT_A)

    expectCleared()
  })

  it('still clears the vended JWTs and resolves when clearing proofs fails', async () => {
    getJwtMock.mockResolvedValue({ id_token: ACCOUNT_A })
    clearZkProofsMock.mockRejectedValue(new Error('keeper unavailable'))

    await expect(
      resetZkLoginStateUnlessSameAccount(ACCOUNT_B),
    ).resolves.toBeUndefined()

    expectCleared()
    expect(warnMock).toHaveBeenCalledWith(
      'Could not clear zkLogin state before login',
      expect.any(Error),
    )
  })
})
