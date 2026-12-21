import { decodeJwtSession } from '@mysten/window-wallet-core'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADDRESS,
  APP_ORIGIN,
  APP_URL,
  connectSite,
  encodeRequest,
  openAsPopup,
  personalMessagePayload,
  resetPopup,
} from './testRequest'

const mocks = vi.hoisted(() => ({
  isLocked: false,
  chain: 'sui:testnet',
  user: null as null | {
    profile: Record<string, unknown>
  },
  signResult: null as null | Record<string, unknown>,
  confirmed: true,
  switchTenantAndReload: vi.fn(),
}))

vi.mock('../handshake', () => ({
  confirmOpener: vi.fn(async () => mocks.confirmed),
}))

vi.mock('@evevault/shared', () => ({
  switchTenantAndReload: mocks.switchTenantAndReload,
  LockScreen: ({ onResetComplete }: { onResetComplete?: () => void }) => (
    <div>
      Lock screen
      <button type="button" onClick={onResetComplete}>
        Reset vault
      </button>
    </div>
  ),
}))

vi.mock('@evevault/shared/auth', () => ({
  useAuth: () => ({ user: mocks.user }),
}))

vi.mock('@evevault/shared/hooks', () => ({
  useContext: () => ({ chain: mocks.chain }),
  useDevice: () => ({
    isLocked: mocks.isLocked,
    isPinSet: true,
    unlock: vi.fn(),
  }),
}))

type StubProps = {
  request: unknown
  onResult: (result: Record<string, unknown>) => Promise<boolean>
}

vi.mock('@evevault/shared/screens', () => {
  const Stub = ({ name, onResult }: StubProps & { name: string }) => (
    <div>
      <p>{name}</p>
      <button
        type="button"
        onClick={() =>
          onResult(
            name === 'connect'
              ? { status: 'connected' }
              : (mocks.signResult ?? {}),
          ).catch(() => undefined)
        }
      >
        Approve
      </button>
      <button
        type="button"
        onClick={() => onResult({ status: 'rejected', error: 'Declined' })}
      >
        Reject
      </button>
    </div>
  )
  return {
    ConnectApproval: (props: StubProps) => <Stub name="connect" {...props} />,
    PersonalMessageApproval: (props: StubProps) => (
      <Stub name="sign" {...props} />
    ),
  }
})

import { DappRequestScreen } from '../DappRequestScreen'

const loggedIn = {
  profile: { sui_address: ADDRESS, sui_public_key: 'public-key' },
}

function replyOf(postMessage: ReturnType<typeof vi.fn>) {
  expect(postMessage).toHaveBeenCalledTimes(1)
  expect(postMessage.mock.calls[0][1]).toBe(APP_URL)
  return postMessage.mock.calls[0][0].payload
}

beforeEach(() => {
  mocks.isLocked = false
  mocks.chain = 'sui:testnet'
  mocks.user = loggedIn
  mocks.signResult = null
  mocks.confirmed = true
  mocks.switchTenantAndReload.mockReset()
})

afterEach(resetPopup)

