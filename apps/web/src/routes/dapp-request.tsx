import { createFileRoute } from '@tanstack/react-router'
import { DappRequestScreen } from '@/features/dappRequest/DappRequestScreen'

export const Route = createFileRoute('/dapp-request')({
  beforeLoad: () => {
    document.title = 'EVE Vault - Site request'
  },
  component: DappRequestScreen,
})
