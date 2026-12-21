import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockBuildBytes } = vi.hoisted(() => ({
  mockBuildBytes: vi.fn(),
}))

vi.mock('#/utils', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
  toSmallestUnit: (amount: string, _decimals: number) => BigInt(amount),
}))

vi.mock('@evefrontier/wallet-core/utils', () => ({
  formatMistToSui: (mist: string | bigint) => `sui-${mist}`,
}))

vi.mock('#/wallet/hooks/useSendToken.transaction', () => ({
  buildTransferTransactionBytes: mockBuildBytes,
}))

import {
  parseGasReserveFromSimulation,
  parseGasUsedFromSimulation,
  useEstimatedGasFee,
} from '#/wallet/hooks/useSendToken.gas'

const txResult = (gasUsed: Record<string, string> | undefined) => ({
  $kind: 'Transaction',
  Transaction: { effects: { gasUsed } },
})

describe('parseGasUsedFromSimulation', () => {
  it('sums gas components for a successful Transaction', () => {
    // 1000 + 500 - 200 = 1300; nonRefundableStorageFee is already part of
    // storageRebate and must not be added again.
    expect(
      parseGasUsedFromSimulation(
        txResult({
          computationCost: '1000',
          storageCost: '500',
          storageRebate: '200',
          nonRefundableStorageFee: '50',
        }),
      ),
    ).toBe('1300')
  })

  it('reads gas from a FailedTransaction result', () => {
    expect(
      parseGasUsedFromSimulation({
        $kind: 'FailedTransaction',
        FailedTransaction: { effects: { gasUsed: { computationCost: '700' } } },
      }),
    ).toBe('700')
  })

  it('defaults missing gas components to zero', () => {
    // only storageCost present → 300
    expect(parseGasUsedFromSimulation(txResult({ storageCost: '300' }))).toBe(
      '300',
    )
  })

  it('returns null for an unknown result kind', () => {
    expect(parseGasUsedFromSimulation({ $kind: 'Other' })).toBeNull()
    expect(parseGasUsedFromSimulation(null)).toBeNull()
  })

  it('returns null when there is no gasUsed', () => {
    expect(parseGasUsedFromSimulation(txResult(undefined))).toBeNull()
  })

  it('returns null when the total gas is zero or negative', () => {
    // rebate cancels out the cost → 0
    expect(
      parseGasUsedFromSimulation(
        txResult({ computationCost: '100', storageRebate: '100' }),
      ),
    ).toBeNull()
  })

  it('returns null when a gas component is not a valid bigint (throws)', () => {
    expect(
      parseGasUsedFromSimulation(txResult({ computationCost: 'not-a-number' })),
    ).toBeNull()
  })
})

describe('parseGasReserveFromSimulation', () => {
  it('adds computation and storage without subtracting the rebate', () => {
    expect(
      parseGasReserveFromSimulation(
        txResult({
          computationCost: '1000',
          storageCost: '500',
          storageRebate: '200',
        }),
      ),
    ).toBe('1500')
  })

  it('returns null when there is no gasUsed', () => {
    expect(parseGasReserveFromSimulation(txResult(undefined))).toBeNull()
    expect(parseGasReserveFromSimulation(null)).toBeNull()
  })

  it('defaults a missing component to zero and treats zero as no reserve', () => {
    expect(
      parseGasReserveFromSimulation(txResult({ storageCost: '300' })),
    ).toBe('300')
    expect(
      parseGasReserveFromSimulation(txResult({ computationCost: '700' })),
    ).toBe('700')
    expect(parseGasReserveFromSimulation(txResult({}))).toBeNull()
  })

  it('returns null for malformed gas values', () => {
    expect(
      parseGasReserveFromSimulation(txResult({ computationCost: 'abc' })),
    ).toBeNull()
  })
})

