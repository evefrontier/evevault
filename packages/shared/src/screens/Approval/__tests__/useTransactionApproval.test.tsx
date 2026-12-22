import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DappError, DappErrorCode } from '#/types'
import { KEEPER_EPH_SIGN_LOCKED_ERROR } from '#/types/messages'

const { mockUseSignPopupAuth, mockUseWalletSigningContext, mockPrepare } =
  vi.hoisted(() => ({
    mockUseSignPopupAuth: vi.fn(),
    mockUseWalletSigningContext: vi.fn(),
    mockPrepare: vi.fn(),
  }))

vi.mock('#/hooks/useSignPopupAuth', () => ({
  useSignPopupAuth: mockUseSignPopupAuth,
}))

vi.mock('#/wallet', () => ({
  useWalletSigningContext: mockUseWalletSigningContext,
}))

vi.mock('#/wallet/prepareAndSignTransaction', () => ({
  prepareAndSignTransaction: mockPrepare,
}))

vi.mock('#/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/utils')>()),
  createLogger: () => ({
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  }),
}))

import { useTransactionApproval } from '../useTransactionApproval'

const SIGNING_CONTEXT_STUB = {
  getSenderAddress: vi.fn(),
  isLocalnet: false,
  sign: vi.fn(),
  suiClient: {},
}

const AUTH_STUB = { user: { id_token: 'tok' }, lock: vi.fn() }

const REQUEST = {
  transaction: 'base64tx',
  displayValue: '{}',
  chain: 'sui:testnet' as const,
  account: { address: '0xabc' },
}

function renderApproval(
  overrides: Partial<Parameters<typeof useTransactionApproval>[0]> = {},
) {
  const props = {
    request: REQUEST,
    onResult: vi.fn(() => Promise.resolve(true)),
    onClose: vi.fn(),
    ...overrides,
  }
  const { result } = renderHook(() => useTransactionApproval(props))
  return { result, ...props }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUseWalletSigningContext.mockReturnValue(SIGNING_CONTEXT_STUB)
  mockUseSignPopupAuth.mockReturnValue(AUTH_STUB)
})

describe('useTransactionApproval', () => {
  describe('hook shape', () => {
    it('exposes the request, state and callbacks', () => {
      const { result, onResult } = renderApproval()

      expect(result.current).toMatchObject({
        pendingTransaction: REQUEST,
        loading: false,
        error: null,
        auth: AUTH_STUB,
        withSigning: expect.any(Function),
        handleReject: expect.any(Function),
      })
      expect(result.current.storeResult).toBe(onResult)
      expect(result.current.suiClient).toBe(SIGNING_CONTEXT_STUB.suiClient)
    })

    it('shows the load error when the request could not be loaded', () => {
      const { result } = renderApproval({
        request: null,
        loadError: 'No pending transaction found',
      })

      expect(result.current.error).toBe('No pending transaction found')
    })
  })

  describe('handleReject', () => {
    it('reports the rejection, then closes', async () => {
      const { result, onResult, onClose } = renderApproval()

      await act(() => result.current.handleReject())

      expect(onResult).toHaveBeenCalledWith({
        status: 'rejected',
        error: 'Transaction rejected by user',
      })
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('stays open when the rejection is not recorded', async () => {
      const { result, onClose } = renderApproval({
        onResult: vi.fn(() => Promise.resolve(false)),
      })

      await act(() => result.current.handleReject())

      expect(result.current.error).toBe('Failed to reject transaction')
      expect(onClose).not.toHaveBeenCalled()
    })
  })

  describe('withSigning', () => {
    it('does nothing when there is no pending transaction', async () => {
      const { result } = renderApproval({ request: null })

      await act(() => result.current.withSigning(vi.fn()))

      expect(mockPrepare).not.toHaveBeenCalled()
    })

    it('signs, hands the result to onSigned, then closes', async () => {
      const signResult = { bytes: 'b', signature: 's', txb: {} }
      mockPrepare.mockResolvedValue(signResult)
      const onSigned = vi.fn(() => Promise.resolve())
      const { result, onClose, onResult } = renderApproval()

      await act(() => result.current.withSigning(onSigned))

      expect(mockPrepare).toHaveBeenCalledWith(
        expect.objectContaining({
          pendingTransaction: REQUEST,
          auth: AUTH_STUB,
          isLocalnet: SIGNING_CONTEXT_STUB.isLocalnet,
          sign: SIGNING_CONTEXT_STUB.sign,
          suiClient: SIGNING_CONTEXT_STUB.suiClient,
        }),
      )
      expect(onSigned).toHaveBeenCalledWith(signResult)
      expect(onClose).toHaveBeenCalledTimes(1)
      expect(onResult).not.toHaveBeenCalled()
      expect(result.current.loading).toBe(false)
    })

    it('reports the code of a DappError', async () => {
      mockPrepare.mockRejectedValue(
        new DappError(DappErrorCode.INVALID_REQUEST, 'Not signable'),
      )
      const { result, onResult, onClose } = renderApproval()

      await act(() => result.current.withSigning(vi.fn()))

      expect(onResult).toHaveBeenCalledWith({
        status: 'error',
        error: 'Not signable',
        code: DappErrorCode.INVALID_REQUEST,
      })
      expect(onClose).not.toHaveBeenCalled()
    })

    it('reports alias_required when the alias check blocks signing', async () => {
      mockPrepare.mockRejectedValue(
        Object.assign(new Error('Set up an address alias first'), {
          code: 'alias_enforcement_required',
        }),
      )
      const { result, onResult } = renderApproval()

      await act(() => result.current.withSigning(vi.fn()))

      expect(onResult).toHaveBeenCalledWith({
        status: 'error',
        error: 'Set up an address alias first',
        code: DappErrorCode.ALIAS_REQUIRED,
      })
    })

    it('shows and reports an error when signing fails', async () => {
      mockPrepare.mockRejectedValue(new Error('signing failed'))
      const onSigned = vi.fn()
      const { result, onResult } = renderApproval()

      await act(() => result.current.withSigning(onSigned))

      expect(result.current.error).toBe('signing failed')
      expect(onResult).toHaveBeenCalledWith({
        status: 'error',
        error: 'signing failed',
        code: DappErrorCode.INTERNAL_ERROR,
      })
      expect(result.current.loading).toBe(false)
      expect(onSigned).not.toHaveBeenCalled()
    })

    it('locks for an unlock and reports nothing when the vault is locked', async () => {
      mockPrepare.mockRejectedValue(new Error(KEEPER_EPH_SIGN_LOCKED_ERROR))
      const onSigned = vi.fn()
      const { result, onResult, onClose } = renderApproval()

      await act(() => result.current.withSigning(onSigned))

      expect(AUTH_STUB.lock).toHaveBeenCalledTimes(1)
      expect(result.current.error).toBeNull()
      expect(onResult).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
      expect(onSigned).not.toHaveBeenCalled()
    })

    it('uses "Unknown error occurred" for non-Error throws', async () => {
      mockPrepare.mockRejectedValue('plain string error')
      const { result, onResult } = renderApproval()

      await act(() => result.current.withSigning(vi.fn()))

      expect(result.current.error).toBe('Unknown error occurred')
      expect(onResult).toHaveBeenCalledWith({
        status: 'error',
        error: 'Unknown error occurred',
        code: DappErrorCode.INTERNAL_ERROR,
      })
    })
  })
})
