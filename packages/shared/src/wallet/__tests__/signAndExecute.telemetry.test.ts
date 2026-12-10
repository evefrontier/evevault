import { SUI_TESTNET_CHAIN } from '@mysten/wallet-standard'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRecordCount, mockRecordDuration } = vi.hoisted(() => ({
  mockRecordCount: vi.fn(),
  mockRecordDuration: vi.fn(),
}))

vi.mock('#/telemetry/record', () => ({
  recordCount: mockRecordCount,
  recordDuration: mockRecordDuration,
}))

vi.mock('#/wallet/zkEpochRetry', () => ({
  withZkLoginEpochRetry: (_chain: unknown, fn: () => Promise<string>) => fn(),
}))

import type { SuiGrpcClient } from '@mysten/sui/grpc'
import { signAndExecuteTransaction } from '#/wallet/signAndExecute'

function run(
  executeTransaction: () => Promise<unknown>,
  sign = vi.fn(async () => ({ bytes: 'b', signature: 's' })),
  recordTelemetry?: boolean,
) {
  return signAndExecuteTransaction({
    chain: SUI_TESTNET_CHAIN,
    suiClient: { core: { executeTransaction } } as unknown as SuiGrpcClient,
    txBytes: new Uint8Array([1]),
    sign,
    recordTelemetry,
  })
}

const submitOutcome = (outcome: string) =>
  expect(mockRecordCount).toHaveBeenCalledWith('vault_tx_submit_total', {
    source: 'wallet',
    outcome,
  })

describe('signAndExecuteTransaction telemetry', () => {
  beforeEach(() => vi.clearAllMocks())

  it('records success and latency', async () => {
    await run(async () => ({
      $kind: 'Transaction',
      Transaction: { digest: '0xd' },
    }))
    submitOutcome('success')
    expect(mockRecordDuration).toHaveBeenCalledWith(
      'vault_tx_confirm_seconds',
      { source: 'wallet' },
      expect.any(Number),
    )
  })

  it('times the Sui RPC call', async () => {
    await run(async () => ({
      $kind: 'Transaction',
      Transaction: { digest: '0xd' },
    }))
    expect(mockRecordCount).toHaveBeenCalledWith(
      'vault_dependency_requests_total',
      { dependency: 'sui_rpc', outcome: 'ok' },
    )
    expect(mockRecordDuration).toHaveBeenCalledWith(
      'vault_dependency_seconds',
      { dependency: 'sui_rpc' },
      expect.any(Number),
    )
  })

  it('records an on-chain failure', async () => {
    await expect(
      run(async () => ({ $kind: 'FailedTransaction', FailedTransaction: {} })),
    ).rejects.toThrow('Transaction failed')
    submitOutcome('onchain_failure')
  })

  it('records an RPC error', async () => {
    await expect(
      run(async () => {
        throw new Error('fetch failed')
      }),
    ).rejects.toThrow('fetch failed')
    submitOutcome('rpc_error')
  })

  it('records nothing when signing fails', async () => {
    const execute = vi.fn()
    await expect(
      run(
        execute,
        vi.fn(async () => {
          throw new Error('locked')
        }),
      ),
    ).rejects.toThrow('locked')
    expect(execute).not.toHaveBeenCalled()
    expect(mockRecordCount).not.toHaveBeenCalled()
  })

  it('records nothing when recordTelemetry is false', async () => {
    await run(
      async () => ({ $kind: 'Transaction', Transaction: { digest: '0xd' } }),
      undefined,
      false,
    )
    await expect(
      run(
        async () => {
          throw new Error('fetch failed')
        },
        undefined,
        false,
      ),
    ).rejects.toThrow('fetch failed')
    expect(mockRecordCount).not.toHaveBeenCalled()
    expect(mockRecordDuration).not.toHaveBeenCalled()
  })
})
