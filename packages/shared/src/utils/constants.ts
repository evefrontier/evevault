import type { TenantId } from '@evefrontier/wallet-core/tenant'
import type { TenantConfig } from '#/types'

export const FULLNODE_URL = 'https://fullnode.devnet.sui.io'

export const SUI_DEVNET_FAUCET = 'https://faucet.devnet.sui.io/gas'

export const SUI_COIN_TYPE = '0x2::sui::SUI'

export const DEFAULT_LOCALNET_URL = 'http://127.0.0.1:9000'

/** Default epoch duration (24h in ms) when endTimestamp is not yet set for current epoch */
export const DEFAULT_EPOCH_DURATION_MS = 86_400_000

/**
 * How long the vault stays unlocked after a successful PIN entry (10 minutes).
 * Shared by the extension keeper and the web vault so both honour the same
 * session lifetime.
 */
export const VAULT_UNLOCK_MS = 10 * 60 * 1000

/** Message shown on every transfer screen: network fee is paid in SUI. */
export const GAS_FEE_WARNING_MESSAGE =
  'This transfer will incur a network fee (gas) paid in SUI.'

export const TENANT_KEYS: Record<TenantId, TenantConfig> = {
  stillness: {
    clientId: '583ebc6d-abd8-4057-8c77-78405628e42d',
    serverUrl: 'https://auth.evefrontier.com',
    webOrigin: 'https://evevault.evefrontier.com',
    tier: 'live',
  },
  liminality: {
    clientId: '24067e95-48ea-4c4c-8736-089b8a230c5b',
    serverUrl: 'https://ptu.auth.evefrontier.com',
    webOrigin: 'https://ptu.evevault.evefrontier.com',
    tier: 'ptu',
  },
  penumbra: {
    clientId: '5f539891-dd39-4e15-9076-a991e6e60b6e',
    serverUrl: 'https://ptu.auth.evefrontier.com',
    webOrigin: 'https://ptu.evevault.evefrontier.com',
    tier: 'ptu',
    isDev: true,
  },
  utopia: {
    clientId: '00d3ce5b-4cab-4970-a9dc-e122fc1d30ce',
    serverUrl: 'https://test.auth.evefrontier.com',
    webOrigin: 'https://uat.evevault.evefrontier.com',
    tier: 'uat',
    isDev: true,
  },
  umbra: {
    clientId: 'a3671088-9258-407d-bd87-b2c0e8a2968b',
    serverUrl: 'https://test.auth.evefrontier.com',
    webOrigin: 'https://uat.evevault.evefrontier.com',
    tier: 'uat',
    isDev: true,
  },
  tauceti: {
    clientId: '139af6db-7e5c-46c2-a0d2-6dff25d1b1b1',
    serverUrl: 'https://test.auth.evefrontier.com',
    webOrigin: 'https://test.evevault.evefrontier.com',
    tier: 'test',
    isDev: true,
  },
  tesseract: {
    clientId: 'c5f061eb-850a-46f9-bf6f-ce4c3d3f11b3',
    serverUrl: 'https://test.auth.evefrontier.com',
    webOrigin: 'https://test.evevault.evefrontier.com',
    tier: 'test',
    isDev: true,
  },
  tetra: {
    clientId: 'b62e25b0-d372-4563-a899-8e2f57c343cb',
    serverUrl: 'https://test.auth.evefrontier.com',
    webOrigin: 'https://test.evevault.evefrontier.com',
    tier: 'test',
    isDev: true,
  },
  tiaki: {
    clientId: '7b70cc89-4383-4cb7-8ba5-73154b06d7e1',
    serverUrl: 'https://test.auth.evefrontier.com',
    webOrigin: 'https://test.evevault.evefrontier.com',
    tier: 'test',
    isDev: true,
  },
  taurus: {
    clientId: 'dfc23add-e52a-4d42-8f46-479f38336f7d',
    serverUrl: 'https://test.auth.evefrontier.com',
    webOrigin: 'https://test.evevault.evefrontier.com',
    tier: 'test',
    isDev: true,
  },
  tunguska: {
    clientId: '6bb5bab6-926d-4b5c-a347-37833001df12',
    serverUrl: 'https://test.auth.evefrontier.com',
    webOrigin: 'https://test.evevault.evefrontier.com',
    tier: 'test',
    isDev: true,
  },
} as const
