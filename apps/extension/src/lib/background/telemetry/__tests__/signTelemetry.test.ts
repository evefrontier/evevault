import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  recordCount: vi.fn(),
  takeStalePendingAction: vi.fn(),
}))

vi.mock('@evevault/shared/telemetry', () => ({
  recordCount: mocks.recordCount,
}))

vi.mock('@/lib/background/handlers/approvalStorage', () => ({
  takeStalePendingAction: mocks.takeStalePendingAction,
}))

import { recordStaleApprovalAbandoned } from '../signTelemetry'

describe('recordStaleApprovalAbandoned', () => {
  beforeEach(() => vi.clearAllMocks())

  it('records a stale request as abandoned', async () => {
    mocks.takeStalePendingAction.mockResolvedValue({
      action: 'sign_sponsored_transaction',
      timestamp: 0,
    })

    await recordStaleApprovalAbandoned()

    expect(mocks.recordCount).toHaveBeenCalledWith(
      'vault_sign_requests_total',
      { action: 'sign_sponsored_tx', outcome: 'abandoned' },
    )
  })

  it('records nothing without a stale request', async () => {
    mocks.takeStalePendingAction.mockResolvedValue(null)

    await recordStaleApprovalAbandoned()

    expect(mocks.recordCount).not.toHaveBeenCalled()
  })
})