describe('useEstimatedGasFee', () => {
  const baseParams = {
    suiClient: {
      simulateTransaction: vi.fn(),
    } as never,
    getSenderAddress: vi.fn(),
    senderAddress: '0xsender',
    chain: 'sui:testnet',
    amount: '1',
    decimals: 9,
    recipientAddress: '0xrecipient',
    coinType: '0x2::sui::SUI',
  }

  beforeEach(() => {
    mockBuildBytes.mockReset().mockResolvedValue(new Uint8Array([1, 2, 3]))
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('resets state and does not estimate when the form is invalid', async () => {
    const { result } = renderHook(() =>
      useEstimatedGasFee({ ...baseParams, formValidForEstimate: false }),
    )

    // The reset is synchronous in the effect; the debounce never schedules work.
    expect(result.current.estimatedGasFee).toBeNull()
    expect(result.current.estimatedGasFeeLoading).toBe(false)
    expect(baseParams.getSenderAddress).not.toHaveBeenCalled()
  })

  it('estimates and formats the fee after the debounce window', async () => {
    const getSenderAddress = vi.fn().mockResolvedValue('0xsender')
    const simulateTransaction = vi
      .fn()
      .mockResolvedValue(txResult({ computationCost: '2000' }))

    const { result } = renderHook(() =>
      useEstimatedGasFee({
        ...baseParams,
        getSenderAddress,
        suiClient: { simulateTransaction } as never,
        formValidForEstimate: true,
      }),
    )

    await waitFor(
      () => {
        expect(result.current.estimatedGasFee).toBe('sui-2000')
      },
      { timeout: 2000 },
    )
    expect(result.current.estimatedGasFeeLoading).toBe(false)
    expect(result.current.gasReserveMist).toBe('2000')
    expect(result.current.estimateFailed).toBe(false)
    expect(simulateTransaction).toHaveBeenCalledOnce()
  })

  it('fails the estimate when the sender address cannot be resolved', async () => {
    const getSenderAddress = vi.fn().mockResolvedValue(null)

    const { result } = renderHook(() =>
      useEstimatedGasFee({
        ...baseParams,
        getSenderAddress,
        formValidForEstimate: true,
      }),
    )

    await waitFor(() => expect(getSenderAddress).toHaveBeenCalled(), {
      timeout: 2000,
    })
    await waitFor(() =>
      expect(result.current.estimatedGasFeeLoading).toBe(false),
    )
    expect(result.current.estimatedGasFee).toBeNull()
    expect(result.current.estimateFailed).toBe(true)
    expect(mockBuildBytes).not.toHaveBeenCalled()
  })

  it('ignores an estimate that finishes after the form changed', async () => {
    const getSenderAddress = vi.fn().mockResolvedValue('0xsender')
    let finishFirst: (value: unknown) => void = () => {}
    const simulateTransaction = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve
          }),
      )
      .mockResolvedValue(txResult({ computationCost: '5000' }))

    const { result, rerender } = renderHook(
      ({ amount }) =>
        useEstimatedGasFee({
          ...baseParams,
          amount,
          getSenderAddress,
          suiClient: { simulateTransaction } as never,
          formValidForEstimate: true,
        }),
      { initialProps: { amount: '1' } },
    )
    await waitFor(() => expect(simulateTransaction).toHaveBeenCalledOnce(), {
      timeout: 2000,
    })

    rerender({ amount: '2' })
    finishFirst(txResult({ computationCost: '2000' }))

    await waitFor(() => expect(result.current.gasReserveMist).toBe('5000'), {
      timeout: 2000,
    })
    expect(result.current.estimatedGasFee).toBe('sui-5000')
  })

  it('withholds the reserve as soon as the inputs change', async () => {
    const getSenderAddress = vi.fn().mockResolvedValue('0xsender')
    const simulateTransaction = vi
      .fn()
      .mockResolvedValue(txResult({ computationCost: '2000' }))
    const suiClient = { simulateTransaction } as never

    const first = {
      amount: '1',
      senderAddress: '0xsender',
      chain: 'sui:testnet',
    }
    const { result, rerender } = renderHook(
      (props) =>
        useEstimatedGasFee({
          ...baseParams,
          ...props,
          getSenderAddress,
          suiClient,
          formValidForEstimate: true,
        }),
      { initialProps: first },
    )
    const reserveIsBack = () =>
      waitFor(() => expect(result.current.gasReserveMist).toBe('2000'), {
        timeout: 2000,
      })

    for (const changed of [
      { amount: '2' },
      { senderAddress: '0xother' },
      { chain: 'sui:devnet' },
    ]) {
      rerender(first)
      await reserveIsBack()

      rerender({ ...first, ...changed })

      expect(result.current.gasReserveMist).toBeNull()
    }
  })

  it('marks the estimate as failed when the simulation reports no gas', async () => {
    const getSenderAddress = vi.fn().mockResolvedValue('0xsender')
    const simulateTransaction = vi.fn().mockResolvedValue(txResult(undefined))

    const { result } = renderHook(() =>
      useEstimatedGasFee({
        ...baseParams,
        getSenderAddress,
        suiClient: { simulateTransaction } as never,
        formValidForEstimate: true,
      }),
    )

    await waitFor(() => expect(result.current.estimateFailed).toBe(true), {
      timeout: 2000,
    })
    expect(result.current.gasReserveMist).toBeNull()
  })

  it('falls back to a null fee when estimation throws', async () => {
    const getSenderAddress = vi.fn().mockResolvedValue('0xsender')
    const simulateTransaction = vi.fn().mockRejectedValue(new Error('rpc down'))

    const { result } = renderHook(() =>
      useEstimatedGasFee({
        ...baseParams,
        getSenderAddress,
        suiClient: { simulateTransaction } as never,
        formValidForEstimate: true,
      }),
    )

    await waitFor(() => expect(simulateTransaction).toHaveBeenCalled(), {
      timeout: 2000,
    })
    await waitFor(() =>
      expect(result.current.estimatedGasFeeLoading).toBe(false),
    )
    expect(result.current.estimatedGasFee).toBeNull()
    expect(result.current.estimateFailed).toBe(true)
  })
})
