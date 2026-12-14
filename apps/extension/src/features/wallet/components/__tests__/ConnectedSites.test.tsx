import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { User } from 'oidc-client-ts'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFetch, mockDisconnect } = vi.hoisted(() => ({
  mockFetch: vi.fn(),
  mockDisconnect: vi.fn(),
}))

vi.mock('@/features/wallet/connectedSites', () => ({
  fetchConnectedSites: mockFetch,
  disconnectSites: mockDisconnect,
}))

vi.mock('@evevault/shared/auth', () => ({
  getHeaderIdentity: () => ({ email: 'user@example.com', address: '0x1' }),
}))

vi.mock('@evevault/shared/components', () => ({
  SubpageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
  Text: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
  Button: ({
    children,
    onClick,
    disabled,
  }: {
    children: React.ReactNode
    onClick?: () => void
    disabled?: boolean
  }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}))

import ConnectedSites from '../ConnectedSites'

const one = { origin: 'https://one.example', chains: ['sui:testnet'] }
const two = { origin: 'https://two.example', chains: ['sui:testnet'] }

function renderScreen() {
  return render(<ConnectedSites user={{} as User} onBack={vi.fn()} />)
}

describe('ConnectedSites', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('says so when no sites are connected', async () => {
    mockFetch.mockResolvedValue([])
    renderScreen()

    expect(await screen.findByText('No sites are connected.')).toBeDefined()
    expect(screen.queryByText('Disconnect all')).toBeNull()
  })

  it('lists each site by its full origin', async () => {
    mockFetch.mockResolvedValue([one, two])
    renderScreen()

    expect(await screen.findByText('https://one.example')).toBeDefined()
    expect(screen.getByText('https://two.example')).toBeDefined()
  })

  it('disconnects one site and shows the sites left', async () => {
    mockFetch.mockResolvedValue([one, two])
    mockDisconnect.mockResolvedValue([two])
    renderScreen()

    const buttons = await screen.findAllByText('Disconnect')
    fireEvent.click(buttons[0])

    await waitFor(() =>
      expect(screen.queryByText('https://one.example')).toBeNull(),
    )
    expect(mockDisconnect).toHaveBeenCalledWith(['https://one.example'])
    expect(screen.getByText('https://two.example')).toBeDefined()
  })

  it('disconnects every site', async () => {
    mockFetch.mockResolvedValue([one, two])
    mockDisconnect.mockResolvedValue([])
    renderScreen()

    fireEvent.click(await screen.findByText('Disconnect all'))

    expect(await screen.findByText('No sites are connected.')).toBeDefined()
    expect(mockDisconnect).toHaveBeenCalledWith()
  })

  it('shows the error and keeps the list when a disconnect fails', async () => {
    mockFetch.mockResolvedValue([one])
    mockDisconnect.mockRejectedValue(new Error('The vault did not answer'))
    renderScreen()

    fireEvent.click(await screen.findByText('Disconnect'))

    expect(await screen.findByText('The vault did not answer')).toBeDefined()
    expect(screen.getByText('https://one.example')).toBeDefined()
  })
})
