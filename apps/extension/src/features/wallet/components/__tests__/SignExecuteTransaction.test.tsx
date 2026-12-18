import { DappErrorCode } from '@evevault/shared/types'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockUseTransactionSigning,
  mockUseWalletSigningContext,
  mockAddressAliasModule,
  mockRecordCount,
  mockRecordDuration,
  mockTimedSuiRpc,
} = vi.hoisted(() => ({
  mockUseTransactionSigning: vi.fn(),
  mockUseWalletSigningContext: vi.fn(),
  mockAddressAliasModule: '0xaddress_alias_module',
  mockRecordCount: vi.fn(),
  mockRecordDuration: vi.fn(),
  mockTimedSuiRpc: vi.fn(<T,>(call: () => Promise<T>) => call()),
}))

vi.mock('@evevault/shared/telemetry', () => ({
  recordCount: mockRecordCount,
  recordDuration: mockRecordDuration,
  timedSuiRpc: mockTimedSuiRpc,
}))

vi.mock('@/features/wallet/hooks', async () => {
  const { SIMULATION_UNAVAILABLE_ACKNOWLEDGEMENT, simulationApproval } =
    await vi.importActual<
      typeof import('@/features/wallet/hooks/useTransactionSimulation')
    >('@/features/wallet/hooks/useTransactionSimulation')
  return {
    SIMULATION_UNAVAILABLE_ACKNOWLEDGEMENT,
    simulationApproval,
    useTransactionSigning: mockUseTransactionSigning,
    useTransactionSimulation: () => null,
  }
})

vi.mock('@evevault/shared/wallet', () => ({
  useWalletSigningContext: mockUseWalletSigningContext,
  ADDRESS_ALIAS_MODULE: mockAddressAliasModule,
}))

// mock useRequireAlias to keep the alias gate open and avoid loading shared's
// real queryClient (which the react-query mock below doesn't provide).
vi.mock('@evevault/shared', () => ({
  useRequireAlias: () => ({
    ensureAlias: () => Promise.resolve(true),
    aliasSetupModal: null,
  }),
}))

vi.mock('@/features/wallet/components/TransactionSimulationPanel', () => ({
  TransactionSimulationPanel: () => null,
}))

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: vi.fn(() => ({ invalidateQueries: vi.fn() })),
}))

vi.mock('@/features/wallet/components/parseExecResult', () => ({
  parseExecResult: vi.fn(() => ({
    digest: 'digest123',
    effects: 'effects123',
  })),
}))

