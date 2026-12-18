import { describe, expect, it } from 'vitest'

import { getErrorMessage } from '#/auth/stores/authWorkflowUtils'

describe('getErrorMessage', () => {
  it("getErrorMessage(new Error('New Error')) === 'New Error'", () => {
    expect(getErrorMessage(new Error('New Error'))).toBe('New Error')
  })

  it('reads the text of a plain string', () => {
    expect(getErrorMessage('Login timed out')).toBe('Login timed out')
  })

  it('reads the message of a plain object', () => {
    expect(getErrorMessage({ message: 'Could not reach api.example' })).toBe(
      'Could not reach api.example',
    )
  })

  it('falls back when there is no text', () => {
    expect(getErrorMessage({})).toBe('Unknown error')
    expect(getErrorMessage(undefined)).toBe('Unknown error')
  })
})
