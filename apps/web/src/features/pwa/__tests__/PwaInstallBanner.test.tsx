import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PwaInstallBanner } from '../PwaInstallBanner'

vi.mock('@evevault/shared/components', () => ({
  Button: ({
    children,
    onClick,
  }: {
    children: React.ReactNode
    onClick: () => void
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}))

vi.mock('@evevault/shared/components/Icon', () => ({
  default: () => null,
}))

const telemetry = vi.hoisted(() => ({ consent: 'granted' }))
const logger = vi.hoisted(() => ({ warn: vi.fn() }))

vi.mock('@evevault/shared/utils', () => ({
  createLogger: () => logger,
}))

vi.mock('@evevault/shared/stores', () => ({
  useTelemetryStore: (selector: (s: { telemetryConsent: string }) => unknown) =>
    selector({ telemetryConsent: telemetry.consent }),
}))

const UA = {
  iPhoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  iPhoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
}

const IOS_TEXT = /Share menu, then choose/

function setDevice(userAgent: string, maxTouchPoints = 0) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  Object.defineProperty(navigator, 'maxTouchPoints', {
    configurable: true,
    value: maxTouchPoints,
  })
}

function setStandalone(matches: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({ matches })
}

function fireInstallPrompt(
  outcome: 'accepted' | 'dismissed',
  prompt = vi.fn().mockResolvedValue(undefined),
) {
  const event = Object.assign(
    new Event('beforeinstallprompt', { cancelable: true }),
    {
      prompt,
      userChoice: Promise.resolve({ outcome }),
    },
  )
  act(() => {
    window.dispatchEvent(event)
  })
  return event
}

describe('PwaInstallBanner', () => {
  beforeEach(() => {
    localStorage.clear()
    setStandalone(false)
    telemetry.consent = 'granted'
    logger.warn.mockClear()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: () => void) {}
        observe() {
          this.callback()
        }
        disconnect() {}
      },
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each([
    ['iPhone Safari', UA.iPhoneSafari, 5],
    ['iPhone Chrome', UA.iPhoneChrome, 5],
    ['iPad (Mac user agent with touch)', UA.mac, 5],
  ])('shows Add to Home Screen instructions on %s', (_label, ua, touch) => {
    setDevice(ua, touch)
    render(<PwaInstallBanner />)
    expect(screen.getByText(IOS_TEXT)).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Install' })).toBeNull()
  })

  it('shows nothing on a desktop Mac until the browser offers an install', () => {
    setDevice(UA.mac)
    render(<PwaInstallBanner />)
    expect(screen.queryByLabelText('Install EVE Vault')).toBeNull()

    fireInstallPrompt('dismissed')
    expect(screen.getByRole('button', { name: 'Install' })).not.toBeNull()
    expect(screen.queryByText(IOS_TEXT)).toBeNull()
  })

  it('shows nothing when already installed', () => {
    setStandalone(true)
    setDevice(UA.iPhoneSafari, 5)
    render(<PwaInstallBanner />)
    expect(screen.queryByLabelText('Install EVE Vault')).toBeNull()
  })

  it('shows nothing after it was dismissed', () => {
    localStorage.setItem('pwa-install-dismissed', '1')
    setDevice(UA.iPhoneSafari, 5)
    render(<PwaInstallBanner />)
    expect(screen.queryByLabelText('Install EVE Vault')).toBeNull()
  })

  it('prompts on Install and hides once the install is accepted', async () => {
    setDevice(UA.mac)
    render(<PwaInstallBanner />)
    const event = fireInstallPrompt('accepted')
    expect(event.defaultPrevented).toBe(true)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    })
    expect(event.prompt).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText('Install EVE Vault')).toBeNull()
  })

  it('hides after a declined prompt until the browser offers again', async () => {
    setDevice(UA.mac)
    render(<PwaInstallBanner />)
    fireInstallPrompt('dismissed')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    })
    expect(screen.queryByLabelText('Install EVE Vault')).toBeNull()

    fireInstallPrompt('accepted')
    expect(screen.getByRole('button', { name: 'Install' })).not.toBeNull()
  })

  it('hides when the app is installed from the browser menu', () => {
    setDevice(UA.mac)
    render(<PwaInstallBanner />)
    fireInstallPrompt('dismissed')

    act(() => {
      window.dispatchEvent(new Event('appinstalled'))
    })
    expect(screen.queryByLabelText('Install EVE Vault')).toBeNull()
  })

  it('waits until telemetry consent is answered', () => {
    telemetry.consent = 'unset'
    setDevice(UA.iPhoneSafari, 5)
    const { rerender } = render(<PwaInstallBanner />)
    expect(screen.queryByLabelText('Install EVE Vault')).toBeNull()

    telemetry.consent = 'denied'
    rerender(<PwaInstallBanner />)
    expect(screen.getByText(IOS_TEXT)).not.toBeNull()
  })

  it('remembers a dismissal and hides the banner', () => {
    setDevice(UA.iPhoneSafari, 5)
    render(<PwaInstallBanner />)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(localStorage.getItem('pwa-install-dismissed')).toBe('1')
    expect(screen.queryByLabelText('Install EVE Vault')).toBeNull()
  })

  it('stays dismissed if the browser offers the install again', () => {
    setDevice(UA.mac)
    render(<PwaInstallBanner />)
    fireInstallPrompt('dismissed')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

    const event = fireInstallPrompt('dismissed')
    expect(event.defaultPrevented).toBe(false)
    expect(screen.queryByLabelText('Install EVE Vault')).toBeNull()
  })

  it('hides and logs when the install prompt fails', async () => {
    setDevice(UA.mac)
    render(<PwaInstallBanner />)
    fireInstallPrompt(
      'dismissed',
      vi.fn().mockRejectedValue(new DOMException('', 'InvalidStateError')),
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    })
    expect(logger.warn).toHaveBeenCalledOnce()
    expect(screen.queryByLabelText('Install EVE Vault')).toBeNull()
  })

  it('publishes its height for the layout only while visible', () => {
    setDevice(UA.iPhoneSafari, 5)
    render(<PwaInstallBanner />)
    const root = document.documentElement
    expect(root.style.getPropertyValue('--bottom-banner-height')).toBe('0px')

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(root.style.getPropertyValue('--bottom-banner-height')).toBe('')
  })
})
