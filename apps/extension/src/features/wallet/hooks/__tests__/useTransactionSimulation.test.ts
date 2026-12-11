import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTransactionSimulation } from '@/features/wallet/hooks/useTransactionSimulation'

const {
  mockBuildTransactionBytes,
  mockSimulateTransactionOutcome,
  mockClassifyBuildFailure,
  mockCreateSuiGraphQLClient,
  mockCoinMetadataResolve,
  mockCreateGraphQLCoinMetadataResolver,
  contextStore,
} = vi.hoisted(() => {
  const mockCoinMetadataResolve = vi.fn()
  const hydrationListeners = new Set<() => void>()
  const contextStore = {
    tenantId: 'stillness',
    hydrated: true,
    finishHydration(tenantId: string) {
      contextStore.tenantId = tenantId
      contextStore.hydrated = true
      for (const listener of hydrationListeners) listener()
    },
    hydrationListeners,
  }
  return {
    contextStore,
    mockBuildTransactionBytes: vi.fn(),
    mockSimulateTransactionOutcome: vi.fn(),
    mockClassifyBuildFailure: vi.fn(),
    mockCreateSuiGraphQLClient: vi.fn(() => ({})),
    mockCoinMetadataResolve,
    mockCreateGraphQLCoinMetadataResolver: vi.fn(() => ({
      resolve: mockCoinMetadataResolve,
    })),
  }
})

vi.mock('@evefrontier/wallet-core/crypto', () => ({
  buildTransactionBytes: mockBuildTransactionBytes,
}))

vi.mock('@mysten/sui/transactions', () => ({
  Transaction: { from: vi.fn((payload: string) => ({ payload })) },
}))

vi.mock('@evevault/shared/stores', () => {
  const useContextStore = (selector: () => string) => selector()
  useContextStore.persist = {
    hasHydrated: () => contextStore.hydrated,
    onFinishHydration: (listener: () => void) => {
      contextStore.hydrationListeners.add(listener)
      return () => contextStore.hydrationListeners.delete(listener)
    },
  }
  return {
    getCurrentTenantId: () => contextStore.tenantId,
    useContextStore,
  }
})

vi.mock('@evevault/shared/sui', () => ({
  createSuiGraphQLClient: mockCreateSuiGraphQLClient,
}))

vi.mock('@evevault/shared/wallet', () => ({
  simulateTransactionOutcome: mockSimulateTransactionOutcome,
  classifyBuildFailure: mockClassifyBuildFailure,
  createGraphQLCoinMetadataResolver: mockCreateGraphQLCoinMetadataResolver,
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
  }
})

const SUCCESS_SIMULATION = {
  status: 'success' as const,
  digest: 'd1',
  gas: { computation: '0', storage: '0', rebate: '0', net: '0' },
  balanceChanges: [],
  changedObjects: [],
  events: [],
}

const FAILURE_SIMULATION = {
  status: 'failure' as const,
  error: 'MoveAbort',
  digest: 'd2',
  gas: { computation: '0', storage: '0', rebate: '0', net: '0' },
  balanceChanges: [],
  changedObjects: [],
  events: [],
}

function makeParams(overrides: Record<string, unknown> = {}) {
  return {
    payload: 'base64tx',
    mode: 'build' as const,
    suiClient: {} as never,
    chain: 'sui:testnet' as never,
    getSenderAddress: vi.fn(() => Promise.resolve('0xabc')),
    ...overrides,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  contextStore.tenantId = 'stillness'
  contextStore.hydrated = true
  contextStore.hydrationListeners.clear()
  mockCreateSuiGraphQLClient.mockReturnValue({})
  mockCreateGraphQLCoinMetadataResolver.mockReturnValue({
    resolve: mockCoinMetadataResolve,
  })
})

