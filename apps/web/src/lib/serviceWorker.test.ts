import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerServiceWorker } from './serviceWorker'

describe('registerServiceWorker', () => {
  const register = vi.fn(async () => undefined)

  beforeEach(() => {
    register.mockClear()
    vi.stubGlobal('navigator', { serviceWorker: { register } })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(window, 'trustedTypes')
  })

  it('registers /sw.js once the page has loaded', () => {
    registerServiceWorker()
    expect(register).not.toHaveBeenCalled()

    window.dispatchEvent(new Event('load'))

    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' })
  })

  it('passes the URL through a Trusted Types policy that accepts only /sw.js', () => {
    const trusted = { trusted: '/sw.js' }
    const createPolicy = vi.fn(
      (_name: string, rules: { createScriptURL(input: string): string }) => ({
        createScriptURL: (input: string) => {
          rules.createScriptURL(input)
          return trusted
        },
      }),
    )
    Object.assign(window, { trustedTypes: { createPolicy } })

    registerServiceWorker()
    window.dispatchEvent(new Event('load'))

    expect(register).toHaveBeenCalledWith(trusted, { scope: '/' })
    const [name, rules] = createPolicy.mock.calls[0]
    expect(name).toBe('evevault-service-worker')
    expect(() => rules.createScriptURL('/other.js')).toThrow(
      'Unexpected script URL',
    )
  })
})
