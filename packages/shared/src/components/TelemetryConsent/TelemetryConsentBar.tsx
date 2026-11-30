import type React from 'react'
import Button from '#/components/Button'
import Text from '#/components/Text'
import { useTelemetryStore } from '#/stores/telemetryStore'
import './TelemetryConsentBar.css'

export const TELEMETRY_DOCS_URL =
  'https://github.com/evefrontier/evevault/blob/main/docs/telemetry.md'

/**
 * Non-blocking opt-in bar pinned to the bottom of the screen, shown while
 * consent is `unset`. Both choices have equal weight.
 */
export const TelemetryConsentBar: React.FC = () => {
  const consent = useTelemetryStore((s) => s.telemetryConsent)
  const setConsent = useTelemetryStore((s) => s.setTelemetryConsent)

  if (consent !== 'unset') return null

  return (
    <section className="telemetry-consent-bar" aria-label="Usage statistics">
      <Text size="small" color="grey-neutral">
        Share usage statistics to help us spot problems? No address, account,
        dApp or transaction details are included.{' '}
        <a href={TELEMETRY_DOCS_URL} target="_blank" rel="noopener noreferrer">
          Details
        </a>
      </Text>
      <div className="telemetry-consent-bar__actions">
        <Button
          variant="secondary"
          size="small"
          onClick={() => setConsent('denied')}
        >
          Decline
        </Button>
        <Button
          variant="secondary"
          size="small"
          onClick={() => setConsent('granted')}
        >
          Allow
        </Button>
      </div>
    </section>
  )
}

export default TelemetryConsentBar
