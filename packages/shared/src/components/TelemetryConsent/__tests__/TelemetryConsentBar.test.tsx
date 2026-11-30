import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('#/utils/environment', () => ({
  isWeb: vi.fn(() => true),
  isExtension: vi.fn(() => false),
  isBrowser: vi.fn(() => true),
}))

import { TelemetryConsentBar } from '#/components/TelemetryConsent'
import { useTelemetryStore } from '#/stores/telemetryStore'

const bar = () => screen.queryByRole('region', { name: 'Usage statistics' })

describe('TelemetryConsentBar', () => {
  afterEach(() => useTelemetryStore.setState({ telemetryConsent: 'unset' }))

  it('shows while consent is unset', () => {
    render(<TelemetryConsentBar />)
    expect(bar()).not.toBeNull()
  })

  it.each(['granted', 'denied'] as const)('stays hidden when %s', (c) => {
    useTelemetryStore.setState({ telemetryConsent: c })
    render(<TelemetryConsentBar />)
    expect(bar()).toBeNull()
  })

  it('records a decline and hides', () => {
    render(<TelemetryConsentBar />)
    fireEvent.click(screen.getByRole('button', { name: /Decline/ }))
    expect(useTelemetryStore.getState().telemetryConsent).toBe('denied')
    expect(bar()).toBeNull()
  })

  it('records an allow', () => {
    render(<TelemetryConsentBar />)
    fireEvent.click(screen.getByRole('button', { name: /Allow/ }))
    expect(useTelemetryStore.getState().telemetryConsent).toBe('granted')
  })
})
