import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SignAndExecuteTransaction from '../SignExecuteTransaction'
import SignTransaction from '../SignTransaction'

const { mockUsePendingTransaction, approvalProps } = vi.hoisted(() => ({
  mockUsePendingTransaction: vi.fn(),
  approvalProps: {
    current: null as (Record<string, unknown> & { screen: string }) | null,
  },
}))

vi.mock('@/features/wallet/hooks', () => ({
  usePendingTransaction: mockUsePendingTransaction,
}))

vi.mock('@evevault/shared/screens', () => ({
  TransactionApproval: (props: Record<string, unknown>) => {
    approvalProps.current = { ...props, screen: 'TransactionApproval' }
    return null
  },
  ExecuteTransactionApproval: (props: Record<string, unknown>) => {
    approvalProps.current = { ...props, screen: 'ExecuteTransactionApproval' }
    return null
  },
}))

const PENDING = {
  windowId: 1,
  requestId: 'r1',
  transaction: '{"restored":true}',
  displayValue: '{}',
  chain: 'sui:testnet',
  account: { address: '0xabc' },
}

beforeEach(() => {
  vi.clearAllMocks()
  approvalProps.current = null
  vi.spyOn(window, 'close').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe.each([
  ['SignTransaction', SignTransaction, 'TransactionApproval'],
  [
    'SignAndExecuteTransaction',
    SignAndExecuteTransaction,
    'ExecuteTransactionApproval',
  ],
])('%s', (_name, Popup, screen) => {
  it(`shows the pending transaction on ${screen}`, () => {
    mockUsePendingTransaction.mockReturnValue({
      pending: PENDING,
      loadError: null,
      storeResult: vi.fn(),
    })
    render(<Popup />)
    expect(approvalProps.current).toMatchObject({
      screen,
      request: PENDING,
      loadError: null,
    })
  })

  it('passes the load error through', () => {
    mockUsePendingTransaction.mockReturnValue({
      pending: null,
      loadError: 'No pending transaction found',
      storeResult: vi.fn(),
    })
    render(<Popup />)
    expect(approvalProps.current).toMatchObject({
      request: null,
      loadError: 'No pending transaction found',
    })
  })

  it('stores results and closes the popup', async () => {
    const storeResult = vi.fn(() => Promise.resolve(true))
    mockUsePendingTransaction.mockReturnValue({
      pending: PENDING,
      loadError: null,
      storeResult,
    })
    render(<Popup />)
    const { onResult, onClose } = approvalProps.current as unknown as {
      onResult: (result: unknown) => Promise<boolean>
      onClose: () => void
    }

    const result = { status: 'signed', bytes: 'b', signature: 's' }
    await expect(onResult(result)).resolves.toBe(true)
    expect(storeResult).toHaveBeenCalledWith(result)

    onClose()
    expect(window.close).toHaveBeenCalledTimes(1)
  })
})
