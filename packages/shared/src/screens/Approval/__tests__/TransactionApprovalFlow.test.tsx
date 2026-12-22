import { addAddressAliasTx } from '@evefrontier/wallet-core/address-alias'
import { Transaction } from '@mysten/sui/transactions'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ADDRESS_ALIAS_SIGNING_BLOCKED } from '#/wallet/aliasCall'

const { mockUseTransactionSigning, mockUseTransactionSimulation } = vi.hoisted(
  () => ({
    mockUseTransactionSigning: vi.fn(),
    mockUseTransactionSimulation: vi.fn(),
  }),
)

vi.mock('../useTransactionApproval', () => ({
  useTransactionApproval: mockUseTransactionSigning,
}))

vi.mock('#/wallet/hooks/useTransactionSimulation', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('#/wallet/hooks/useTransactionSimulation')
  >()),
  useTransactionSimulation: mockUseTransactionSimulation,
}))

vi.mock('#/wallet', () => ({
  useWalletSigningContext: () => ({ suiClient: {}, chain: 'sui:testnet' }),
}))

vi.mock('#/screens/AliasRecoverySetupScreen/useRequireAlias', () => ({
  useRequireAlias: () => ({
    ensureAlias: () => Promise.resolve(true),
    aliasSetupModal: null,
  }),
}))

vi.mock('../TransactionSimulationPanel', () => ({
  TransactionSimulationPanel: ({ state }: { state: unknown }) => (
    <div data-testid="simulation-panel">{JSON.stringify(state)}</div>
  ),
}))

vi.mock('../SignRequestView', () => ({
  SignRequestView: ({
    children,
    title,
    hasPending,
    loadingMessage,
    error,
    requireAcknowledgement,
    acknowledgementLabel,
    approvePending,
    onApprove,
    onReject,
    approveBlockedReason,
  }: {
    children: React.ReactNode
    title?: string
    hasPending: boolean
    loadingMessage: string
    error?: string | null
    requireAcknowledgement?: boolean
    acknowledgementLabel?: string
    approvePending?: boolean
    approveBlockedReason?: string | null
    onApprove?: () => void
    onReject?: () => void
  }) => (
    <div>
      {title && <span data-testid="title">{title}</span>}
      {!hasPending ? <span>{loadingMessage}</span> : children}
      {error && <span data-testid="error">{error}</span>}
      {approveBlockedReason && (
        <span data-testid="approve-blocked-reason">{approveBlockedReason}</span>
      )}
      {requireAcknowledgement && (
        <span data-testid="ack-required">{acknowledgementLabel}</span>
      )}
      <button
        data-testid="approve-btn"
        type="button"
        disabled={!!approveBlockedReason || !!approvePending}
        onClick={onApprove}
      >
        Approve
      </button>
      <button data-testid="reject-btn" type="button" onClick={onReject}>
        Reject
      </button>
    </div>
  ),
}))

vi.mock('../TransactionRiskPanel', () => ({
  TransactionRiskPanel: ({ findings }: { findings: unknown[] }) => (
    <div data-testid="risk-panel">{findings.length} findings</div>
  ),
}))

vi.mock('#/components', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/components')>()
  return {
    ...actual,
    Text: ({ children }: { children: React.ReactNode }) => (
      <span>{children}</span>
    ),
  }
})

function stubSigning(overrides: Record<string, unknown> = {}) {
  mockUseTransactionSigning.mockReturnValue({
    pendingTransaction: null,
    loading: false,
    error: null,
    auth: {},
    handleReject: vi.fn(),
    withSigning: vi.fn(),
    storeResult: vi.fn(),
    suiClient: {},
    ...overrides,
  })
}

const APPROVAL_PROPS = { request: null, onResult: vi.fn(), onClose: vi.fn() }

const SUCCESS_STATE = { status: 'ready', simulation: { status: 'success' } }

// A serialized transaction with no commands.
const PLAIN_TRANSACTION = new Transaction().serialize()

beforeEach(() => {
  vi.clearAllMocks()
  mockUseTransactionSimulation.mockReturnValue(null)
})

