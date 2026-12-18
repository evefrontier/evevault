import { Button } from '@evevault/shared/components'
import Icon from '@evevault/shared/components/Icon'
import { useTelemetryStore } from '@evevault/shared/stores'
import { createLogger } from '@evevault/shared/utils'
import { useEffect, useRef, useState } from 'react'

const log = createLogger()

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const DISMISSED_KEY = 'pwa-install-dismissed'
// Read by Layout to keep the bottom of the page clear of the banner.
const HEIGHT_VAR = '--bottom-banner-height'

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  )
}

// iPadOS reports a Mac user agent; touch support tells it apart from a Mac.
function isIOS(): boolean {
  const ua = navigator.userAgent
  return (
    /iPhone|iPad|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  )
}

export function PwaInstallBanner() {
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null)
  const [mode, setMode] = useState<'chromium' | 'ios' | null>(null)
  const telemetryConsent = useTelemetryStore((s) => s.telemetryConsent)
  const bannerRef = useRef<HTMLElement>(null)
  // The telemetry consent bar uses the same bottom edge; let it go first.
  const visible = mode !== null && telemetryConsent !== 'unset'

  useEffect(() => {
    if (localStorage.getItem(DISMISSED_KEY)) return
    if (isStandalone()) return

    if (isIOS()) {
      setMode('ios')
      return
    }

    const onPrompt = (e: Event) => {
      if (localStorage.getItem(DISMISSED_KEY)) return
      e.preventDefault()
      setInstallPrompt(e as BeforeInstallPromptEvent)
      setMode('chromium')
    }
    // Fires for installs from the browser's own menu too, which skip install().
    const onInstalled = () => {
      setInstallPrompt(null)
      setMode(null)
    }

    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  useEffect(() => {
    const banner = bannerRef.current
    if (!visible || !banner) return
    const root = document.documentElement
    const observer = new ResizeObserver(() => {
      root.style.setProperty(HEIGHT_VAR, `${banner.offsetHeight}px`)
    })
    observer.observe(banner)
    return () => {
      observer.disconnect()
      root.style.removeProperty(HEIGHT_VAR)
    }
  }, [visible])

  const dismiss = () => {
    localStorage.setItem(DISMISSED_KEY, '1')
    setMode(null)
  }

  const install = async () => {
    if (!installPrompt) return
    try {
      await installPrompt.prompt()
      await installPrompt.userChoice
    } catch (error) {
      log.warn('Install prompt failed', error)
    } finally {
      // A prompt can only be shown once; wait for the next beforeinstallprompt.
      setInstallPrompt(null)
      setMode(null)
    }
  }

  if (!visible) return null

  return (
    <aside
      ref={bannerRef}
      className="fixed bottom-0 left-0 right-0 z-[900] flex items-stretch backdrop-blur-[2px] bg-[var(--toast-backdrop)] border-t border-[var(--neutral-50)] animate-[pwa-slide-up_300ms_ease-out]"
      aria-label="Install EVE Vault"
    >
      {/* Red accent bar */}
      <div
        className="shrink-0 w-0.5 self-stretch bg-[var(--martian-red)]"
        aria-hidden
      />

      {/* Panel */}
      <div className="flex flex-1 items-center gap-4 min-w-0 py-3 px-6 bg-matter-01">
        {/* Text */}
        <div className="flex flex-1 flex-col gap-1 min-w-0">
          <p className="m-0 font-headline text-sm font-normal leading-[1.1] uppercase text-[var(--neutral-90)] whitespace-nowrap">
            Install EVE Vault
          </p>
          {mode === 'ios' ? (
            <p className="m-0 text-sm font-light leading-[1.5] tracking-[-0.02em] text-[var(--neutral-80)]">
              Open the{' '}
              <svg
                className="inline-block align-middle w-[14px] h-[14px] relative -top-px text-[var(--neutral-80)]"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-label="Share"
                role="img"
              >
                <path d="M12 2l-4 4h3v8h2V6h3L12 2zm-6 14v4h12v-4h-2v2H8v-2H6z" />
              </svg>{' '}
              Share menu, then choose{' '}
              <strong className="font-medium text-[var(--neutral-90)]">
                Add to Home Screen
              </strong>
              .
            </p>
          ) : (
            <p className="m-0 text-sm font-light leading-[1.5] tracking-[-0.02em] text-[var(--neutral-80)]">
              Install the app for faster access and a native feel.
            </p>
          )}
        </div>

        {/* Actions */}
        <div className="flex shrink-0 items-center gap-2">
          {mode === 'chromium' && (
            <Button size="small" variant="primary" onClick={install}>
              Install
            </Button>
          )}
          <button
            type="button"
            onClick={dismiss}
            className="shrink-0 m-0 p-[2px] border-none rounded-sm bg-transparent cursor-pointer leading-none opacity-90 text-[var(--neutral-90)] hover:opacity-100 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--neutral-50)]"
            aria-label="Dismiss"
          >
            <Icon
              name="Close"
              width={16}
              height={16}
              color="neutral"
              aria-hidden
            />
          </button>
        </div>
      </div>
    </aside>
  )
}
