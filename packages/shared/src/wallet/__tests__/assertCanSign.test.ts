import { describe, expect, it } from 'vitest'
import { assertCanSign } from '../assertCanSign'

function baseAuth(overrides: Record<string, unknown> = {}) {
  return {
    user: { id_token: 'tok' },
    ephemeralPublicKey: {},
    maxEpoch: 100,
    ...overrides,
  }
}

describe('assertCanSign', () => {
  it('throws when there is no user', () => {
    expect(() => assertCanSign(baseAuth({ user: undefined }), false)).toThrow(
      'No user found',
    )
  })

  it('passes without key/epoch when isLocalnet is true', () => {
    expect(() =>
      assertCanSign(
        baseAuth({ ephemeralPublicKey: undefined, maxEpoch: undefined }),
        true,
      ),
    ).not.toThrow()
  })

  it('throws when ephemeralPublicKey is missing (non-localnet)', () => {
    expect(() =>
      assertCanSign(baseAuth({ ephemeralPublicKey: undefined }), false),
    ).toThrow('Ephemeral public key not found')
  })

  it('throws when maxEpoch is missing (non-localnet)', () => {
    expect(() =>
      assertCanSign(baseAuth({ maxEpoch: undefined }), false),
    ).toThrow('Max epoch is not set')
  })

  it('does not throw with all required fields present', () => {
    expect(() => assertCanSign(baseAuth(), false)).not.toThrow()
  })
})