describe('DappRequestScreen', () => {
  it('offers a server to log in to while logged out', async () => {
    mocks.user = null
    openAsPopup(encodeRequest())
    render(<DappRequestScreen />)

    await screen.findByText('connect')
    fireEvent.click(screen.getByRole('button', { name: 'Tenant' }))
    fireEvent.click(screen.getByRole('button', { name: 'Liminality' }))

    expect(mocks.switchTenantAndReload).toHaveBeenCalledWith('liminality')
  })

  it('hides the server picker once logged in', async () => {
    openAsPopup(encodeRequest())
    render(<DappRequestScreen />)

    await screen.findByText('connect')
    expect(screen.queryByRole('button', { name: 'Tenant' })).toBeNull()
  })

  it('declining a connect returns user_rejected', async () => {
    const postMessage = openAsPopup(encodeRequest())
    render(<DappRequestScreen />)

    fireEvent.click(await screen.findByText('Reject'))

    await waitFor(() =>
      expect(replyOf(postMessage)).toEqual({
        type: 'reject',
        reason: 'user_rejected: Declined',
      }),
    )
    expect(localStorage.getItem(`dappPermissions:${ADDRESS}`)).toBeNull()
  })

  it('approving a connect stores the site and replies with the account', async () => {
    const postMessage = openAsPopup(encodeRequest())
    render(<DappRequestScreen />)

    fireEvent.click(await screen.findByText('Approve'))

    await waitFor(() => expect(postMessage).toHaveBeenCalled())
    const reply = replyOf(postMessage)
    expect(reply.data.type).toBe('connect')
    expect(decodeJwtSession(reply.data.session)).toMatchObject({
      aud: APP_ORIGIN,
      payload: {
        accounts: [
          {
            address: ADDRESS,
            publicKey: 'public-key',
            chains: ['sui:testnet'],
          },
        ],
      },
    })
    expect(
      JSON.parse(localStorage.getItem(`dappPermissions:${ADDRESS}`) ?? '{}')[
        APP_ORIGIN
      ],
    ).toMatchObject({ origin: APP_ORIGIN, chains: ['sui:testnet'] })
  })

  it('does not connect a login without a public key', async () => {
    mocks.user = { profile: { sui_address: ADDRESS } }
    const postMessage = openAsPopup(encodeRequest())
    render(<DappRequestScreen />)

    fireEvent.click(await screen.findByText('Approve'))

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(postMessage).not.toHaveBeenCalled()
  })

  it('cancelling at the lock screen returns vault_locked', async () => {
    mocks.isLocked = true
    const postMessage = openAsPopup(encodeRequest())
    render(<DappRequestScreen />)

    expect(await screen.findByText('Lock screen')).toBeTruthy()
    fireEvent.click(screen.getAllByText('Cancel')[0])

    expect(replyOf(postMessage)).toEqual({
      type: 'reject',
      reason: 'vault_locked: EVE Vault is locked.',
    })
  })

  it('resetting the vault at the lock screen refuses the request', async () => {
    mocks.isLocked = true
    const postMessage = openAsPopup(encodeRequest())
    render(<DappRequestScreen />)

    fireEvent.click(await screen.findByText('Reset vault'))

    expect(replyOf(postMessage).reason).toMatch(/^vault_locked: /)
  })

  it('refuses an unconnected site without showing the request', async () => {
    const postMessage = openAsPopup(
      encodeRequest({ payload: personalMessagePayload() }),
    )
    render(<DappRequestScreen />)

    await waitFor(() =>
      expect(replyOf(postMessage).reason).toMatch(/^not_connected: /),
    )
    expect(screen.queryByText('Approve')).toBeNull()
  })

  it('refuses a site connected only by another account', async () => {
    connectSite(['sui:testnet'], `0x${'b'.repeat(64)}`)
    const postMessage = openAsPopup(
      encodeRequest({ payload: personalMessagePayload() }),
    )
    render(<DappRequestScreen />)

    await waitFor(() =>
      expect(replyOf(postMessage).reason).toMatch(/^not_connected: /),
    )
  })

  it('refuses a site connected only on another network', async () => {
    connectSite(['sui:devnet'])
    const postMessage = openAsPopup(
      encodeRequest({ payload: personalMessagePayload() }),
    )
    render(<DappRequestScreen />)

    await waitFor(() =>
      expect(replyOf(postMessage).reason).toMatch(/^wrong_network: /),
    )
  })

  it('refuses a request the opening site does not confirm, without showing it', async () => {
    mocks.confirmed = false
    const postMessage = openAsPopup(encodeRequest())
    render(<DappRequestScreen />)

    await waitFor(() =>
      expect(replyOf(postMessage)).toEqual({
        type: 'reject',
        reason:
          'invalid_request: The site did not confirm it sent this request.',
      }),
    )
    expect(screen.queryByText('connect')).toBeNull()
  })

  it('shows nothing from the request until the opening site confirms it', () => {
    openAsPopup(encodeRequest())
    render(<DappRequestScreen />)

    expect(screen.getByText('Checking the site')).toBeTruthy()
    expect(screen.queryByText('connect')).toBeNull()
  })

  it('shows why a request cannot be handled, and sends nothing', () => {
    const postMessage = openAsPopup(
      encodeRequest({ appUrl: 'chrome-extension://abc/popup.html' }),
    )
    render(<DappRequestScreen />)

    expect(screen.getByText('Request not available')).toBeTruthy()
    expect(postMessage).not.toHaveBeenCalled()
  })

  describe('signing a message for a connected site', () => {
    beforeEach(() => connectSite())

    it('replies with the signature', async () => {
      mocks.signResult = {
        status: 'signed',
        bytes: 'aGVsbG8=',
        signature: 'sig',
      }
      const postMessage = openAsPopup(
        encodeRequest({ payload: personalMessagePayload() }),
      )
      render(<DappRequestScreen />)

      fireEvent.click(await screen.findByText('Approve'))

      await waitFor(() =>
        expect(replyOf(postMessage)).toEqual({
          type: 'resolve',
          data: {
            type: 'sign-personal-message',
            bytes: 'aGVsbG8=',
            signature: 'sig',
          },
        }),
      )
    })

    it('declining returns user_rejected', async () => {
      const postMessage = openAsPopup(
        encodeRequest({ payload: personalMessagePayload() }),
      )
      render(<DappRequestScreen />)

      fireEvent.click(await screen.findByText('Reject'))

      await waitFor(() =>
        expect(replyOf(postMessage).reason).toBe('user_rejected: Declined'),
      )
    })

    it('a failed signature returns its code', async () => {
      mocks.signResult = {
        status: 'error',
        error: 'Prover down',
        code: 'internal_error',
      }
      const postMessage = openAsPopup(
        encodeRequest({ payload: personalMessagePayload() }),
      )
      render(<DappRequestScreen />)

      fireEvent.click(await screen.findByText('Approve'))

      await waitFor(() =>
        expect(replyOf(postMessage).reason).toBe('internal_error: Prover down'),
      )
    })

    it('returns wrong_network when EVE Vault is on another network', async () => {
      mocks.chain = 'sui:devnet'
      const postMessage = openAsPopup(
        encodeRequest({ payload: personalMessagePayload() }),
      )
      render(<DappRequestScreen />)

      await waitFor(() =>
        expect(replyOf(postMessage).reason).toMatch(/^wrong_network: /),
      )
    })

    it('returns wrong_network before a login, since a server has no network', async () => {
      mocks.user = null
      mocks.chain = 'sui:devnet'
      const postMessage = openAsPopup(
        encodeRequest({ payload: personalMessagePayload() }),
      )
      render(<DappRequestScreen />)

      await waitFor(() =>
        expect(replyOf(postMessage).reason).toMatch(/^wrong_network: /),
      )
    })

    it('refuses when the login has no address to check the request against', async () => {
      mocks.user = { profile: { sui_public_key: 'public-key' } }
      const postMessage = openAsPopup(
        encodeRequest({ payload: personalMessagePayload() }),
      )
      render(<DappRequestScreen />)

      await waitFor(() =>
        expect(replyOf(postMessage).reason).toMatch(/^not_logged_in: /),
      )
      expect(screen.queryByText('Approve')).toBeNull()
    })

    it('returns invalid_request for an account that is not logged in', async () => {
      const postMessage = openAsPopup(
        encodeRequest({
          payload: personalMessagePayload({ address: `0x${'b'.repeat(64)}` }),
        }),
      )
      render(<DappRequestScreen />)

      await waitFor(() =>
        expect(replyOf(postMessage).reason).toMatch(/^invalid_request: /),
      )
    })
  })
})