describe('useTransactionSimulation', () => {
  it('resolves to a ready/success state on a normal simulation', async () => {
    mockBuildTransactionBytes.mockResolvedValue(new Uint8Array([1]))
    mockSimulateTransactionOutcome.mockResolvedValue(SUCCESS_SIMULATION)

    const { result } = renderHook((p) => useTransactionSimulation(p), {
      initialProps: makeParams(),
    })

    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'ready',
        simulation: SUCCESS_SIMULATION,
      }),
    )
  })

  it('passes the current tenant to the simulation and the coin metadata resolver', async () => {
    mockBuildTransactionBytes.mockResolvedValue(new Uint8Array([1]))
    mockSimulateTransactionOutcome.mockResolvedValue(SUCCESS_SIMULATION)

    renderHook((p) => useTransactionSimulation(p), {
      initialProps: makeParams(),
    })

    await waitFor(() =>
      expect(mockSimulateTransactionOutcome).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: 'stillness' }),
      ),
    )
    expect(mockCreateGraphQLCoinMetadataResolver).toHaveBeenCalledWith(
      expect.anything(),
      { tenantId: 'stillness' },
    )
  })

  it('uses the tenant passed in over the stored tenant', async () => {
    mockBuildTransactionBytes.mockResolvedValue(new Uint8Array([1]))
    mockSimulateTransactionOutcome.mockResolvedValue(SUCCESS_SIMULATION)

    renderHook((p) => useTransactionSimulation(p), {
      initialProps: makeParams({ tenantId: 'utopia' }),
    })

    await waitFor(() =>
      expect(mockSimulateTransactionOutcome).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: 'utopia' }),
      ),
    )
    expect(mockCreateGraphQLCoinMetadataResolver).toHaveBeenCalledWith(
      expect.anything(),
      { tenantId: 'utopia' },
    )
  })

  it('waits for the stored tenant to load before simulating', async () => {
    contextStore.hydrated = false
    mockBuildTransactionBytes.mockResolvedValue(new Uint8Array([1]))
    mockSimulateTransactionOutcome.mockResolvedValue(SUCCESS_SIMULATION)

    const { result } = renderHook((p) => useTransactionSimulation(p), {
      initialProps: makeParams(),
    })

    expect(result.current).toEqual({ status: 'loading' })
    expect(mockSimulateTransactionOutcome).not.toHaveBeenCalled()
    expect(mockCreateGraphQLCoinMetadataResolver).not.toHaveBeenCalled()

    act(() => contextStore.finishHydration('utopia'))

    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'ready',
        simulation: SUCCESS_SIMULATION,
      }),
    )
    expect(mockSimulateTransactionOutcome).toHaveBeenCalledTimes(1)
    expect(mockSimulateTransactionOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'utopia' }),
    )
  })

  it('resolves to a ready/failure state when the real simulate call predicts failure', async () => {
    mockBuildTransactionBytes.mockResolvedValue(new Uint8Array([1]))
    mockSimulateTransactionOutcome.mockResolvedValue(FAILURE_SIMULATION)

    const { result } = renderHook((p) => useTransactionSimulation(p), {
      initialProps: makeParams(),
    })

    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'ready',
        simulation: FAILURE_SIMULATION,
      }),
    )
    expect(mockClassifyBuildFailure).not.toHaveBeenCalled()
  })

  it('reclassifies a build-time SimulationError as a predicted failure', async () => {
    const buildError = new Error(
      'Transaction resolution failed: InsufficientCoinBalance',
    )
    mockBuildTransactionBytes.mockRejectedValue(buildError)
    mockClassifyBuildFailure.mockReturnValue(FAILURE_SIMULATION)

    const { result } = renderHook((p) => useTransactionSimulation(p), {
      initialProps: makeParams(),
    })

    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'ready',
        simulation: FAILURE_SIMULATION,
      }),
    )
    expect(mockClassifyBuildFailure).toHaveBeenCalledWith(buildError)
    expect(mockSimulateTransactionOutcome).not.toHaveBeenCalled()
  })

  it('reclassifies an insufficient-gas-coins error as a predicted failure', async () => {
    const gasError = new Error('No valid gas coins found for the transaction.')
    mockBuildTransactionBytes.mockRejectedValue(gasError)
    mockClassifyBuildFailure.mockReturnValue(FAILURE_SIMULATION)

    const { result } = renderHook((p) => useTransactionSimulation(p), {
      initialProps: makeParams(),
    })

    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'ready',
        simulation: FAILURE_SIMULATION,
      }),
    )
  })

  it('reports unavailable when the simulation does not answer in time and drops a late result', async () => {
    vi.useFakeTimers()
    try {
      mockBuildTransactionBytes.mockResolvedValue(new Uint8Array([1]))
      let answer: (value: unknown) => void = () => {}
      mockSimulateTransactionOutcome.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve
        }),
      )

      const { result } = renderHook((p) => useTransactionSimulation(p), {
        initialProps: makeParams(),
      })
      await act(() => vi.advanceTimersByTimeAsync(14_999))
      expect(result.current).toEqual({ status: 'loading' })

      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(result.current).toEqual({
        status: 'unavailable',
        reason: 'Simulation timed out',
      })

      await act(async () => {
        answer(SUCCESS_SIMULATION)
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(result.current).toEqual({
        status: 'unavailable',
        reason: 'Simulation timed out',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('falls back to unavailable for an unrecognized error', async () => {
    const networkError = new Error('network timeout')
    mockBuildTransactionBytes.mockRejectedValue(networkError)
    mockClassifyBuildFailure.mockReturnValue(null)

    const { result } = renderHook((p) => useTransactionSimulation(p), {
      initialProps: makeParams(),
    })

    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'unavailable',
        reason: 'network timeout',
      }),
    )
  })

  it('delegates resolveCoinMetadata to the per-network cached resolver', async () => {
    mockBuildTransactionBytes.mockResolvedValue(new Uint8Array([1]))
    mockSimulateTransactionOutcome.mockResolvedValue(SUCCESS_SIMULATION)

    const { result } = renderHook((p) => useTransactionSimulation(p), {
      initialProps: makeParams(),
    })

    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'ready',
        simulation: SUCCESS_SIMULATION,
      }),
    )

    // Resolver built once from the network's GraphQL client.
    expect(mockCreateGraphQLCoinMetadataResolver).toHaveBeenCalledTimes(1)

    const { resolveCoinMetadata } =
      mockSimulateTransactionOutcome.mock.calls[0][0]

    const metadata = {
      decimals: 6,
      symbol: 'USDC',
      name: 'USD Coin',
      description: 'USD Coin',
      iconUrl: 'https://x',
    }
    mockCoinMetadataResolve.mockResolvedValueOnce(metadata)
    expect(await resolveCoinMetadata('0x2::usdc::USDC')).toBe(metadata)
    expect(mockCoinMetadataResolve).toHaveBeenCalledWith('0x2::usdc::USDC')

    mockCoinMetadataResolve.mockResolvedValueOnce(null)
    expect(await resolveCoinMetadata('0x2::unknown::UNKNOWN')).toBeNull()
  })

  it('reports unavailable, not a misclassified failure, when no sender address resolves', async () => {
    mockClassifyBuildFailure.mockReturnValue(null)

    const { result } = renderHook((p) => useTransactionSimulation(p), {
      initialProps: makeParams({
        getSenderAddress: vi.fn(() => Promise.resolve(null)),
        fallbackSender: undefined,
      }),
    })

    await waitFor(() =>
      expect(result.current).toEqual({
        status: 'unavailable',
        reason: 'No sender address available',
      }),
    )
    expect(mockBuildTransactionBytes).not.toHaveBeenCalled()
  })
})
