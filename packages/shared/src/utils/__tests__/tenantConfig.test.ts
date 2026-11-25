import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAvailableTenantIds,
  getBuildTier,
  getDefaultTenantId,
  isAvailableTenantId,
} from '#/utils/tenantConfig'

vi.mock('#/utils/environment', () => ({
  isWeb: vi.fn(),
}))

vi.mock('#/utils/constants', () => ({
  TENANT_KEYS: {
    stillness: {
      clientId: 'stillness-client',
      serverUrl: 'https://auth.evefrontier.com',
      webOrigin: 'https://evevault.evefrontier.com',
      tier: 'live',
    },
    liminality: {
      clientId: 'liminality-client',
      serverUrl: 'https://ptu.auth.evefrontier.com',
      webOrigin: 'https://ptu.evevault.evefrontier.com',
      tier: 'ptu',
    },
    utopia: {
      clientId: 'utopia-client',
      serverUrl: 'https://test.auth.evefrontier.com',
      webOrigin: 'https://uat.evevault.evefrontier.com',
      tier: 'uat',
    },
    tauceti: {
      clientId: 'tauceti-client',
      serverUrl: 'https://test.auth.evefrontier.com',
      webOrigin: 'https://test.evevault.evefrontier.com',
      tier: 'test',
      isDev: true,
    },
    tesseract: {
      clientId: 'tesseract-client',
      serverUrl: 'https://test.auth.evefrontier.com',
      webOrigin: 'https://test.evevault.evefrontier.com',
      tier: 'test',
      isDev: true,
    },
    tetra: {
      clientId: 'tetra-client',
      serverUrl: 'https://test.auth.evefrontier.com',
      webOrigin: 'https://test.evevault.evefrontier.com',
      tier: 'test',
      isDev: true,
    },
    tiaki: {
      clientId: 'tiaki-client',
      serverUrl: 'https://test.auth.evefrontier.com',
      webOrigin: 'https://test.evevault.evefrontier.com',
      tier: 'test',
      isDev: true,
    },
  },
}))

import { setWindowLocation } from '#/testing'
import { isWeb } from '#/utils/environment'

const STILLNESS_ORIGIN = 'https://evevault.evefrontier.com'
const TEST_ORIGIN = 'https://test.evevault.evefrontier.com'
const UAT_ORIGIN = 'https://uat.evevault.evefrontier.com'
const UNKNOWN_ORIGIN = 'https://unknown.example.com'

describe('getAvailableTenantIds', () => {
  const originalNodeEnv = process.env.NODE_ENV
  const originalLocation = window.location

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv
    setWindowLocation(originalLocation)
    vi.clearAllMocks()
  })

  describe('when outside web-production context (no URL filter)', () => {
    it('returns only the default tenant when isWeb is false and devMode is off', () => {
      vi.mocked(isWeb).mockReturnValue(false)
      const ids = getAvailableTenantIds(false)
      expect(ids).toEqual([getDefaultTenantId()])
    })

    it('returns all tenants including dev tenants when devMode is true', () => {
      vi.mocked(isWeb).mockReturnValue(true)
      process.env.NODE_ENV = 'development'
      const ids = getAvailableTenantIds(true)
      expect(ids).toContain(getDefaultTenantId())
      expect(ids.length).toBeGreaterThan(1)
    })

    it('excludes non-default tenants when devMode is false and not web production', () => {
      vi.mocked(isWeb).mockReturnValue(false)
      const ids = getAvailableTenantIds(false)
      expect(ids).toContain('stillness')
      expect(ids).not.toContain('utopia')
      expect(ids).not.toContain('tesseract')
      expect(ids).not.toContain('tiaki')
      expect(ids).not.toContain('tetra')
      expect(ids).not.toContain('tauceti')
    })

    it('lists a non-dev tenant without devMode when the site serves it', () => {
      vi.mocked(isWeb).mockReturnValue(true)
      process.env.NODE_ENV = 'development'
      setWindowLocation({ origin: UAT_ORIGIN })
      const ids = getAvailableTenantIds(false)
      expect(ids).toEqual(['stillness', 'utopia'])
    })

    it('never lists a dev-only tenant without devMode, even on its own site', () => {
      vi.mocked(isWeb).mockReturnValue(true)
      process.env.NODE_ENV = 'development'
      setWindowLocation({ origin: TEST_ORIGIN })
      const ids = getAvailableTenantIds(false)
      expect(ids).toEqual(['stillness'])
    })
  })

  describe('when web production (URL filter applied)', () => {
    beforeEach(() => {
      vi.mocked(isWeb).mockReturnValue(true)
      process.env.NODE_ENV = 'production'
    })

    it('returns only tenants whose webOrigin matches window.location.origin', () => {
      setWindowLocation({ origin: STILLNESS_ORIGIN })
      const ids = getAvailableTenantIds(false)
      expect(ids).toEqual(['stillness'])
    })

    it('returns tenants for uat webOrigin when devMode false', () => {
      setWindowLocation({ origin: UAT_ORIGIN })
      const ids = getAvailableTenantIds(false)
      expect(ids).toEqual(['utopia'])
    })

    it('returns tenants for test webOrigin when devMode true', () => {
      setWindowLocation({ origin: TEST_ORIGIN })
      const ids = getAvailableTenantIds(true)
      expect(ids).not.toContain('utopia')
      expect(ids).not.toContain('stillness')
      expect(ids).toContain('tesseract')
      expect(ids).toContain('tiaki')
      expect(ids).toContain('tetra')
      expect(ids).toContain('tauceti')
    })

    it('returns all test-webOrigin tenants when devMode true and origin is test webOrigin', () => {
      setWindowLocation({ origin: TEST_ORIGIN })
      const ids = getAvailableTenantIds(true)
      expect(ids).not.toContain('utopia')
      expect(ids).toContain('tesseract')
      expect(ids).toContain('tiaki')
      expect(ids).toContain('tetra')
      expect(ids).toContain('tauceti')
      expect(ids).not.toContain('stillness')
    })

    it('returns empty array when origin matches no tenant webOrigin', () => {
      setWindowLocation({ origin: UNKNOWN_ORIGIN })
      const ids = getAvailableTenantIds(false)
      expect(ids).toEqual([])
    })

    it('normalizes trailing slash when comparing origin to webOrigin', () => {
      setWindowLocation({ origin: `${STILLNESS_ORIGIN}/` })
      const ids = getAvailableTenantIds(false)
      expect(ids).toEqual(['stillness'])
    })
  })
})

