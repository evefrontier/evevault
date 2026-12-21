import {
  SponsoredTransactionActions,
  type SponsoredTransactionInput,
} from '@evefrontier/wallet-core/sponsored-transaction'
import { EVEFRONTIER_SPONSORED_TRANSACTION } from '@evefrontier/wallet-core/wallet-features'
import { WalletStandardMessageTypes } from '@evevault/shared'
import { DappErrorCode } from '@evevault/shared/types'
import {
  StandardConnect,
  StandardDisconnect,
  StandardEvents,
  SUI_DEVNET_CHAIN,
  SUI_LOCALNET_CHAIN,
  SUI_TESTNET_CHAIN,
  SuiSignAndExecuteTransaction,
  SuiSignPersonalMessage,
  SuiSignTransaction,
} from '@mysten/wallet-standard'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_VERSION, BUILD_COMMIT } from '@/lib/appVersion'
import { EveVaultWallet } from '../index'
import {
  APPROVAL_TIMEOUT_MS,
  SILENT_CONNECT_TIMEOUT_MS,
} from '../vaultMessages'
import { EVEFRONTIER_VAULT_VERSION } from '../walletFeatures'

const { logger } = vi.hoisted(() => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

vi.mock('@evevault/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@evevault/shared/utils')>()
  return {
    ...actual,
    createLogger: () => logger,
  }
})

