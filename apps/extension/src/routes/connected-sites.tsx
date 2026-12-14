import { useAuthStore } from '@evevault/shared'
import { requireAuth } from '@evevault/shared/router'
import { EXTENSION_ROUTES } from '@evevault/shared/utils'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import ConnectedSites from '@/features/wallet/components/ConnectedSites'

function ConnectedSitesPage() {
  const navigate = useNavigate()
  const { user } = useAuthStore()

  if (!user) {
    return null
  }

  return (
    <ConnectedSites
      user={user}
      onBack={() => navigate({ to: EXTENSION_ROUTES.HOME })}
    />
  )
}

export const Route = createFileRoute('/connected-sites')({
  beforeLoad: () => requireAuth(),
  component: ConnectedSitesPage,
})
