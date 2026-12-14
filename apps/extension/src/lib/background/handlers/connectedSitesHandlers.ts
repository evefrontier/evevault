import { createLogger, toErrorMessage } from '@evevault/shared/utils'
import { browser } from 'wxt/browser'
import type { ConnectedSitesResponse } from '@/features/wallet/connectedSites'
import { sendToTab } from '@/lib/background/messaging/tabMessaging'
import {
  listConnectedSites,
  revokeConnectedSites,
} from '@/lib/background/services/dappPermissions'
import type { BackgroundMessage } from '@/lib/background/types'

const log = createLogger()

type SendResponse = (response?: ConnectedSitesResponse) => void

// Tells every open page of each origin that it no longer has an account.
async function notifyDisconnected(origins: string[]): Promise<void> {
  if (origins.length === 0) return
  const tabs = await browser.tabs.query({})
  for (const tab of tabs) {
    if (typeof tab.id !== 'number') continue
    for (const origin of origins) {
      sendToTab(tab.id, {
        __from: 'Eve Vault',
        event: 'change',
        payload: { accounts: [] },
        origin,
      })
    }
  }
}

async function respondWithSites(
  sendResponse: SendResponse,
  task: () => Promise<void>,
): Promise<void> {
  try {
    await task()
    sendResponse({ ok: true, sites: await listConnectedSites() })
  } catch (error) {
    log.error('Connected sites request failed', error)
    sendResponse({ ok: false, error: toErrorMessage(error, 'Request failed') })
  }
}

export function handleListConnectedSites(
  _message: BackgroundMessage,
  sendResponse: SendResponse,
): Promise<void> {
  return respondWithSites(sendResponse, async () => {})
}

// Disconnects the origins named in the message, or every site when it names
// none, then tells their open pages.
export function handleDisconnectSites(
  message: BackgroundMessage,
  sendResponse: SendResponse,
): Promise<void> {
  return respondWithSites(sendResponse, async () => {
    const { origins } = message
    if (
      origins !== undefined &&
      !(Array.isArray(origins) && origins.every((o) => typeof o === 'string'))
    ) {
      throw new Error('Invalid disconnect request')
    }
    const revoked = await revokeConnectedSites(origins)
    log.info('Disconnected sites', { origins: revoked })
    await notifyDisconnected(revoked)
  })
}