describe('TransactionApprovalFlow', () => {
  it('shows loading state when there is no pending transaction', () => {
    stubSigning()
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(screen.getByText('Loading transaction...')).toBeInTheDocument()
  })

  it('renders Outcome and Payload tabs, Outcome active, when pending', () => {
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        reviewValue: { commands: [], inputs: [] }, // no findings → no Warnings tab
        displayValue: '{"test":true}',
        chain: 'sui:testnet',
        dapp: undefined,
        account: { address: '0xabc' },
      },
    })
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(screen.getByRole('tab', { name: 'Outcome' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Payload' })).toBeInTheDocument()
    expect(
      screen.queryByRole('tab', { name: /Warnings/ }),
    ).not.toBeInTheDocument()
    // Outcome is the default tab, so its content is mounted.
    expect(screen.getByTestId('simulation-panel')).toBeInTheDocument()
  })

  it('adds a Warnings tab that reveals the risk panel when there are findings', () => {
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        reviewValue: { commands: [{ MoveCall: {} }], inputs: [] }, // warning finding
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
    })
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    const warningsTab = screen.getByRole('tab', { name: /Warnings/ })
    expect(warningsTab).toBeInTheDocument()
    // Risk panel lives in the (inactive) Warnings tab until it's selected.
    expect(screen.queryByTestId('risk-panel')).not.toBeInTheDocument()
    fireEvent.click(warningsTab)
    expect(screen.getByTestId('risk-panel')).toBeInTheDocument()
  })

  it('requires acknowledgement for danger-class findings', () => {
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        reviewValue: undefined, // → unverified → danger
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
    })
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(screen.getByTestId('ack-required')).toBeInTheDocument()
  })

  it('does not require acknowledgement for warning-only findings', () => {
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        reviewValue: { commands: [{ MoveCall: {} }], inputs: [] },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
    })
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('ack-required')).not.toBeInTheDocument()
  })

  it('requires acknowledgement when the simulation predicts failure', () => {
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        reviewValue: { commands: [], inputs: [] }, // clean static review
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
    })
    mockUseTransactionSimulation.mockReturnValue({
      status: 'ready',
      simulation: {
        status: 'failure',
        error: 'MoveAbort',
        digest: 'd',
        gas: { computation: '0', storage: '0', rebate: '0', net: '0.001' },
        balanceChanges: [],
        changedObjects: [],
        events: [],
      },
    })
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(screen.getByTestId('ack-required')).toBeInTheDocument()
  })

  it.each([
    ['has not started', null],
    ['is still running', { status: 'loading' }],
  ])('keeps Approve disabled while the simulation %s', (_label, state) => {
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        transaction: PLAIN_TRANSACTION,
        reviewValue: { commands: [], inputs: [] },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
    })
    mockUseTransactionSimulation.mockReturnValue(state)
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(screen.getByTestId('approve-btn')).toBeDisabled()
    expect(
      screen.queryByTestId('approve-blocked-reason'),
    ).not.toBeInTheDocument()
  })

  it('requires acknowledgement when the simulation could not run', () => {
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        transaction: PLAIN_TRANSACTION,
        reviewValue: { commands: [], inputs: [] },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
    })
    mockUseTransactionSimulation.mockReturnValue({
      status: 'unavailable',
      reason: 'network down',
    })
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(screen.getByTestId('approve-btn')).toBeEnabled()
    expect(screen.getByTestId('ack-required')).toHaveTextContent(
      'could not be simulated',
    )
  })

  it('warns and requires acknowledgement when the dApp set a gas budget above 1 SUI', () => {
    const transaction = new Transaction()
    transaction.setGasBudget(50_000_000_000n)
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        transaction: transaction.serialize(),
        reviewValue: { commands: [], inputs: [] },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
    })
    mockUseTransactionSimulation.mockReturnValue(SUCCESS_STATE)
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(screen.getByTestId('high-gas-budget')).toHaveTextContent('50 SUI')
    expect(screen.getByTestId('ack-required')).toHaveTextContent(
      'up to 50 SUI on gas',
    )
  })

  it.each([
    ['no gas budget', undefined],
    ['a gas budget of 1 SUI', 1_000_000_000n],
  ])('does not warn about gas when the dApp set %s', (_label, budget) => {
    const transaction = new Transaction()
    if (budget !== undefined) transaction.setGasBudget(budget)
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        transaction: transaction.serialize(),
        reviewValue: { commands: [], inputs: [] },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
    })
    mockUseTransactionSimulation.mockReturnValue(SUCCESS_STATE)
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('high-gas-budget')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ack-required')).not.toBeInTheDocument()
  })

  it('does not require acknowledgement when the simulation succeeds', () => {
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        reviewValue: { commands: [], inputs: [] },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
    })
    mockUseTransactionSimulation.mockReturnValue({
      status: 'ready',
      simulation: {
        status: 'success',
        digest: 'd',
        gas: { computation: '0', storage: '0', rebate: '0', net: '0.001' },
        balanceChanges: [],
        changedObjects: [],
        events: [],
      },
    })
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('ack-required')).not.toBeInTheDocument()
  })

  it('hands the request and callbacks to the approval hook', () => {
    stubSigning()
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    expect(mockUseTransactionSigning).toHaveBeenCalledWith(APPROVAL_PROPS)
  })

  it('passes the title through to SignRequestView', () => {
    stubSigning()
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Custom Title"
        onSign={vi.fn()}
      />,
    )
    expect(screen.getByTestId('title')).toHaveTextContent('Custom Title')
  })

  it('calls handleReject when Reject is clicked', () => {
    const handleReject = vi.fn()
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        reviewValue: { commands: [], inputs: [] },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
      handleReject,
    })
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('reject-btn'))
    expect(handleReject).toHaveBeenCalledTimes(1)
  })

  it('calls withSigning (via handleApprove) when Approve is clicked', async () => {
    const withSigning = vi.fn()
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        reviewValue: { commands: [], inputs: [] },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
      withSigning,
    })
    const onSign = vi.fn()
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={onSign}
      />,
    )
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() =>
      expect(withSigning).toHaveBeenCalledWith(expect.any(Function)),
    )
  })

  it('warns, defaults to Warnings, and disables Approve when the pending tx contains an alias call', async () => {
    const aliasTx = await addAddressAliasTx(
      `0x${'a'.repeat(64)}`,
      `0x${'b'.repeat(64)}`,
      `0x${'c'.repeat(64)}`,
    ).toJSON({ restrictedMoveCalls: [] })
    const withSigning = vi.fn()
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        transaction: aliasTx,
        // The alias MoveCall yields a danger "Modifies address aliases" finding.
        reviewValue: {
          commands: [{ MoveCall: { package: '0x2', module: 'address_alias' } }],
          inputs: [],
        },
        displayValue: '{}',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
      withSigning,
    })
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )

    expect(screen.getByTestId('approve-blocked-reason')).toHaveTextContent(
      ADDRESS_ALIAS_SIGNING_BLOCKED,
    )
    expect(screen.getByTestId('approve-btn')).toBeDisabled()

    // Warnings is the default tab (not Outcome), so its risk panel is mounted.
    expect(screen.getByRole('tab', { name: /Warnings/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Outcome' })).toHaveAttribute(
      'aria-selected',
      'false',
    )
    expect(screen.getByTestId('risk-panel')).toBeInTheDocument()

    // Even if the click fires, signing is refused.
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => expect(withSigning).not.toHaveBeenCalled())
  })

  it('disables Approve but keeps the payload and Reject when the transaction could not be restored', async () => {
    const withSigning = vi.fn()
    const handleReject = vi.fn()
    stubSigning({
      pendingTransaction: {
        windowId: 1,
        requestId: 'r1',
        transaction: null,
        displayValue: '"not a transaction"',
        chain: 'sui:testnet',
        account: { address: '0xabc' },
      },
      withSigning,
      handleReject,
    })
    render(
      <TransactionApprovalFlow
        {...APPROVAL_PROPS}
        title="Sign Transaction"
        onSign={vi.fn()}
      />,
    )

    expect(screen.getByTestId('approve-blocked-reason')).toHaveTextContent(
      UNREADABLE_TRANSACTION_BLOCKED,
    )
    expect(screen.getByTestId('approve-btn')).toBeDisabled()
    expect(screen.getByRole('tab', { name: 'Payload' })).toBeInTheDocument()
    expect(mockUseTransactionSimulation).toHaveBeenCalledWith(
      expect.objectContaining({ payload: null }),
    )

    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => expect(withSigning).not.toHaveBeenCalled())

    fireEvent.click(screen.getByTestId('reject-btn'))
    expect(handleReject).toHaveBeenCalled()
  })
})

// Keep the import here so vi.mock hoisting works correctly with dynamic import below
import {
  TransactionApprovalFlow,
  UNREADABLE_TRANSACTION_BLOCKED,
} from '../TransactionApprovalFlow'
