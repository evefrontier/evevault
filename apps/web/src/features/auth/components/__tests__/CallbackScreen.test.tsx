import { render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  signinRedirectCallback: vi.fn(),
  storeUser: vi.fn(),
  setUser: vi.fn(),
  verifyIdTokenForTenant: vi.fn(),
  getZkLoginAddress: vi.fn(),
  recordLoginSuccess: vi.fn(),
  recordLoginFailure: vi.fn(),
}))

vi.mock('@evevault/shared', () => ({
  getCurrentTenantId: () => 'stillness',
  OAuthTenantSessionKey: 'oauth-tenant',
}))

vi.mock('@evevault/shared/auth', () => ({
  getUserManager: () => ({
    signinRedirectCallback: mocks.signinRedirectCallback,
    storeUser: mocks.storeUser,
  }),
  getZkLoginAddress: mocks.getZkLoginAddress,
  useAuthStore: { getState: () => ({ setUser: mocks.setUser }) },
  verifyIdTokenForTenant: mocks.verifyIdTokenForTenant,
}))

vi.mock('@evevault/shared/components', () => ({
  Heading: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  Text: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}))

vi.mock('@evevault/shared/telemetry', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@evevault/shared/telemetry')>()
  return {
    loginStepOf: actual.loginStepOf,
    takeWebLoginStartedAt: actual.takeWebLoginStartedAt,
    withLoginStep: actual.withLoginStep,
    recordLoginSuccess: mocks.recordLoginSuccess,
    recordLoginFailure: mocks.recordLoginFailure,
  }
})

vi.mock('@evevault/shared/utils', () => ({
  createLogger: () => ({ info: vi.fn(), error: vi.fn() }),
  getDevModeEnabled: async () => false,
  isAvailableTenantId: () => true,
  SESSION_STORAGE_REDIRECT_KEY: 'redirect-after-login',
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  useSearch: () => ({}),
}))

vi.mock('@/lib/routeUtils', () => ({
  isRoutePath: () => true,
}))

import { CallbackScreen } from '../CallbackScreen'

const user = { id_token: 'id-token', profile: { sub: 'user-1' } }

describe('CallbackScreen login telemetry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    window.history.replaceState({}, '', '/callback?code=abc&state=s')
    mocks.signinRedirectCallback.mockResolvedValue(user)
    mocks.verifyIdTokenForTenant.mockResolvedValue({})
    mocks.getZkLoginAddress.mockResolvedValue({
      salt: 's',
      address: '0xzk',
      publicKey: 'zk-public-key',
    })
    mocks.storeUser.mockResolvedValue(undefined)
  })

  afterEach(() => {
    window.history.replaceState({}, '', '/')
  })

  it('records a completed sign-in with the time since the redirect', async () => {
    sessionStorage.setItem('evevault:web-login-started-at', '1000')

    render(<CallbackScreen />)

    await waitFor(() =>
      expect(mocks.recordLoginSuccess).toHaveBeenCalledWith('web', 1000),
    )
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/wallet' })
    expect(mocks.recordLoginFailure).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('evevault:web-login-started-at')).toBeNull()
  })

  it('keeps the zkLogin address and public key on the stored user, not the salt', async () => {
    render(<CallbackScreen />)

    await waitFor(() => expect(mocks.storeUser).toHaveBeenCalled())
    expect(mocks.storeUser.mock.calls[0][0].profile).toEqual({
      sub: 'user-1',
      sui_address: '0xzk',
      sui_public_key: 'zk-public-key',
    })
    expect(mocks.setUser.mock.calls[0][0].profile).toMatchObject({
      sui_public_key: 'zk-public-key',
      salt: 's',
    })
  })

  it('records access_denied from the identity provider as a cancel', async () => {
    window.history.replaceState({}, '', '/callback?error=access_denied&state=s')
    mocks.signinRedirectCallback.mockRejectedValue(new Error('access_denied'))

    render(<CallbackScreen />)

    await waitFor(() =>
      expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
        'web',
        'idp',
        'cancel',
      ),
    )
    expect(mocks.recordLoginSuccess).not.toHaveBeenCalled()
  })

  it.each([
    [
      'token_exchange',
      () => mocks.signinRedirectCallback.mockRejectedValue(new Error('400')),
    ],
    [
      'token_exchange',
      () => mocks.signinRedirectCallback.mockResolvedValue({ profile: {} }),
    ],
    [
      'jwt_verify',
      () => mocks.verifyIdTokenForTenant.mockRejectedValue(new Error('sig')),
    ],
    [
      'zklogin_address',
      () => mocks.getZkLoginAddress.mockRejectedValue(new Error('401')),
    ],
    ['done', () => mocks.storeUser.mockRejectedValue(new Error('quota'))],
  ])('records a failure at %s', async (step, arrange) => {
    arrange()

    render(<CallbackScreen />)

    await waitFor(() =>
      expect(mocks.recordLoginFailure).toHaveBeenCalledWith(
        'web',
        step,
        'error',
      ),
    )
    expect(mocks.recordLoginSuccess).not.toHaveBeenCalled()
  })
})
