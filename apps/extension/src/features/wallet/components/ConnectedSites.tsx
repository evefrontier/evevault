import { getHeaderIdentity } from '@evevault/shared/auth'
import { Button, SubpageHeader, Text } from '@evevault/shared/components'
import { createLogger, toErrorMessage } from '@evevault/shared/utils'
import type { User } from 'oidc-client-ts'
import { useEffect, useState } from 'react'
import {
  type ConnectedSite,
  disconnectSites,
  fetchConnectedSites,
} from '@/features/wallet/connectedSites'

const log = createLogger()

/** Lists the sites connected to the vault and lets the user disconnect them. */
function ConnectedSites({ user, onBack }: { user: User; onBack: () => void }) {
  const [sites, setSites] = useState<ConnectedSite[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Runs a request that answers with the current list of sites.
  const run = async (request: () => Promise<ConnectedSite[]>) => {
    setBusy(true)
    setError(null)
    try {
      setSites(await request())
    } catch (err) {
      log.error('Connected sites request failed', err)
      setError(toErrorMessage(err, 'Unknown error occurred'))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void run(fetchConnectedSites)
  }, [])

  const { email, address } = getHeaderIdentity(user)
  return (
    <div className="flex flex-col gap-10">
      <SubpageHeader
        title="Connected Sites"
        email={email}
        address={address}
        onBack={onBack}
      />
      <Text variant="light" size="large" color="neutral-90">
        These sites can see your wallet address and ask you to approve
        transactions and messages.
      </Text>

      {sites === null ? (
        !error && (
          <Text variant="light" size="small" color="neutral-90">
            Loading connected sites…
          </Text>
        )
      ) : sites.length === 0 ? (
        <Text variant="light" size="small" color="neutral-90">
          No sites are connected.
        </Text>
      ) : (
        <div className="flex flex-col gap-4 w-full">
          <ul className="flex flex-col gap-2 w-full">
            {sites.map((site) => (
              <li
                key={site.origin}
                className="flex items-center justify-between gap-4"
              >
                {/* The whole origin is shown, never truncated. */}
                <Text
                  variant="light"
                  size="small"
                  color="neutral-90"
                  className="break-all"
                >
                  {site.origin}
                </Text>
                <Button
                  variant="secondary"
                  size="small"
                  disabled={busy}
                  onClick={() => run(() => disconnectSites([site.origin]))}
                >
                  Disconnect
                </Button>
              </li>
            ))}
          </ul>
          {sites.length > 1 && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => run(() => disconnectSites())}
            >
              Disconnect all
            </Button>
          )}
        </div>
      )}

      {error && (
        <div className="w-full rounded border border-red-10/30 bg-red-10/10 p-2">
          <Text variant="light" size="xsmall" color="error">
            {error}
          </Text>
        </div>
      )}

      <Button variant="secondary" onClick={onBack}>
        Back
      </Button>
    </div>
  )
}

export default ConnectedSites