describe('EveVaultWallet', () => {
  beforeEach(() => {
    vi.spyOn(window, 'postMessage').mockImplementation(() => undefined)
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(
      'request-id' as `${string}-${string}-${string}-${string}-${string}`,
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  function lastPostedMessage() {
    const calls = vi.mocked(window.postMessage).mock.calls
    return calls[calls.length - 1][0] as Record<string, unknown>
  }

  // Same-origin and posted by the page window itself, matching the connect
  // listener's source+origin guard.
  function dispatchVaultMessage(data: Record<string, unknown>) {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: window.location.origin,
        source: window,
        data: {
          __from: 'Eve Vault',
          id: 'request-id',
          ...data,
        },
      }),
    )
  }

  function makeTransaction(json = 'tx-json') {
    return {
      toJSON: vi.fn().mockResolvedValue(json),
    }
  }

  async function connectLocalnet(wallet: EveVaultWallet) {
    const promise = wallet.features[StandardConnect].connect()

    dispatchVaultMessage({
      type: 'auth_success',
      chain: SUI_LOCALNET_CHAIN,
      address: '0xlocal',
    })

    return promise
  }

  it('exposes wallet identity and current chains', () => {
    const wallet = new EveVaultWallet()

    expect(wallet.version).toBe('1.0.0')
    expect(wallet.name).toBe('Eve Vault')
    expect(wallet.icon).toMatch(/^data:image\/png;base64,/)
    expect(wallet.chains).toEqual([SUI_TESTNET_CHAIN, SUI_DEVNET_CHAIN])
  })

  it('exposes the extension build info distinct from the wallet-standard version', () => {
    const wallet = new EveVaultWallet()

    const versionFeature = wallet.features[EVEFRONTIER_VAULT_VERSION]
    expect(versionFeature.vaultVersion).toBe(APP_VERSION)
    expect(versionFeature.vaultVersion).toMatch(/^\d+\.\d+\.\d+/)
    // The client build version must not be conflated with the spec version.
    expect(versionFeature.vaultVersion).not.toBe(wallet.version)
    // Build provenance for disambiguating which client/build is connected.
    expect(versionFeature.commit).toBe(BUILD_COMMIT)
    expect(typeof versionFeature.platform).toBe('string')
  })

  it('connects to localnet auth success and supports silent reconnect when accounts exist', async () => {
    const wallet = new EveVaultWallet()

    await expect(connectLocalnet(wallet)).resolves.toEqual({
      accounts: expect.arrayContaining([
        expect.objectContaining({ address: '0xlocal' }),
      ]),
    })

    vi.mocked(window.postMessage).mockClear()
    await expect(
      wallet.features[StandardConnect].connect({ silent: true }),
    ).resolves.toEqual({
      accounts: expect.arrayContaining([
        expect.objectContaining({ address: '0xlocal' }),
      ]),
    })
    expect(window.postMessage).not.toHaveBeenCalled()
  })

  it('rejects connect when the auth response is not successful', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[StandardConnect].connect()

    dispatchVaultMessage({
      type: 'auth_error',
      error: { message: 'Authentication denied' },
    })

    await expect(promise).rejects.toThrow('Authentication denied')
  })

  it('rejects connect with the code and a plain-text error from the vault', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[StandardConnect].connect()

    dispatchVaultMessage({
      type: 'auth_error',
      code: DappErrorCode.VAULT_LOCKED,
      error: 'Unlock the vault first.',
    })

    await expect(promise).rejects.toMatchObject({
      code: DappErrorCode.VAULT_LOCKED,
      message: 'Unlock the vault first.',
    })
  })

  it('uses a generic connect error message when auth failure omits a message', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[StandardConnect].connect()

    dispatchVaultMessage({
      type: 'auth_error',
      error: {},
    })

    await expect(promise).rejects.toThrow('Authentication failed')
  })

  it('rejects connect when no auth response arrives before the timeout', async () => {
    vi.useFakeTimers()
    const wallet = new EveVaultWallet()
    const promise = wallet.features[StandardConnect].connect()
    const expectation = expect(promise).rejects.toMatchObject({
      code: DappErrorCode.TIMEOUT,
      message: 'Connection request timed out',
    })

    await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS)

    await expectation
  })

  it('rejects connect when auth_success cannot be resolved into accounts', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[StandardConnect].connect()

    dispatchVaultMessage({
      type: 'auth_success',
      chain: SUI_LOCALNET_CHAIN,
    })

    await expect(promise).rejects.toThrow(
      'Localnet auth_success missing address',
    )
  })

  it('marks only silent connect requests as silent on the bridge', async () => {
    const wallet = new EveVaultWallet()

    const interactive = wallet.features[StandardConnect].connect()
    expect(lastPostedMessage()).toEqual({
      __to: 'Eve Vault',
      type: 'connect',
      id: 'request-id',
    })

    const silent = wallet.features[StandardConnect].connect({ silent: true })
    expect(lastPostedMessage()).toEqual({
      __to: 'Eve Vault',
      type: 'connect',
      id: 'request-id',
      silent: true,
    })

    dispatchVaultMessage({ type: 'auth_error', error: {} })

    await expect(interactive).rejects.toThrow('Authentication failed')
    await expect(silent).resolves.toEqual({ accounts: [] })
  })

  it('returns no accounts when the vault declines a silent connect', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[StandardConnect].connect({ silent: true })

    dispatchVaultMessage({
      type: 'auth_error',
      error: { message: 'Silent connect declined: vault is locked.' },
    })

    await expect(promise).resolves.toEqual({ accounts: [] })
  })

  it('returns no accounts and warns when a silent auth_success cannot be resolved into accounts', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[StandardConnect].connect({ silent: true })

    dispatchVaultMessage({
      type: 'auth_success',
      chain: SUI_LOCALNET_CHAIN,
    })

    await expect(promise).resolves.toEqual({ accounts: [] })
    expect(logger.warn).toHaveBeenCalledWith(
      '[SuiWallet] Silent connect returned no accounts',
      expect.any(Error),
    )
  })

  it('returns no accounts when a silent connect gets no reply before its shorter timeout', async () => {
    vi.useFakeTimers()
    const wallet = new EveVaultWallet()
    const promise = wallet.features[StandardConnect].connect({ silent: true })
    let settled = false
    void promise.then(() => {
      settled = true
    })

    await vi.advanceTimersByTimeAsync(SILENT_CONNECT_TIMEOUT_MS - 1)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)

    await expect(promise).resolves.toEqual({ accounts: [] })
  })

  it('ignores unrelated connect messages until the matching auth response arrives', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[StandardConnect].connect()

    window.dispatchEvent(new MessageEvent('message'))
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          __from: 'Elsewhere',
          id: 'request-id',
          type: 'auth_error',
          error: { message: 'ignored wrong source' },
        },
      }),
    )
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          __from: 'Eve Vault',
          id: 'other-request',
          type: 'auth_error',
          error: { message: 'ignored wrong id' },
        },
      }),
    )
    dispatchVaultMessage({
      type: 'auth_success',
      chain: SUI_LOCALNET_CHAIN,
      address: '0xlocal',
    })

    await expect(promise).resolves.toEqual({
      accounts: expect.arrayContaining([
        expect.objectContaining({ address: '0xlocal' }),
      ]),
    })
  })

  it('ignores a same-origin connect response from a different window source', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[StandardConnect].connect()

    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    // Shares the page origin but comes from the iframe window, so it must not be
    // able to inject account metadata into the connect flow.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: window.location.origin,
        source: iframe.contentWindow,
        data: {
          __from: 'Eve Vault',
          id: 'request-id',
          type: 'auth_success',
          chain: SUI_LOCALNET_CHAIN,
          address: '0xspoofed',
        },
      }),
    )
    // Same-window response still settles the connect.
    dispatchVaultMessage({
      type: 'auth_success',
      chain: SUI_LOCALNET_CHAIN,
      address: '0xlocal',
    })

    await expect(promise).resolves.toEqual({
      accounts: expect.arrayContaining([
        expect.objectContaining({ address: '0xlocal' }),
      ]),
    })
  })

  it('emits chain and feature changes to subscribed listeners', () => {
    const wallet = new EveVaultWallet()
    const listener = vi.fn()
    const unsubscribe = wallet.features[StandardEvents].on('change', listener)
    const features = { 'test:feature': { version: '1.0.0' } }

    wallet.setChain(SUI_DEVNET_CHAIN)
    wallet.setChain(SUI_DEVNET_CHAIN)
    wallet.setFeatures(features)
    unsubscribe()
    wallet.setChain(SUI_TESTNET_CHAIN)

    expect(listener).toHaveBeenCalledTimes(2)
    expect(listener).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        chains: [SUI_DEVNET_CHAIN],
      }),
    )
    expect(listener).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        features,
      }),
    )
  })

  it('logs listener errors and continues notifying remaining listeners', () => {
    const wallet = new EveVaultWallet()
    const throwingListener = vi.fn(() => {
      throw new Error('listener failed')
    })
    const secondListener = vi.fn()

    wallet.features[StandardEvents].on('change', throwingListener)
    wallet.features[StandardEvents].on('change', secondListener)

    wallet.setChain(SUI_DEVNET_CHAIN)

    expect(throwingListener).toHaveBeenCalled()
    expect(secondListener).toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalledWith(
      'Error in wallet event listener',
      expect.any(Error),
    )
  })

  it('revokes dApp permission and emits one account change when disconnecting', async () => {
    const wallet = new EveVaultWallet()
    await connectLocalnet(wallet)
    const listener = vi.fn()
    wallet.features[StandardEvents].on('change', listener)

    vi.mocked(window.postMessage).mockClear()
    const disconnect = wallet.features[StandardDisconnect]?.disconnect()

    expect(lastPostedMessage()).toEqual({
      __to: 'Eve Vault',
      id: 'request-id',
      type: WalletStandardMessageTypes.DISCONNECT,
    })

    dispatchVaultMessage({ type: 'disconnect_success' })
    await disconnect

    // Repeated disconnects still revoke stored origin permission, but should
    // not emit another account-change event once accounts are already cleared.
    vi.mocked(window.postMessage).mockClear()
    const repeatedDisconnect = wallet.features[StandardDisconnect]?.disconnect()

    expect(lastPostedMessage()).toEqual({
      __to: 'Eve Vault',
      id: 'request-id',
      type: WalletStandardMessageTypes.DISCONNECT,
    })

    dispatchVaultMessage({ type: 'disconnect_success' })
    await repeatedDisconnect

    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        accounts: [],
      }),
    )
  })

  it('keeps accounts connected when permission revocation fails', async () => {
    const wallet = new EveVaultWallet()
    await connectLocalnet(wallet)
    const listener = vi.fn()
    wallet.features[StandardEvents].on('change', listener)

    const disconnect = wallet.features[StandardDisconnect]?.disconnect()
    dispatchVaultMessage({
      type: 'disconnect_error',
      error: { message: 'revocation failed' },
    })

    await expect(disconnect).rejects.toThrow('revocation failed')
    expect(wallet.accounts).toEqual(
      expect.arrayContaining([expect.objectContaining({ address: '0xlocal' })]),
    )
    expect(listener).not.toHaveBeenCalled()
  })

  it('signs a personal message by posting the expected request and mapping the response', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[SuiSignPersonalMessage].signPersonalMessage(
      {
        message: new Uint8Array([1, 2]),
        account: { address: '0xaccount' },
      } as never,
    )

    expect(lastPostedMessage()).toEqual({
      __to: 'Eve Vault',
      id: 'request-id',
      action: 'sign_personal_message',
      message: new Uint8Array([1, 2]),
      account: { address: '0xaccount' },
    })

    dispatchVaultMessage({
      type: 'sign_success',
      bytes: 'message-bytes',
      signature: 'message-signature',
    })

    await expect(promise).resolves.toEqual({
      bytes: 'message-bytes',
      signature: 'message-signature',
    })
  })

  it('signs a transaction using the current chain when input has no chain', async () => {
    const wallet = new EveVaultWallet()
    const transaction = makeTransaction()
    const promise = wallet.features[SuiSignTransaction].signTransaction({
      transaction,
      account: { address: '0xaccount' },
    } as never)

    await vi.waitFor(() => {
      expect(lastPostedMessage()).toEqual({
        __to: 'Eve Vault',
        id: 'request-id',
        action: 'sign_transaction',
        transaction: 'tx-json',
        account: { address: '0xaccount' },
        chain: SUI_TESTNET_CHAIN,
      })
    })

    dispatchVaultMessage({
      type: 'sign_success',
      bytes: 'tx-bytes',
      signature: 'tx-signature',
    })

    await expect(promise).resolves.toEqual({
      bytes: 'tx-bytes',
      signature: 'tx-signature',
    })
  })

  it('signs and executes a transaction using the explicit input chain', async () => {
    const wallet = new EveVaultWallet()
    const transaction = makeTransaction('execute-json')
    const result = { digest: 'digest', effects: 'effects' }
    const promise = wallet.features[
      SuiSignAndExecuteTransaction
    ].signAndExecuteTransaction({
      transaction,
      account: { address: '0xaccount' },
      chain: SUI_DEVNET_CHAIN,
    } as never)

    await vi.waitFor(() => {
      expect(lastPostedMessage()).toEqual({
        __to: 'Eve Vault',
        id: 'request-id',
        action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
        transaction: 'execute-json',
        account: { address: '0xaccount' },
        chain: SUI_DEVNET_CHAIN,
      })
    })

    dispatchVaultMessage({
      type: 'sign_and_execute_transaction_success',
      result,
    })

    await expect(promise).resolves.toBe(result)
  })

  it('signs and executes a transaction using the current chain when input has no chain', async () => {
    const wallet = new EveVaultWallet()
    const transaction = makeTransaction('execute-current-chain-json')
    const result = { digest: 'digest', effects: 'effects' }
    const promise = wallet.features[
      SuiSignAndExecuteTransaction
    ].signAndExecuteTransaction({
      transaction,
      account: { address: '0xaccount' },
    } as never)

    await vi.waitFor(() => {
      expect(lastPostedMessage()).toEqual({
        __to: 'Eve Vault',
        id: 'request-id',
        action: WalletStandardMessageTypes.SIGN_AND_EXECUTE_TRANSACTION,
        transaction: 'execute-current-chain-json',
        account: { address: '0xaccount' },
        chain: SUI_TESTNET_CHAIN,
      })
    })

    dispatchVaultMessage({
      type: 'sign_and_execute_transaction_success',
      result,
    })

    await expect(promise).resolves.toBe(result)
  })

  it('signs an update-metadata sponsored transaction with all metadata fields', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[
      EVEFRONTIER_SPONSORED_TRANSACTION
    ].signSponsoredTransaction({
      txAction: SponsoredTransactionActions.UPDATE_METADATA,
      entityId: '1',
      metadata: { name: 'Name', description: '', url: '' },
    })

    expect(lastPostedMessage()).toEqual({
      __to: 'Eve Vault',
      id: 'request-id',
      action: WalletStandardMessageTypes.EVEFRONTIER_SIGN_SPONSORED_TRANSACTION,
      message: {
        action: SponsoredTransactionActions.UPDATE_METADATA,
        entityId: '1',
        metadata: { name: 'Name', description: '', url: '' },
      },
    })

    dispatchVaultMessage({
      type: 'sign_success',
      digest: 'digest',
      executionStatus: 'success',
    })

    await expect(promise).resolves.toEqual({
      digest: 'digest',
      executionStatus: 'success',
    })
  })

  it('signs a set-power-grid sponsored transaction without metadata', async () => {
    const wallet = new EveVaultWallet()
    const promise = wallet.features[
      EVEFRONTIER_SPONSORED_TRANSACTION
    ].signSponsoredTransaction({
      txAction: SponsoredTransactionActions.SET_POWER_GRID,
      entityId: '1',
      on: false,
    })

    expect(lastPostedMessage()).toEqual({
      __to: 'Eve Vault',
      id: 'request-id',
      action: WalletStandardMessageTypes.EVEFRONTIER_SIGN_SPONSORED_TRANSACTION,
      message: {
        action: SponsoredTransactionActions.SET_POWER_GRID,
        entityId: '1',
        on: false,
      },
    })

    dispatchVaultMessage({
      type: 'sign_success',
      digest: 'digest',
      executionStatus: 'success',
    })

    await expect(promise).resolves.toEqual({
      digest: 'digest',
      executionStatus: 'success',
    })
  })

  it('signs a manifest sponsored transaction with its character ids', async () => {
    const wallet = new EveVaultWallet()
    const manifestId = `0x${'5'.repeat(64)}`
    const promise = wallet.features[
      EVEFRONTIER_SPONSORED_TRANSACTION
    ].signSponsoredTransaction({
      txAction: SponsoredTransactionActions.MANIFEST_REMOVE_CHARACTERS,
      manifestId,
      characterIds: [3000010, 3000011],
    })

    expect(lastPostedMessage()).toEqual({
      __to: 'Eve Vault',
      id: 'request-id',
      action: WalletStandardMessageTypes.EVEFRONTIER_SIGN_SPONSORED_TRANSACTION,
      message: {
        action: SponsoredTransactionActions.MANIFEST_REMOVE_CHARACTERS,
        manifestId,
        characterIds: [3000010, 3000011],
      },
    })

    dispatchVaultMessage({
      type: 'sign_success',
      digest: 'digest',
      executionStatus: 'success',
    })

    await expect(promise).resolves.toEqual({
      digest: 'digest',
      executionStatus: 'success',
    })
  })

  it.each([
    [
      { txAction: SponsoredTransactionActions.MANIFEST_CREATE, name: 'Corp' },
      { action: SponsoredTransactionActions.MANIFEST_CREATE, name: 'Corp' },
    ],
    [
      {
        txAction: SponsoredTransactionActions.MANIFEST_ATTACH,
        entityId: '42',
        manifestId: `0x${'5'.repeat(64)}`,
      },
      {
        action: SponsoredTransactionActions.MANIFEST_ATTACH,
        entityId: '42',
        manifestId: `0x${'5'.repeat(64)}`,
      },
    ],
    [
      { txAction: SponsoredTransactionActions.MANIFEST_DETACH, entityId: '42' },
      { action: SponsoredTransactionActions.MANIFEST_DETACH, entityId: '42' },
    ],
  ] as [
    SponsoredTransactionInput,
    Record<string, unknown>,
  ][])('posts %o as a manifest sponsored transaction', async (input, message) => {
    const wallet = new EveVaultWallet()
    const promise =
      wallet.features[
        EVEFRONTIER_SPONSORED_TRANSACTION
      ].signSponsoredTransaction(input)

    expect(lastPostedMessage()).toEqual({
      __to: 'Eve Vault',
      id: 'request-id',
      action: WalletStandardMessageTypes.EVEFRONTIER_SIGN_SPONSORED_TRANSACTION,
      message,
    })

    dispatchVaultMessage({
      type: 'sign_success',
      digest: 'digest',
      executionStatus: 'success',
    })

    await expect(promise).resolves.toEqual({
      digest: 'digest',
      executionStatus: 'success',
    })
  })

  it.each([
    ['strings', ['3000010']],
    ['bigints', [3000010n]],
    ['a string', '3000010'],
  ])('rejects manifest character ids given as %s', async (_, characterIds) => {
    const wallet = new EveVaultWallet()
    vi.mocked(window.postMessage).mockClear()

    await expect(
      wallet.features[
        EVEFRONTIER_SPONSORED_TRANSACTION
      ].signSponsoredTransaction({
        txAction: SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS,
        manifestId: `0x${'5'.repeat(64)}`,
        characterIds,
      } as unknown as SponsoredTransactionInput),
    ).rejects.toThrow('characterIds must be an array of numbers')
    expect(window.postMessage).not.toHaveBeenCalled()
  })

  it.each([
    [
      'update-metadata without metadata',
      { txAction: SponsoredTransactionActions.UPDATE_METADATA, entityId: '1' },
      'metadata must be an object',
    ],
    [
      'manifest-attach without a manifestId',
      { txAction: SponsoredTransactionActions.MANIFEST_ATTACH, entityId: '1' },
      'manifestId must be a string',
    ],
    [
      'manifest-create with a numeric name',
      { txAction: SponsoredTransactionActions.MANIFEST_CREATE, name: 7 },
      'name must be a non-blank string',
    ],
    [
      'set-power-grid with a string on',
      {
        txAction: SponsoredTransactionActions.SET_POWER_GRID,
        entityId: '1',
        on: 'yes',
      },
      'on must be a boolean',
    ],
  ])('rejects %s as an invalid request', async (_, input, message) => {
    const wallet = new EveVaultWallet()
    vi.mocked(window.postMessage).mockClear()

    await expect(
      wallet.features[
        EVEFRONTIER_SPONSORED_TRANSACTION
      ].signSponsoredTransaction(input as unknown as SponsoredTransactionInput),
    ).rejects.toMatchObject({ code: DappErrorCode.INVALID_REQUEST, message })
    expect(window.postMessage).not.toHaveBeenCalled()
  })

  it('tells the dApp a timed-out transaction may still execute', async () => {
    vi.useFakeTimers()
    const wallet = new EveVaultWallet()
    const promise = wallet.features[
      SuiSignAndExecuteTransaction
    ].signAndExecuteTransaction({
      transaction: makeTransaction('execute-json'),
      account: { address: '0xaccount' },
      chain: SUI_DEVNET_CHAIN,
    } as never)
    const expectation = expect(promise).rejects.toMatchObject({
      code: DappErrorCode.OUTCOME_UNKNOWN,
    })

    await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS)

    await expectation
  })

  it('rejects a sponsored transaction with an unsupported action', async () => {
    const wallet = new EveVaultWallet()
    vi.mocked(window.postMessage).mockClear()

    await expect(
      wallet.features[
        EVEFRONTIER_SPONSORED_TRANSACTION
      ].signSponsoredTransaction({
        txAction: 'online',
        assembly: '1',
        assemblyType: 'SmartStorageUnit',
      } as unknown as SponsoredTransactionInput),
    ).rejects.toThrow('Unsupported sponsored transaction action: online')
    expect(window.postMessage).not.toHaveBeenCalled()
  })
})
