import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockUsePendingSignAction, mockUseWalletSigningContext } = vi.hoisted(
  () => ({
    mockUsePendingSignAction: vi.fn(),
    mockUseWalletSigningContext: vi.fn(),
  }),
)

vi.mock('@/features/wallet/hooks', () => ({
  usePendingSignAction: mockUsePendingSignAction,
}))

vi.mock('@evevault/shared/wallet', () => ({
  useWalletSigningContext: mockUseWalletSigningContext,
}))

vi.mock('@/features/wallet/components/SignRequestView', () => ({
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

vi.mock('@evevault/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@evevault/shared/utils')>()
  return {
    ...actual,
    createLogger: () => ({
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      debug: vi.fn(),
    }),
    toErrorMessage: (e: unknown, fallback: string) =>
      e instanceof Error ? e.message : fallback,
  }
})

const AUTH_STUB = {
  user: {},
  ephemeralPublicKey: {},
  maxEpoch: 100,
  getZkProof: vi.fn(),
}

function stubPending(
  pending: Record<string, unknown> | null,
  overrides: Record<string, unknown> = {},
) {
  mockUsePendingSignAction.mockReturnValue({
    pending,
    loading: false,
    setLoading: vi.fn(),
    error: null,
    setError: vi.fn(),
    auth: AUTH_STUB,
    handleReject: vi.fn(),
    recoverIfLocked: vi.fn(() => Promise.resolve(false)),
    storeResult: vi.fn(() => Promise.resolve(true)),
    storeErrorResult: vi.fn(() => Promise.resolve(true)),
    ...overrides,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUseWalletSigningContext.mockReturnValue({
    chain: 'sui:testnet',
    isLocalnet: false,
    sign: vi.fn(),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

// Lazy import the component after mocks are set up
async function renderSignPersonalMessage() {
  const { default: SignPersonalMessage } = await import(
    '../SignPersonalMessage'
  )
  return render(<SignPersonalMessage />)
}

describe('SignPersonalMessage', () => {
  it('shows loading message when there is no pending message', async () => {
    stubPending(null)
    await renderSignPersonalMessage()
    expect(screen.getByText('Loading message...')).toBeInTheDocument()
  })

  it('decodes and renders a Uint8Array message', async () => {
    const message = new TextEncoder().encode('Hello world')
    stubPending({
      windowId: 1,
      requestId: 'r1',
      message,
      account: { address: '0xabc' },
    })
    await renderSignPersonalMessage()
    expect(screen.getByText('Hello world')).toBeInTheDocument()
  })

  it("shows the vault's own address, not the one the page sent", async () => {
    const vaultAddress = `0x${'1'.repeat(64)}`
    mockUseWalletSigningContext.mockReturnValue({
      chain: 'sui:testnet',
      isLocalnet: false,
      sign: vi.fn(),
      senderAddress: vaultAddress,
    })
    stubPending({
      windowId: 1,
      requestId: 'r1',
      message: new TextEncoder().encode('Hello world'),
      account: { address: `0x${'2'.repeat(64)}` },
    })

    await renderSignPersonalMessage()

    expect(screen.getByTestId('account')).toHaveTextContent(vaultAddress)
  })

  it('decodes a number-array message (post-browser-storage serialization)', async () => {
    const encoded = Array.from(new TextEncoder().encode('Array msg'))
    stubPending({
      windowId: 1,
      requestId: 'r1',
      message: encoded,
      account: { address: '0xabc' },
    })
    await renderSignPersonalMessage()
    expect(screen.getByText('Array msg')).toBeInTheDocument()
  })

  it('decodes a plain-object message with numeric keys', async () => {
    const text = 'Object msg'
    const bytes = new TextEncoder().encode(text)
    // browser.storage serialises Uint8Array as { '0': 72, '1': 101, ... }
    const objectMsg = Object.fromEntries(
      [...bytes].map((v, i) => [String(i), v]),
    )
    stubPending({
      windowId: 1,
      requestId: 'r1',
      message: objectMsg,
      account: { address: '0xabc' },
    })
    await renderSignPersonalMessage()
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('does not ask for acknowledgement for a readable message', async () => {
    stubPending({
      windowId: 1,
      requestId: 'r1',
      message: new TextEncoder().encode('Sign in to Example\nNonce: 1'),
      account: { address: '0xabc' },
    })
    await renderSignPersonalMessage()
    expect(screen.getByText('Message')).toBeInTheDocument()
    expect(screen.queryByTestId('ack-required')).not.toBeInTheDocument()
  })

  it.each([
    ['bytes that are not UTF-8', [0x80, 0x81, 0x82], '80 81 82'],
    ['text with control characters', [0x68, 0x69, 0x00, 0x1b], '68 69 00 1b'],
    ['text with a C1 control', [0x68, 0xc2, 0x9b], '68 c2 9b'],
    ['text with a bidi override', [0x68, 0xe2, 0x80, 0xae], '68 e2 80 ae'],
    ['text with a zero-width space', [0x68, 0xe2, 0x80, 0x8b], '68 e2 80 8b'],
  ])('shows %s as hex and asks for acknowledgement', async (_label, bytes, hex) => {
    stubPending({
      windowId: 1,
      requestId: 'r1',
      message: new Uint8Array(bytes),
      account: { address: '0xabc' },
    })
    await renderSignPersonalMessage()
    expect(screen.getByText(hex)).toBeInTheDocument()
    expect(
      screen.getByText('Message (not text, shown as hex)'),
    ).toBeInTheDocument()
    expect(screen.getByTestId('ack-required')).toHaveTextContent(
      'not readable text',
    )
  })
})

describe('SignPersonalMessage — signing', () => {
  beforeEach(() => {
    vi.spyOn(window, 'close').mockImplementation(() => {})
  })

  it('signs successfully and closes the window', async () => {
    const message = new TextEncoder().encode('hello')
    const storeResult = vi.fn(() => Promise.resolve(true))
    const sign = vi.fn().mockResolvedValue({
      bytes: 'bytes-from-signer',
      signature: 'sig-from-signer',
    })
    mockUseWalletSigningContext.mockReturnValue({
      chain: 'sui:testnet',
      isLocalnet: false,
      sign,
    })
    stubPending(
      { windowId: 1, requestId: 'r1', message, account: { address: '0xabc' } },
      {
        storeResult,
        auth: {
          user: { id_token: 'tok' },
          ephemeralPublicKey: {},
          maxEpoch: 100,
        },
      },
    )
    await renderSignPersonalMessage()
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => {
      expect(storeResult).toHaveBeenCalledWith({
        status: 'signed',
        bytes: 'bytes-from-signer',
        signature: 'sig-from-signer',
      })
    })
    expect(window.close).toHaveBeenCalled()
    expect(sign).toHaveBeenCalledWith('PersonalMessage', expect.any(Uint8Array))
  })

  it('sets error when storeResult returns false', async () => {
    const message = new TextEncoder().encode('test')
    const setError = vi.fn()
    const storeResult = vi.fn(() => Promise.resolve(false))
    const sign = vi.fn().mockResolvedValue({ bytes: 'b', signature: 's' })
    mockUseWalletSigningContext.mockReturnValue({
      chain: 'sui:testnet',
      isLocalnet: false,
      sign,
    })
    stubPending(
      { windowId: 1, requestId: 'r1', message, account: { address: '0xabc' } },
      {
        setError,
        storeResult,
        auth: {
          user: { id_token: 'tok' },
          ephemeralPublicKey: {},
          maxEpoch: 100,
        },
      },
    )
    await renderSignPersonalMessage()
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => {
      expect(setError).toHaveBeenCalledWith(
        'Failed to record the signing result. Please try again.',
      )
    })
    expect(window.close).not.toHaveBeenCalled()
  })

  it('sets error and records error result when signing fails', async () => {
    const setError = vi.fn()
    const storeErrorResult = vi.fn(() => Promise.resolve(true))
    const sign = vi.fn().mockRejectedValue(new Error('hw error'))
    const message = new TextEncoder().encode('test')
    mockUseWalletSigningContext.mockReturnValue({
      chain: 'sui:testnet',
      isLocalnet: false,
      sign,
    })
    stubPending(
      { windowId: 1, requestId: 'r1', message, account: { address: '0xabc' } },
      {
        setError,
        storeErrorResult,
        auth: {
          user: { id_token: 'tok' },
          ephemeralPublicKey: {},
          maxEpoch: 100,
        },
        loading: false,
      },
    )
    await renderSignPersonalMessage()
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => {
      expect(setError).toHaveBeenCalledWith('hw error')
      expect(storeErrorResult).toHaveBeenCalledWith('hw error')
    })
    expect(window.close).not.toHaveBeenCalled()
  })
})
