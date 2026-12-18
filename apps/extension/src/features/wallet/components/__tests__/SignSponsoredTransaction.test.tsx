import { DappErrorCode } from '@evevault/shared/types'
import { parseTransactionBytes } from '@evevault/shared/utils'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADDRESS_ALIAS_SIGNING_BLOCKED } from '../../aliasCallGuard'
import {
  getSponsoredApproveError,
  parsePendingSponsoredAction,
} from '../SignSponsoredTransaction'

const {
  mockUsePendingSignAction,
  mockUseWalletSigningContext,
  mockUseTransactionSimulation,
  mockAddressAliasModule,
  mockContainsAlias,
} = vi.hoisted(() => ({
  mockUsePendingSignAction: vi.fn(),
  mockUseWalletSigningContext: vi.fn(),
  mockUseTransactionSimulation: vi.fn(),
  mockAddressAliasModule: '0xaddress_alias_module',
  mockContainsAlias: vi.fn(),
}))

vi.mock('../../aliasCallGuard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../aliasCallGuard')>()
  return {
    ...actual,
    transactionContainsAddressAliasCall: mockContainsAlias,
  }
})

vi.mock('@/features/wallet/hooks', async () => {
  const { SIMULATION_UNAVAILABLE_ACKNOWLEDGEMENT, simulationApproval } =
    await vi.importActual<
      typeof import('@/features/wallet/hooks/useTransactionSimulation')
    >('@/features/wallet/hooks/useTransactionSimulation')
  const { signingErrorCode } = await vi.importActual<
    typeof import('@/features/wallet/hooks/usePendingSignAction')
  >('@/features/wallet/hooks/usePendingSignAction')
  return {
    SIMULATION_UNAVAILABLE_ACKNOWLEDGEMENT,
    simulationApproval,
    signingErrorCode,
    UNREADABLE_TRANSACTION_BLOCKED: 'unreadable transaction',
    usePendingSignAction: mockUsePendingSignAction,
    useTransactionSimulation: mockUseTransactionSimulation,
  }
})

vi.mock('@/features/wallet/components/TransactionSimulationPanel', () => ({
  TransactionSimulationPanel: () => null,
}))

vi.mock('@evevault/shared/wallet', async (importOriginal) => ({
  isAliasEnforcementError: (
    await importOriginal<typeof import('@evevault/shared/wallet')>()
  ).isAliasEnforcementError,
  useWalletSigningContext: mockUseWalletSigningContext,
  ADDRESS_ALIAS_MODULE: mockAddressAliasModule,
  isAliasEnforcementFeatureEnabled: () => false,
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
    parseTransactionBytes: vi.fn(async () => ({
      displayValue: '{}',
      reviewValue: { commands: [] },
    })),
  }
})

