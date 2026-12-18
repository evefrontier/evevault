import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DappErrorCode } from '#/types'
import {
  PersonalMessageApproval,
  type PersonalMessageApprovalRequest,
} from '../PersonalMessageApproval'

const { mockUseWalletSigningContext, mockUseSignPopupAuth } = vi.hoisted(
  () => ({
    mockUseWalletSigningContext: vi.fn(),
    mockUseSignPopupAuth: vi.fn(),
  }),
)

vi.mock('#/wallet', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/wallet')>()),
  useWalletSigningContext: mockUseWalletSigningContext,
}))

vi.mock('#/hooks/useSignPopupAuth', () => ({
  useSignPopupAuth: mockUseSignPopupAuth,
}))

vi.mock('../SignRequestView', () => ({
  SignRequestView: ({
    children,
    hasPending,
    loadingMessage,
    error,
    accountAddress,
    requireAcknowledgement,
    acknowledgementLabel,
    onApprove,
    onReject,
  }: {
    children: React.ReactNode
    hasPending: boolean
    loadingMessage: string
    error: string | null
    accountAddress?: string
    requireAcknowledgement?: boolean
    acknowledgementLabel?: string
    onApprove?: () => void
    onReject?: () => void
  }) => (
    <div>
      {!hasPending ? <span>{loadingMessage}</span> : children}
      {error && <span data-testid="error">{error}</span>}
      <span data-testid="account">{accountAddress}</span>
      {requireAcknowledgement && (
        <span data-testid="ack-required">{acknowledgementLabel}</span>
      )}
      <button data-testid="approve-btn" type="button" onClick={onApprove}>
        Approve
      </button>
      <button data-testid="reject-btn" type="button" onClick={onReject}>
        Reject
      </button>
    </div>
  ),
}))

const AUTH_STUB = {
  user: { id_token: 'tok' },
  ephemeralPublicKey: {},
  maxEpoch: 100,
  lock: vi.fn(() => Promise.resolve()),
}

function stubSigner(overrides: Record<string, unknown> = {}) {
  const sign = vi.fn().mockResolvedValue({
    bytes: 'bytes-from-signer',
    signature: 'sig-from-signer',
  })
  mockUseWalletSigningContext.mockReturnValue({
    chain: 'sui:testnet',
    isLocalnet: false,
    sign,
    ...overrides,
  })
  return sign
}

function renderApproval({
  request = {
    message: new TextEncoder().encode('Hello world'),
  } as PersonalMessageApprovalRequest | null,
  loadError = null as string | null,
  onResult = vi.fn(() => Promise.resolve(true)),
  onClose = vi.fn(),
} = {}) {
  render(
    <PersonalMessageApproval
      request={request}
      loadError={loadError}
      onResult={onResult}
      onClose={onClose}
    />,
  )
  return { onResult, onClose }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUseSignPopupAuth.mockReturnValue(AUTH_STUB)
  stubSigner()
})

describe('PersonalMessageApproval', () => {
  it('shows the loading message while there is no request', () => {
    renderApproval({ request: null })
    expect(screen.getByText('Loading message...')).toBeInTheDocument()
  })

  it('shows the load error', () => {
    renderApproval({ request: null, loadError: 'No pending message found' })
    expect(screen.getByTestId('error')).toHaveTextContent(
      'No pending message found',
    )
  })

  it('renders a readable message without asking for acknowledgement', () => {
    renderApproval({
      request: {
        message: new TextEncoder().encode('Sign in to Example\nNonce: 1'),
      },
    })
    expect(screen.getByText('Message')).toBeInTheDocument()
    expect(screen.queryByTestId('ack-required')).not.toBeInTheDocument()
  })

  it("shows the vault's own address", () => {
    const vaultAddress = `0x${'1'.repeat(64)}`
    stubSigner({ senderAddress: vaultAddress })
    renderApproval()
    expect(screen.getByTestId('account')).toHaveTextContent(vaultAddress)
  })

  it.each([
    ['bytes that are not UTF-8', [0x80, 0x81, 0x82], '80 81 82'],
    ['text with control characters', [0x68, 0x69, 0x00, 0x1b], '68 69 00 1b'],
    ['text with a C1 control', [0x68, 0xc2, 0x9b], '68 c2 9b'],
    ['text with a bidi override', [0x68, 0xe2, 0x80, 0xae], '68 e2 80 ae'],
    ['text with a zero-width space', [0x68, 0xe2, 0x80, 0x8b], '68 e2 80 8b'],
  ])('shows %s as hex and asks for acknowledgement', (_label, bytes, hex) => {
    renderApproval({ request: { message: new Uint8Array(bytes) } })
    expect(screen.getByText(hex)).toBeInTheDocument()
    expect(
      screen.getByText('Message (not text, shown as hex)'),
    ).toBeInTheDocument()
    expect(screen.getByTestId('ack-required')).toHaveTextContent(
      'not readable text',
    )
  })
})

describe('PersonalMessageApproval — signing', () => {
  it('signs, reports the result and closes', async () => {
    const sign = stubSigner()
    const message = new TextEncoder().encode('hello')
    const { onResult, onClose } = renderApproval({ request: { message } })
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => {
      expect(onResult).toHaveBeenCalledWith({
        status: 'signed',
        bytes: 'bytes-from-signer',
        signature: 'sig-from-signer',
      })
    })
    expect(onClose).toHaveBeenCalled()
    expect(sign).toHaveBeenCalledWith('PersonalMessage', message)
  })

  it('shows an error and stays open when the result is refused', async () => {
    const { onClose } = renderApproval({
      onResult: vi.fn(() => Promise.resolve(false)),
    })
    fireEvent.click(screen.getByTestId('approve-btn'))
    expect(await screen.findByTestId('error')).toHaveTextContent(
      'Failed to record the signing result. Please try again.',
    )
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows and reports the error when signing fails', async () => {
    stubSigner({ sign: vi.fn().mockRejectedValue(new Error('hw error')) })
    const { onResult, onClose } = renderApproval()
    fireEvent.click(screen.getByTestId('approve-btn'))
    expect(await screen.findByTestId('error')).toHaveTextContent('hw error')
    expect(onResult).toHaveBeenCalledWith({
      status: 'error',
      error: 'hw error',
      code: DappErrorCode.INTERNAL_ERROR,
    })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('reports a rejection and closes', async () => {
    const { onResult, onClose } = renderApproval()
    fireEvent.click(screen.getByTestId('reject-btn'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(onResult).toHaveBeenCalledWith({
      status: 'rejected',
      error: 'Message signing rejected by user',
    })
  })
})