describe('build tier (VITE_TIER)', () => {
  const originalNodeEnv = process.env.NODE_ENV
  const originalLocation = window.location

  beforeEach(() => {
    vi.mocked(isWeb).mockReturnValue(true)
  })

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv
    setWindowLocation(originalLocation)
    vi.unstubAllEnvs()
    vi.clearAllMocks()
  })

  it('is undefined when VITE_TIER is unset', () => {
    vi.stubEnv('VITE_TIER', '')
    expect(getBuildTier()).toBeUndefined()
  })

  it('throws on an unknown tier', () => {
    vi.stubEnv('VITE_TIER', 'prod')
    expect(() => getBuildTier()).toThrow('Unknown VITE_TIER: prod')
  })

  it.each([
    ['live', ['stillness']],
    ['ptu', ['liminality']],
    ['uat', ['utopia']],
    ['test', ['tauceti', 'tesseract', 'tetra', 'tiaki']],
  ])('returns only %s tenants, regardless of devMode', (tier, expected) => {
    vi.stubEnv('VITE_TIER', tier)
    expect(getAvailableTenantIds(false)).toEqual(expected)
    expect(getAvailableTenantIds(true)).toEqual(expected)
  })

  it('returns every tenant for the dev tier', () => {
    vi.stubEnv('VITE_TIER', 'dev')
    expect(getAvailableTenantIds(false)).toEqual([
      'stillness',
      'liminality',
      'utopia',
      'tauceti',
      'tesseract',
      'tetra',
      'tiaki',
    ])
  })

  it('ignores window.location.origin', () => {
    vi.stubEnv('VITE_TIER', 'ptu')
    process.env.NODE_ENV = 'production'
    setWindowLocation({ origin: STILLNESS_ORIGIN })
    expect(getAvailableTenantIds(false)).toEqual(['liminality'])
  })

  it('rejects tenants from another tier', () => {
    vi.stubEnv('VITE_TIER', 'live')
    expect(isAvailableTenantId('stillness')).toBe(true)
    expect(isAvailableTenantId('liminality', true)).toBe(false)
  })

  it.each([
    ['live', 'stillness'],
    ['ptu', 'liminality'],
    ['test', 'tauceti'],
    ['dev', 'stillness'],
  ])('defaults %s to %s', (tier, expected) => {
    vi.stubEnv('VITE_TIER', tier)
    expect(getDefaultTenantId()).toBe(expected)
  })

  it('defaults to stillness without a tier', () => {
    vi.stubEnv('VITE_TIER', '')
    expect(getDefaultTenantId()).toBe('stillness')
  })
})