vi.mock('@evevault/shared/screens', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@evevault/shared/screens')>()),
  SignRequestView: ({
    children,
    title,
    hasPending,
    loadingMessage,
    error,
    requireAcknowledgement,
    onApprove,
    onReject,
  }: {
    children: React.ReactNode
    title?: string
    hasPending: boolean
    loadingMessage: string
    error?: string | null
    requireAcknowledgement?: boolean
    onApprove?: () => void
    onReject?: () => void
  }) => (
    <div>
      {title && <span data-testid="title">{title}</span>}
      {!hasPending ? <span>{loadingMessage}</span> : children}
      {error && <span data-testid="error">{error}</span>}
      {requireAcknowledgement && (
        <span data-testid="ack-required">ack-required</span>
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

vi.mock('@/features/wallet/components/TransactionRiskPanel', () => ({
  TransactionRiskPanel: () => null,
}))

vi.mock('@evevault/shared/components', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@evevault/shared/components')>()
  return {
    ...actual,
    Text: ({ children }: { children: React.ReactNode }) => (
      <span>{children}</span>
    ),
  }
})

const defaultSuiClient = {
  executeTransaction: vi.fn(() => Promise.resolve({})),
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUseWalletSigningContext.mockReturnValue({
    suiClient: defaultSuiClient,
    isLocalnet: false,
    sign: vi.fn(),
    chain: 'sui:testnet',
  })
  mockUseTransactionSigning.mockReturnValue({
    pendingTransaction: null,
    loading: false,
    error: null,
    auth: {},
    handleReject: vi.fn(),
    withSigning: vi.fn(),
    storeResult: vi.fn(),
    suiClient: defaultSuiClient,
  })
})

import { parseExecResult } from '@/features/wallet/components/parseExecResult'
import SignAndExecuteTransaction from '../SignExecuteTransaction'

// Renders with a pending transaction and returns the onSign callback that
// approving hands to withSigning.
async function captureOnSign(executeTransaction: () => Promise<unknown>) {
  const execSuiClient = { executeTransaction: vi.fn(executeTransaction) }
  mockUseWalletSigningContext.mockReturnValue({
    suiClient: execSuiClient,
    isLocalnet: false,
    sign: vi.fn(),
    chain: 'sui:testnet',
  })
  let capturedCb:
    | ((result: Record<string, unknown>) => Promise<void>)
    | undefined
  mockUseTransactionSigning.mockReturnValue({
    pendingTransaction: {
      windowId: 1,
      requestId: 'r1',
      reviewValue: { commands: [], inputs: [] },
      displayValue: '{}',
      chain: 'sui:testnet',
      account: { address: '0xabc' },
    },
    loading: false,
    error: null,
    auth: {},
    handleReject: vi.fn(),
    withSigning: vi.fn(
      async (cb: (r: Record<string, unknown>) => Promise<void>) => {
        capturedCb = cb
      },
    ),
    storeResult: vi.fn(() => Promise.resolve(true)),
    suiClient: execSuiClient,
  })
  render(<SignAndExecuteTransaction />)
  fireEvent.click(screen.getByTestId('approve-btn'))
  await waitFor(() => expect(capturedCb).toBeDefined())
  return (result: Record<string, unknown>) =>
    (capturedCb as (r: Record<string, unknown>) => Promise<void>)(result)
}

describe('SignAndExecuteTransaction', () => {
  it('renders loading state when there is no pending transaction', () => {
    render(<SignAndExecuteTransaction />)
    expect(screen.getByText('Loading transaction...')).toBeInTheDocument()
  })

  it('renders with the correct title', () => {
    render(<SignAndExecuteTransaction />)
    expect(screen.getByTestId('title')).toHaveTextContent(
      'Sign and Execute Transaction',
    )
  })

  it('executes transaction and stores result when onSign is triggered', async () => {
    const storeResult = vi.fn(() => Promise.resolve(true))
    const execSuiClient = {
      executeTransaction: vi.fn(() =>
        Promise.resolve({ digest: 'd', effects: { v2: {} } }),
      ),
    }
    mockUseWalletSigningContext.mockReturnValue({
      suiClient: execSuiClient,
      isLocalnet: false,
      sign: vi.fn(),
      chain: 'sui:testnet',
    })
    const withSigning = vi.fn().mockImplementation(async (cb) => {
      await cb({ bytes: 'b64', signature: 'sig', txb: {}, windowId: 1 })
    })
    mockUseTransactionSigning.mockReturnValue({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        reviewValue: { commands: [], inputs: [] },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
      loading: false,
      error: null,
      auth: {},
      handleReject: vi.fn(),
      withSigning,
      storeResult,
      suiClient: execSuiClient,
    })
    render(<SignAndExecuteTransaction />)
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => {
      expect(storeResult).toHaveBeenCalledWith({
        status: 'signed_and_executed',
        bytes: 'b64',
        signature: 'sig',
        digest: 'digest123',
        effects: 'effects123',
      })
    })
    // The submitting marker is stored before the transaction is sent.
    expect(storeResult).toHaveBeenNthCalledWith(1, { status: 'submitting' })
    expect(storeResult.mock.invocationCallOrder[0]).toBeLessThan(
      execSuiClient.executeTransaction.mock.invocationCallOrder[0],
    )
  })

  it.each([
    ['returns false', () => Promise.resolve(false)],
    ['throws', () => Promise.reject(new Error('storage down'))],
  ])('reports an unknown outcome when recording the executed result %s', async (_, record) => {
    const storeResult = vi.fn((result: Record<string, unknown>) =>
      result.status === 'submitting' ? Promise.resolve(true) : record(),
    )
    const execSuiClient = {
      executeTransaction: vi.fn(() =>
        Promise.resolve({ digest: 'd', effects: { v2: {} } }),
      ),
    }
    mockUseWalletSigningContext.mockReturnValue({
      suiClient: execSuiClient,
      isLocalnet: false,
      sign: vi.fn(),
      chain: 'sui:testnet',
    })
    let capturedCb:
      | ((result: Record<string, unknown>) => Promise<void>)
      | undefined
    const withSigning = vi
      .fn()
      .mockImplementation(
        async (cb: (r: Record<string, unknown>) => Promise<void>) => {
          capturedCb = cb
        },
      )
    mockUseTransactionSigning.mockReturnValue({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        reviewValue: { commands: [], inputs: [] },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
      loading: false,
      error: null,
      auth: {},
      handleReject: vi.fn(),
      withSigning,
      storeResult,
      suiClient: execSuiClient,
    })
    render(<SignAndExecuteTransaction />)
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => expect(capturedCb).toBeDefined())
    await expect(
      capturedCb!({ bytes: 'b64', signature: 'sig', txb: {}, windowId: 1 }),
    ).rejects.toMatchObject({
      code: DappErrorCode.OUTCOME_UNKNOWN,
      message:
        'Transaction digest123 was submitted, but its result could not be recorded. Check it before retrying.',
    })
  })

  describe('telemetry', () => {
    const signed = { bytes: 'b64', signature: 'sig', txb: {}, windowId: 1 }

    it('records success and the time since submission', async () => {
      const onSign = await captureOnSign(() =>
        Promise.resolve({ $kind: 'Transaction' }),
      )

      await onSign(signed)
      expect(mockTimedSuiRpc).toHaveBeenCalledTimes(1)
      expect(mockRecordCount).toHaveBeenCalledWith('vault_tx_submit_total', {
        source: 'dapp',
        outcome: 'success',
      })
      expect(mockRecordDuration).toHaveBeenCalledWith(
        'vault_tx_confirm_seconds',
        { source: 'dapp' },
        expect.any(Number),
      )
    })

    it('records an rpc error when submitting fails', async () => {
      const onSign = await captureOnSign(() =>
        Promise.reject(new Error('rpc down')),
      )

      // The transaction may have reached the network.
      await expect(onSign(signed)).rejects.toMatchObject({
        code: DappErrorCode.OUTCOME_UNKNOWN,
        message: 'rpc down',
      })
      expect(mockRecordCount).toHaveBeenCalledWith('vault_tx_submit_total', {
        source: 'dapp',
        outcome: 'rpc_error',
      })
    })

    it.each([
      ['FailedTransaction', 'onchain_failure', undefined],
      ['Transaction', 'rpc_error', DappErrorCode.OUTCOME_UNKNOWN],
    ])('records a %s result that fails to parse as %s', async (kind, outcome, code) => {
      vi.mocked(parseExecResult).mockImplementationOnce(() => {
        throw new Error('unparseable')
      })
      const onSign = await captureOnSign(() => Promise.resolve({ $kind: kind }))

      const rejection = await onSign(signed).catch((error: unknown) => error)
      // A transaction that failed on chain ran, so only an unreadable result
      // leaves the outcome unknown.
      expect(rejection).toMatchObject({ message: 'unparseable' })
      expect((rejection as { code?: unknown }).code).toBe(code)
      expect(mockRecordCount).toHaveBeenCalledWith('vault_tx_submit_total', {
        source: 'dapp',
        outcome,
      })
    })
  })
})
