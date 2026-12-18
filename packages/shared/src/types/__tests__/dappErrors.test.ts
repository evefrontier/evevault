import { describe, expect, it } from 'vitest'
import {
  DappError,
  DappErrorCode,
  isDappErrorCode,
  toDappErrorCode,
} from '../dappErrors'

describe('dApp error codes', () => {
  it('recognises only the listed codes', () => {
    expect(isDappErrorCode('user_rejected')).toBe(true)
    expect(isDappErrorCode('alias_enforcement_required')).toBe(false)
    expect(isDappErrorCode(undefined)).toBe(false)
  })

  it('falls back for an unknown code', () => {
    expect(toDappErrorCode('vault_locked')).toBe(DappErrorCode.VAULT_LOCKED)
    expect(toDappErrorCode('nope')).toBe(DappErrorCode.INTERNAL_ERROR)
    expect(toDappErrorCode(42, DappErrorCode.TIMEOUT)).toBe(
      DappErrorCode.TIMEOUT,
    )
  })

  it('carries its code on an Error', () => {
    const error = new DappError(DappErrorCode.BUSY, 'Another approval is open')
    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({
      name: 'DappError',
      code: DappErrorCode.BUSY,
      message: 'Another approval is open',
    })
  })
})
