import { getCurrentTenantId, OAuthTenantSessionKey } from '@evevault/shared'
import {
  getUserManager,
  getZkLoginAddress,
  useAuthStore,
  verifyIdTokenForTenant,
} from '@evevault/shared/auth'
import { Heading, Text } from '@evevault/shared/components'
import {
  loginStepOf,
  recordLoginFailure,
  recordLoginSuccess,
  takeWebLoginStartedAt,
  withLoginStep,
} from '@evevault/shared/telemetry'
import type { RoutePath } from '@evevault/shared/types'
import {
  createLogger,
  getDevModeEnabled,
  isAvailableTenantId,
  SESSION_STORAGE_REDIRECT_KEY,
} from '@evevault/shared/utils'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { User } from 'oidc-client-ts'
import { type ReactNode, useEffect, useState } from 'react'
import { isRoutePath } from '@/lib/routeUtils'

const log = createLogger()

const FALLBACK_ROUTE: RoutePath = '/wallet'

/** Guard so the OAuth code is only exchanged once (avoids "Invalid Authorization Code" from double-run in Strict Mode or reload). */
let callbackExchangeStarted = false

/**
 * Exchanges the OAuth code, attaches the zkLogin address to the stored user,
 * and resolves to the route the caller should navigate to. Throws on failure.
 */
const completeOAuthCallback = async (
  idpError: string | null,
): Promise<RoutePath> => {
  const redirectAfterLogin = sessionStorage.getItem(
    SESSION_STORAGE_REDIRECT_KEY,
  )
  sessionStorage.removeItem(SESSION_STORAGE_REDIRECT_KEY)
  const tenantId =
    sessionStorage.getItem(OAuthTenantSessionKey) ?? getCurrentTenantId()
  sessionStorage.removeItem(OAuthTenantSessionKey)
  const redirectTo = redirectAfterLogin || FALLBACK_ROUTE

  const devMode = await getDevModeEnabled()
  // Use oidc-client-ts's built-in PKCE support for the tenant we started login with
  if (!isAvailableTenantId(tenantId, devMode)) {
    throw new Error(`Invalid tenant id: ${tenantId}`)
  }
  const userManager = getUserManager(tenantId)
  // With an identity provider error there is no code, so a failure here
  // belongs to the identity provider step.
  const { user, idToken } = await withLoginStep(
    idpError ? 'idp' : 'token_exchange',
    async () => {
      const signedIn = await userManager.signinRedirectCallback()
      if (!signedIn?.id_token) {
        throw new Error('Failed to authenticate')
      }
      return { user: signedIn, idToken: signedIn.id_token }
    },
  )

  await withLoginStep('jwt_verify', () =>
    verifyIdTokenForTenant(idToken, tenantId),
  )

  // Get zkLogin address and public key
  const { salt, address, publicKey } = await withLoginStep(
    'zklogin_address',
    () => getZkLoginAddress({ jwt: idToken }),
  )

  // Update user profile with zkLogin address and public key (dApp connects
  // return both).
  // salt is kept in-memory (Zustand) for signing but stripped from sessionStorage
  // so it never sits in browser-accessible storage.
  const updatedUser = new User({
    ...user,
    profile: {
      ...user.profile,
      sui_address: address,
      sui_public_key: publicKey,
      salt,
    },
  })

  const { salt: _s, ...profileWithoutSalt } = updatedUser.profile as Record<
    string,
    unknown
  >
  await userManager.storeUser(
    new User({
      ...updatedUser,
      profile: profileWithoutSalt as User['profile'],
    }),
  )
  useAuthStore.getState().setUser(updatedUser)

  log.info('FusionAuth callback successful')
  return isRoutePath(redirectTo) ? redirectTo : FALLBACK_ROUTE
}

// Records a failed callback. The identity provider reports a user who cancels
// or declines as `access_denied`. Errors outside a marked step, such as a
// missing tenant or saving the user, count as `done`, as in the extension.
function recordWebLoginFailure(error: unknown, idpError: string | null): void {
  recordLoginFailure(
    'web',
    loginStepOf(error, 'done'),
    idpError === 'access_denied' ? 'cancel' : 'error',
  )
}

/** Shared centered layout for both the loading and error states. */
const CallbackLayout = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col items-center justify-between gap-4 w-full h-full">
    <section className="flex flex-col items-center gap-10 w-full flex-1">
      <img src="/images/logo.png" alt="EVE Vault" className="h-20 w-auto" />
      <header className="flex flex-col items-center gap-4 text-center">
        {children}
      </header>
    </section>
  </div>
)

export const CallbackScreen = () => {
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()
  const _search = useSearch({ from: '/callback' })

  useEffect(() => {
    if (callbackExchangeStarted) {
      return
    }
    callbackExchangeStarted = true
    const startedAt = takeWebLoginStartedAt()
    // Set by the identity provider instead of a code when sign-in did not
    // complete there.
    const idpError = new URLSearchParams(window.location.search).get('error')

    completeOAuthCallback(idpError)
      .then(
        (destination) => {
          recordLoginSuccess('web', startedAt)
          return destination
        },
        (err: unknown) => {
          recordWebLoginFailure(err, idpError)
          throw err
        },
      )
      .then((destination) => navigate({ to: destination }))
      .catch((err) => {
        log.error('OAuth callback error', err)
        setError(err instanceof Error ? err.message : 'Authentication failed')
        setTimeout(() => {
          navigate({ to: '/' })
        }, 3000)
      })
      .finally(() => {
        callbackExchangeStarted = false
      })
  }, [navigate])

  if (error) {
    return (
      <CallbackLayout>
        <Heading level={2}>Authentication Error</Heading>
        <Text color="error">{error}</Text>
        <Text>Redirecting to login...</Text>
      </CallbackLayout>
    )
  }

  return (
    <CallbackLayout>
      <Heading level={2}>Completing authentication...</Heading>
      <Text variant="light" size="large">
        Please wait while we finish signing you in.
      </Text>
    </CallbackLayout>
  )
}
