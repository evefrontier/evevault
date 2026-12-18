import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SignPersonalMessage from '../SignPersonalMessage'

const { mockUsePendingAction, approvalProps } = vi.hoisted(() => ({
  mockUsePendingAction: vi.fn(),
  approvalProps: { current: null as Record<string, unknown> | null },
}))

vi.mock('@/features/wallet/hooks', () => ({
  usePendingAction: mockUsePendingAction,
}))

vi.mock('@evevault/shared/screens', () => ({
  PersonalMessageApproval: (props: Record<string, unknown>) => {
    approvalProps.current = props
    return null
  },
}))

function stubPending(
  pending: Record<string, unknown> | null,
  overrides: Record<string, unknown> = {},
) {
  const storeResult = vi.fn(() => Promise.resolve(true))
  mockUsePendingAction.mockReturnValue({
    pending,
    loadError: null,
    storeResult,
    ...overrides,
  })
  return storeResult
}

function renderedRequest() {
  render(<SignPersonalMessage />)
  return approvalProps.current?.request as {
    message: Uint8Array
    dapp?: unknown
  } | null
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

beforeEach(() => {
  vi.clearAllMocks()
  approvalProps.current = null
})

describe('SignPersonalMessage', () => {
  it('passes no request while the pending message loads', () => {
    stubPending(null)
    expect(renderedRequest()).toBeNull()
  })

  it('passes the load error through', () => {
    stubPending(null, { loadError: 'No pending message found' })
    render(<SignPersonalMessage />)
    expect(approvalProps.current?.loadError).toBe('No pending message found')
  })

  it('passes a Uint8Array message and the dApp through', () => {
    const dapp = { origin: 'https://example.com' }
    stubPending({
      windowId: 1,
      requestId: 'r1',
      message: new TextEncoder().encode('Hello world'),
      dapp,
    })
    const request = renderedRequest()
    expect(decode(request?.message as Uint8Array)).toBe('Hello world')
    expect(request?.dapp).toBe(dapp)
  })

  it('converts a number-array message (post-browser-storage serialization)', () => {
    stubPending({
      windowId: 1,
      requestId: 'r1',
      message: Array.from(new TextEncoder().encode('Array msg')),
    })
    expect(decode(renderedRequest()?.message as Uint8Array)).toBe('Array msg')
  })

  it('converts a plain-object message with numeric keys', () => {
    const bytes = new TextEncoder().encode('Object msg')
    // browser.storage serialises Uint8Array as { '0': 72, '1': 101, ... }
    stubPending({
      windowId: 1,
      requestId: 'r1',
      message: Object.fromEntries([...bytes].map((v, i) => [String(i), v])),
    })
    expect(decode(renderedRequest()?.message as Uint8Array)).toBe('Object msg')
  })

  it('stores results and closes the popup', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    const storeResult = stubPending({
      windowId: 1,
      requestId: 'r1',
      message: new TextEncoder().encode('hi'),
    })
    render(<SignPersonalMessage />)
    const props = approvalProps.current as {
      onResult: (result: unknown) => Promise<boolean>
      onClose: () => void
    }

    const result = { status: 'signed', bytes: 'b', signature: 's' }
    await expect(props.onResult(result)).resolves.toBe(true)
    expect(storeResult).toHaveBeenCalledWith(result)

    props.onClose()
    expect(close).toHaveBeenCalled()
  })
})
