import { describe, expect, it } from 'vitest'
import { nonEmptyString } from '../predicates'

describe('nonEmptyString', () => {
  it('keeps a non-empty string and drops anything else', () => {
    expect(nonEmptyString('0xabc')).toBe('0xabc')
    expect(nonEmptyString('')).toBeUndefined()
    expect(nonEmptyString(42)).toBeUndefined()
    expect(nonEmptyString(null)).toBeUndefined()
  })
})
