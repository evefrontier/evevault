import { describe, expect, it, vi } from 'vitest'

const { mockParseTransactionBytes } = vi.hoisted(() => ({
  mockParseTransactionBytes: vi.fn(),
}))

vi.mock('@evevault/shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@evevault/shared/utils')>()),
  parseTransactionBytes: mockParseTransactionBytes,
}))

import { parsePendingTransaction } from '../usePendingTransaction'

const PENDING = {
  windowId: 1,
  requestId: 'r1',
  transaction: '{"raw":"dapp value"}',
  chain: 'sui:testnet',
  account: { address: '0xabc' },
}

describe('parsePendingTransaction', () => {
  it('uses the restored transaction for signing, not the raw dApp value', async () => {
    mockParseTransactionBytes.mockResolvedValue({
      displayValue: 'display',
      reviewValue: { commands: [] },
      transactionForSigning: '{"restored":true}',
    })

    const parsed = await parsePendingTransaction(PENDING)

    expect(mockParseTransactionBytes).toHaveBeenCalledWith(PENDING.transaction)
    expect(parsed.transaction).toBe('{"restored":true}')
    expect(parsed.displayValue).toBe('display')
    expect(parsed.reviewValue).toEqual({ commands: [] })
  })

  it('leaves nothing to sign when the transaction cannot be restored', async () => {
    mockParseTransactionBytes.mockResolvedValue({
      displayValue: PENDING.transaction,
      reviewValue: { raw: 'dapp value' },
    })

    const parsed = await parsePendingTransaction(PENDING)

    expect(parsed.transaction).toBeNull()
    expect(parsed.displayValue).toBe(PENDING.transaction)
  })

  it('throws when there is no transaction', async () => {
    await expect(
      parsePendingTransaction({ ...PENDING, transaction: '' }),
    ).rejects.toThrow('No transaction found')
  })
})
