import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConnectApproval } from '../ConnectApproval'

const { mockUseSignPopupAuth } = vi.hoisted(() => ({
  mockUseSignPopupAuth: vi.fn(),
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
    onApprove,
    onReject,
  }: {
    children: React.ReactNode
    hasPending: boolean
    loadingMessage: string
    error: string | null
    onApprove?: () => void
    onReject?: () => void
  }) => (
    <div>
      {!hasPending ? <span>{loadingMessage}</span> : children}
      {error && <span data-testid="error">{error}</span>}
      <button data-testid="approve-btn" type="button" onClick={onApprove}>
        Approve
      </button>
      <button data-testid="reject-btn" type="button" onClick={onReject}>
        Reject
      </button>
    </div>
  ),
}))

const REQUEST = {
  chain: 'sui:testnet' as const,
  dapp: { origin: 'https://a-very-long-subdomain.example.com' },
}

function renderApproval({
  request = REQUEST as typeof REQUEST | null,
  onResult = vi.fn(() => Promise.resolve(true)),
  onClose = vi.fn(),
} = {}) {
  render(
    <ConnectApproval request={request} onResult={onResult} onClose={onClose} />,
  )
  return { onResult, onClose }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUseSignPopupAuth.mockReturnValue({ lock: vi.fn() })
})

describe('ConnectApproval', () => {
  it('shows the loading message while there is no request', () => {
    renderApproval({ request: null })
    expect(
      screen.getByText('Loading connection request...'),
    ).toBeInTheDocument()
  })

  it('shows the whole origin', () => {
    renderApproval()
    expect(screen.getByTestId('connect-origin')).toHaveTextContent(
      REQUEST.dapp.origin,
    )
  })

  it('reports the approval and closes', async () => {
    const { onResult, onClose } = renderApproval()
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(onResult).toHaveBeenCalledWith({ status: 'connected' })
  })

  it('shows an error and stays open when the approval is refused', async () => {
    const { onClose } = renderApproval({
      onResult: vi.fn(() => Promise.resolve(false)),
    })
    fireEvent.click(screen.getByTestId('approve-btn'))
    expect(await screen.findByTestId('error')).toHaveTextContent(
      'Failed to record the approval. Please try again.',
    )
    expect(onClose).not.toHaveBeenCalled()
  })

  it('reports a rejection and closes', async () => {
    const { onResult, onClose } = renderApproval()
    fireEvent.click(screen.getByTestId('reject-btn'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(onResult).toHaveBeenCalledWith({
      status: 'rejected',
      error: 'Connection rejected by user',
    })
  })

  it('shows an error and stays open when the rejection is refused', async () => {
    const { onClose } = renderApproval({
      onResult: vi.fn(() => Promise.resolve(false)),
    })
    fireEvent.click(screen.getByTestId('reject-btn'))
    expect(await screen.findByTestId('error')).toHaveTextContent(
      'Failed to reject connection',
    )
    expect(onClose).not.toHaveBeenCalled()
  })
})