vi.mock('@evevault/shared/screens', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@evevault/shared/screens')>()),
  SignRequestView: ({
    children,
    hasPending,
    loadingMessage,
    error,
    requireAcknowledgement,
    acknowledgementLabel,
    approveBlockedReason,
    approvePending,
    onApprove,
    onReject,
  }: {
    children: React.ReactNode
    hasPending: boolean
    loadingMessage: string
    error: string | null
    requireAcknowledgement?: boolean
    acknowledgementLabel?: string
    approveBlockedReason?: string | null
    approvePending?: boolean
    onApprove?: () => void
    onReject?: () => void
  }) => (
    <div>
      {!hasPending ? <span>{loadingMessage}</span> : children}
      {error && <span data-testid="error">{error}</span>}
      {approveBlockedReason && (
        <span data-testid="approve-blocked-reason">{approveBlockedReason}</span>
      )}
      {requireAcknowledgement && (
        <span data-testid="ack-required">ack-required</span>
      )}
      {acknowledgementLabel && (
        <span data-testid="ack-label">{acknowledgementLabel}</span>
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

const AUTH_STUB = {
  user: { id_token: 'tok' },
  ephemeralPublicKey: {},
  maxEpoch: 100,
  getZkProof: vi.fn(),
}

function stubPending(
  pending: Record<string, unknown> | null,
  overrides: Record<string, unknown> = {},
) {
  mockUsePendingSignAction.mockReturnValue({
    // Decodable unless a test says otherwise.
    pending: pending && { readable: true, ...pending },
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
  mockContainsAlias.mockReturnValue(false)
  mockUseWalletSigningContext.mockReturnValue({
    isLocalnet: false,
    sign: vi.fn(),
  })
  mockUseTransactionSimulation.mockReturnValue({
    status: 'ready',
    simulation: { status: 'success' },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function renderSignSponsored() {
  const { default: SignSponsoredTransaction } = await import(
    '../SignSponsoredTransaction'
  )
  return render(<SignSponsoredTransaction />)
}

describe('SignSponsoredTransaction', () => {
  it('shows loading state when there is no pending action', async () => {
    stubPending(null)
    await renderSignSponsored()
    expect(screen.getByText('Loading...')).toBeInTheDocument()
  })

  it.each([
    ['liminality', 'liminality'],
    ['unknown-tenant', undefined],
  ])('simulates with JWT tenant %s as %s', async (tenant, expected) => {
    stubPending({
      windowId: 1,
      requestId: 'req-1',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-1',
      sponsoredAction: 'set-power-grid',
      entityId: '42',
      on: false,
      chain: 'sui:testnet',
      tenant,
    })
    await renderSignSponsored()
    expect(mockUseTransactionSimulation).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: expected }),
    )
  })

  it('shows pending sponsored action details when loaded', async () => {
    stubPending({
      windowId: 1,
      requestId: 'req-1',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-1',
      sponsoredAction: 'set-power-grid',
      entityId: '42',
      on: false,
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByText('set-power-grid')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText('Off')).toBeInTheDocument()
  })

  it('shows manifest details when loaded', async () => {
    stubPending({
      windowId: 1,
      requestId: 'req-manifest',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-manifest',
      sponsoredAction: 'manifest-add-characters',
      manifestId: '0x5a6b',
      characterIds: [3000010, 3000011],
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByText('manifest-add-characters')).toBeInTheDocument()
    expect(screen.getByText('0x5a6b')).toBeInTheDocument()
    expect(screen.getByText('3000010, 3000011')).toBeInTheDocument()
    expect(screen.queryByText('Entity')).not.toBeInTheDocument()
  })

  it('shows metadata fields when present', async () => {
    stubPending({
      windowId: 1,
      requestId: 'req-2',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-2',
      metadata: {
        url: 'https://example.com',
        name: 'My Item',
        description: 'Desc',
      },
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByText('https://example.com')).toBeInTheDocument()
    expect(screen.getByText('My Item')).toBeInTheDocument()
    expect(screen.getByText('Desc')).toBeInTheDocument()
  })

  it('marks empty metadata fields as cleared', async () => {
    stubPending({
      windowId: 1,
      requestId: 'req-2b',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-2b',
      sponsoredAction: 'update-metadata',
      entityId: '42',
      metadata: { name: 'My Item', description: '', url: '' },
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByText('My Item')).toBeInTheDocument()
    expect(screen.getAllByText('(cleared)')).toHaveLength(2)
  })

  it('shows acknowledgement gate when parsed transaction cannot be verified', async () => {
    // reviewTransaction returns unverified (danger) for undefined reviewValue
    stubPending({
      windowId: 1,
      requestId: 'req-3',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-3',
      reviewValue: undefined,
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByTestId('ack-required')).toBeInTheDocument()
  })

  it('does not require acknowledgement when riskFindings are empty', async () => {
    stubPending({
      windowId: 1,
      requestId: 'req-4',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-4',
      reviewValue: { commands: [], inputs: [] },
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.queryByTestId('ack-required')).not.toBeInTheDocument()
  })

  it('keeps Approve disabled while the simulation is running', async () => {
    mockUseTransactionSimulation.mockReturnValue({ status: 'loading' })
    stubPending({
      windowId: 1,
      requestId: 'req-sim',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-sim',
      reviewValue: { commands: [], inputs: [] },
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByTestId('approve-btn')).toBeDisabled()
    expect(
      screen.queryByTestId('approve-blocked-reason'),
    ).not.toBeInTheDocument()
  })

  it('requires acknowledgement when the simulation could not run', async () => {
    mockUseTransactionSimulation.mockReturnValue({ status: 'unavailable' })
    stubPending({
      windowId: 1,
      requestId: 'req-sim',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-sim',
      reviewValue: { commands: [], inputs: [] },
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByTestId('approve-btn')).toBeEnabled()
    expect(screen.getByTestId('ack-required')).toBeInTheDocument()
    expect(screen.getByTestId('ack-label')).toHaveTextContent(
      'could not be simulated',
    )
  })

  it('gates on a predicted on-chain failure with the failure-specific label when the static review is clean', async () => {
    mockUseTransactionSimulation.mockReturnValue({
      status: 'ready',
      simulation: { status: 'failure' },
    })
    stubPending({
      windowId: 1,
      requestId: 'req-5',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-5',
      reviewValue: { commands: [], inputs: [] },
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByTestId('ack-required')).toBeInTheDocument()
    expect(screen.getByTestId('ack-label')).toHaveTextContent(
      'expected to fail on-chain',
    )
  })

  it('keeps the default acknowledgement label when the static review already requires it', async () => {
    mockUseTransactionSimulation.mockReturnValue({
      status: 'ready',
      simulation: { status: 'failure' },
    })
    stubPending({
      windowId: 1,
      requestId: 'req-6',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-6',
      // undefined reviewValue → unverified danger finding → needsRiskAck
      reviewValue: undefined,
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByTestId('ack-required')).toBeInTheDocument()
    // predictedFailure && !needsRiskAck is false, so no failure-specific label.
    expect(screen.queryByTestId('ack-label')).not.toBeInTheDocument()
  })

  it('warns, defaults to Warnings, and disables Approve when the sponsored tx contains an alias call', async () => {
    mockContainsAlias.mockReturnValue(true)
    stubPending({
      windowId: 1,
      requestId: 'req-alias',
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-alias',
      // The alias MoveCall yields a danger "Modifies address aliases" finding.
      reviewValue: {
        commands: [{ MoveCall: { package: '0x2', module: 'address_alias' } }],
        inputs: [],
      },
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByTestId('approve-blocked-reason')).toHaveTextContent(
      ADDRESS_ALIAS_SIGNING_BLOCKED,
    )
    expect(screen.getByTestId('approve-btn')).toBeDisabled()
    expect(screen.getByRole('tab', { name: /Warnings/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Outcome' })).toHaveAttribute(
      'aria-selected',
      'false',
    )
  })

  it('blocks (without crashing) when sponsoredTxB64 is not valid base64', async () => {
    // Undecodable payload: decoding must fail closed in the UI, not throw during
    // render. The alias detector is never reached.
    mockContainsAlias.mockReturnValue(false)
    stubPending({
      windowId: 1,
      requestId: 'req-bad',
      sponsoredTxB64: '!!!not-base64!!!',
      preparationId: 'prep-bad',
      chain: 'sui:testnet',
    })
    await renderSignSponsored()
    expect(screen.getByTestId('approve-blocked-reason')).toHaveTextContent(
      'unreadable transaction',
    )
    expect(screen.getByTestId('approve-btn')).toBeDisabled()
    expect(mockContainsAlias).not.toHaveBeenCalled()
  })

  it('blocks as unreadable when the bytes do not decode into a transaction', async () => {
    stubPending({
      windowId: 1,
      requestId: 'req-unreadable',
      sponsoredTxB64: btoa('not a transaction'),
      preparationId: 'prep-unreadable',
      chain: 'sui:testnet',
      readable: false,
    })
    await renderSignSponsored()
    expect(screen.getByTestId('approve-blocked-reason')).toHaveTextContent(
      'unreadable transaction',
    )
    expect(screen.getByTestId('approve-btn')).toBeDisabled()
    expect(mockContainsAlias).not.toHaveBeenCalled()
  })
})

describe('SignSponsoredTransaction — signing', () => {
  beforeEach(() => {
    vi.spyOn(window, 'close').mockImplementation(() => {})
  })

  const PENDING_WITH_TX = {
    windowId: 1,
    requestId: 'sign-req',
    sponsoredTxB64: btoa('some bytes'),
    preparationId: 'prep-sign',
    reviewValue: { commands: [], inputs: [] },
    chain: 'sui:testnet' as const,
  }

  it('signs successfully and closes the window', async () => {
    const sign = vi.fn().mockResolvedValue({ signature: 'zksig' })
    const storeResult = vi.fn(() => Promise.resolve(true))
    mockUseWalletSigningContext.mockReturnValue({ isLocalnet: false, sign })
    stubPending(PENDING_WITH_TX, {
      storeResult,
      auth: {
        user: { id_token: 'tok' },
        ephemeralPublicKey: {},
        maxEpoch: 100,
      },
    })
    await renderSignSponsored()
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => {
      expect(storeResult).toHaveBeenCalledWith({
        status: 'signed',
        zkSignature: 'zksig',
        preparationId: 'prep-sign',
      })
    })
    expect(window.close).toHaveBeenCalled()
  })

  it('sets error and does not close window when storeResult returns false', async () => {
    const sign = vi.fn().mockResolvedValue({ signature: 'zksig' })
    const storeResult = vi.fn(() => Promise.resolve(false))
    const setError = vi.fn()
    mockUseWalletSigningContext.mockReturnValue({ isLocalnet: false, sign })
    stubPending(PENDING_WITH_TX, {
      storeResult,
      setError,
      auth: {
        user: { id_token: 'tok' },
        ephemeralPublicKey: {},
        maxEpoch: 100,
      },
    })
    await renderSignSponsored()
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => {
      expect(setError).toHaveBeenCalledWith(
        'Failed to record the signing result. Please try again.',
      )
    })
    expect(window.close).not.toHaveBeenCalled()
  })

  it('sets error when signing throws', async () => {
    const sign = vi.fn().mockRejectedValue(new Error('signing error'))
    const setError = vi.fn()
    const storeErrorResult = vi.fn(() => Promise.resolve(true))
    mockUseWalletSigningContext.mockReturnValue({ isLocalnet: false, sign })
    stubPending(PENDING_WITH_TX, {
      setError,
      storeErrorResult,
      auth: {
        user: { id_token: 'tok' },
        ephemeralPublicKey: {},
        maxEpoch: 100,
      },
    })
    await renderSignSponsored()
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => {
      expect(setError).toHaveBeenCalledWith('signing error')
      expect(storeErrorResult).toHaveBeenCalledWith(
        'signing error',
        DappErrorCode.INTERNAL_ERROR,
      )
    })
  })

  it('sets validation error immediately when on localnet', async () => {
    const setError = vi.fn()
    mockUseWalletSigningContext.mockReturnValue({
      isLocalnet: true,
      sign: vi.fn(),
    })
    stubPending(PENDING_WITH_TX, {
      setError,
      auth: {
        user: { id_token: 'tok' },
        ephemeralPublicKey: {},
        maxEpoch: 100,
      },
    })
    await renderSignSponsored()
    fireEvent.click(screen.getByTestId('approve-btn'))
    await waitFor(() => {
      expect(setError).toHaveBeenCalledWith(
        'Sponsored transactions are not available on localnet.',
      )
    })
  })
})

describe('getSponsoredApproveError', () => {
  const VALID_AUTH = { user: {}, ephemeralPublicKey: {}, maxEpoch: 100 }

  it('returns null when all fields are valid', () => {
    expect(getSponsoredApproveError(false, VALID_AUTH)).toBeNull()
  })

  it('returns localnet error before auth checks', () => {
    expect(getSponsoredApproveError(true, VALID_AUTH)).toBe(
      'Sponsored transactions are not available on localnet.',
    )
  })

  it('returns sign-in error when user is missing', () => {
    expect(getSponsoredApproveError(false, { ...VALID_AUTH, user: null })).toBe(
      'Sign in and try again.',
    )
  })

  it('returns device-key error when ephemeralPublicKey is missing', () => {
    expect(
      getSponsoredApproveError(false, {
        ...VALID_AUTH,
        ephemeralPublicKey: null,
      }),
    ).toBe('Device key not found. Unlock the wallet and try again.')
  })

  it('returns re-auth error when maxEpoch is 0', () => {
    expect(
      getSponsoredApproveError(false, { ...VALID_AUTH, maxEpoch: 0 }),
    ).toBe('Max epoch not set. Re-authenticate and try again.')
  })
})

describe('parsePendingSponsoredAction', () => {
  it('marks the payload readable when the bytes decode', async () => {
    vi.mocked(parseTransactionBytes).mockResolvedValueOnce({
      displayValue: '{}',
      reviewValue: { commands: [] },
      transactionForSigning: 'bytes',
    })
    const parsed = await parsePendingSponsoredAction({
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-1',
    })
    expect(parsed.readable).toBe(true)
  })

  it('marks the payload unreadable when the bytes do not decode', async () => {
    vi.mocked(parseTransactionBytes).mockResolvedValueOnce({
      displayValue: 'bytes',
    })
    const parsed = await parsePendingSponsoredAction({
      sponsoredTxB64: btoa('bytes'),
      preparationId: 'prep-1',
    })
    expect(parsed.readable).toBe(false)
  })

  it('throws when sponsoredTxB64 is missing', async () => {
    await expect(
      parsePendingSponsoredAction({ preparationId: 'prep-1' }),
    ).rejects.toThrow('No pending sponsored transaction found')
  })

  it('throws when preparationId is missing', async () => {
    await expect(
      parsePendingSponsoredAction({ sponsoredTxB64: btoa('bytes') }),
    ).rejects.toThrow('No pending sponsored transaction found')
  })

  it('throws when both sponsoredTxB64 and preparationId are missing', async () => {
    await expect(parsePendingSponsoredAction({})).rejects.toThrow(
      'No pending sponsored transaction found',
    )
  })
})
