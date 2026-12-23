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
  transactionPayload,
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
  approvalRequest: undefined as unknown,
  parseTransactionBytes: vi.fn(),
}))

vi.mock('@evevault/shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@evevault/shared/utils')>()),
  parseTransactionBytes: mocks.parseTransactionBytes,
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
  const Stub = ({ name, request, onResult }: StubProps & { name: string }) => {
    mocks.approvalRequest = request
    return (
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
  }
  return {
    ConnectApproval: (props: StubProps) => <Stub name="connect" {...props} />,
    PersonalMessageApproval: (props: StubProps) => (
      <Stub name="sign" {...props} />
    ),
    TransactionApproval: (props: StubProps) => (
      <Stub name="sign-transaction" {...props} />
    ),
    ExecuteTransactionApproval: (props: StubProps) => (
      <Stub name="execute-transaction" {...props} />
    ),
  }
})

import { DappRequestScreen } from '../DappRequestScreen'

const loggedIn = {
  profile: { sui_address: ADDRESS, sui_public_key: 'public-key' },
}

const PARSED = {
  transactionForSigning: '{"restored":true}',
  displayValue: '{"shown":true}',
  reviewValue: { commands: [] },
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
  mocks.approvalRequest = undefined
  mocks.parseTransactionBytes.mockReset().mockResolvedValue(PARSED)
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

  describe('signing a transaction for a connected site', () => {
    beforeEach(() => connectSite())

    function openTransaction(
      type:
        | 'sign-transaction'
        | 'sign-and-execute-transaction' = 'sign-transaction',
    ) {
      const postMessage = openAsPopup(
        encodeRequest({ payload: transactionPayload(type) }),
      )
      render(<DappRequestScreen />)
      return postMessage
    }

    it('shows the reviewed transaction, read from what the site sent', async () => {
      openTransaction()

      await screen.findByText('sign-transaction')
      await waitFor(() =>
        expect(mocks.approvalRequest).toEqual({
          transaction: '{"restored":true}',
          displayValue: '{"shown":true}',
          reviewValue: { commands: [] },
          chain: 'sui:testnet',
          account: { address: ADDRESS },
          dapp: expect.objectContaining({ origin: APP_ORIGIN }),
        }),
      )
      expect(mocks.parseTransactionBytes).toHaveBeenCalledWith('{"version":2}')
    })

    it('leaves nothing to sign when the transaction cannot be restored', async () => {
      mocks.parseTransactionBytes.mockResolvedValue({
        displayValue: '{"version":2}',
        reviewValue: undefined,
      })
      openTransaction()

      await waitFor(() =>
        expect(mocks.approvalRequest).toMatchObject({ transaction: null }),
      )
    })

    it('replies with the signature', async () => {
      mocks.signResult = {
        status: 'signed',
        bytes: 'Ynl0ZXM=',
        signature: 'sig',
      }
      const postMessage = openTransaction()

      fireEvent.click(await screen.findByText('Approve'))

      await waitFor(() =>
        expect(replyOf(postMessage)).toEqual({
          type: 'resolve',
          data: {
            type: 'sign-transaction',
            bytes: 'Ynl0ZXM=',
            signature: 'sig',
          },
        }),
      )
    })

    it('replies with the digest and effects once executed', async () => {
      mocks.signResult = {
        status: 'signed_and_executed',
        bytes: 'Ynl0ZXM=',
        signature: 'sig',
        digest: 'digest',
        effects: 'ZWZmZWN0cw==',
      }
      const postMessage = openTransaction('sign-and-execute-transaction')

      fireEvent.click(await screen.findByText('Approve'))

      await waitFor(() =>
        expect(replyOf(postMessage)).toEqual({
          type: 'resolve',
          data: {
            type: 'sign-and-execute-transaction',
            bytes: 'Ynl0ZXM=',
            signature: 'sig',
            digest: 'digest',
            effects: 'ZWZmZWN0cw==',
          },
        }),
      )
    })

    it('sends nothing while the transaction is being submitted', async () => {
      mocks.signResult = { status: 'submitting' }
      const postMessage = openTransaction('sign-and-execute-transaction')

      fireEvent.click(await screen.findByText('Approve'))

      await screen.findByText('execute-transaction')
      expect(postMessage).not.toHaveBeenCalled()
    })

    it('declining returns user_rejected', async () => {
      const postMessage = openTransaction()

      fireEvent.click(await screen.findByText('Reject'))

      await waitFor(() =>
        expect(replyOf(postMessage).reason).toBe('user_rejected: Declined'),
      )
    })

    it('a failure returns its code', async () => {
      mocks.signResult = {
        status: 'error',
        error: 'Check it before retrying',
        code: 'outcome_unknown',
      }
      const postMessage = openTransaction('sign-and-execute-transaction')

      fireEvent.click(await screen.findByText('Approve'))

      await waitFor(() =>
        expect(replyOf(postMessage).reason).toBe(
          'outcome_unknown: Check it before retrying',
        ),
      )
    })

    it('returns invalid_request when the transaction cannot be read', async () => {
      mocks.parseTransactionBytes.mockRejectedValue(new Error('bad'))
      const postMessage = openTransaction()

      await waitFor(() =>
        expect(replyOf(postMessage).reason).toBe(
          'invalid_request: This transaction could not be read.',
        ),
      )
    })
  })

  it('refuses a transaction from an unconnected site without showing it', async () => {
    const postMessage = openAsPopup(
      encodeRequest({ payload: transactionPayload() }),
    )
    render(<DappRequestScreen />)

    await waitFor(() =>
      expect(replyOf(postMessage).reason).toMatch(/^not_connected: /),
    )
    expect(screen.queryByText('Approve')).toBeNull()
  })
})
