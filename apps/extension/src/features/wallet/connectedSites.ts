import { browser } from 'wxt/browser'
import type { ConnectedSite } from '@/lib/background/services/dappPermissions'

export type { ConnectedSite }

/** Messages the vault's own pages send to manage connected sites. */
export const ConnectedSitesMessageTypes = {
  LIST: 'connected_sites_list',
  DISCONNECT: 'connected_sites_disconnect',
} as const

/** The connected sites left after the request was handled. */
export type ConnectedSitesResponse =
  | { ok: true; sites: ConnectedSite[] }
  | { ok: false; error: string }

async function request(message: {
  type: string
  origins?: string[]
}): Promise<ConnectedSite[]> {
  const response = (await browser.runtime.sendMessage(message)) as
    | ConnectedSitesResponse
    | undefined
  if (!response?.ok) {
    throw new Error(response?.error ?? 'The vault did not answer')
  }
  return response.sites
}

export function fetchConnectedSites(): Promise<ConnectedSite[]> {
  return request({ type: ConnectedSitesMessageTypes.LIST })
}

/** Disconnects the given sites, or every site when none are given. */
export function disconnectSites(origins?: string[]): Promise<ConnectedSite[]> {
  return request({ type: ConnectedSitesMessageTypes.DISCONNECT, origins })
}
