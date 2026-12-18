import {
  SponsoredTransactionActions,
  SponsoredTransactionError,
} from '@evefrontier/wallet-core/sponsored-transaction'
import {
  clearWorldPackageVersionCache,
  deriveEntityObjectId,
  type EntityDerivation,
  getTenantEntityDerivation,
  getTenantWorldPackageIds,
  TenantId,
} from '@evefrontier/wallet-core/tenant'
import { DappErrorCode } from '@evevault/shared/types'
import { Transaction } from '@mysten/sui/transactions'
import { toBase64 } from '@mysten/sui/utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'wxt/browser'
import type { EveFrontierSponsoredTransactionMessage } from '@/lib/background/types'
import { beginApproval, releaseApproval } from '../approvalStorage'
import {
  handleSponsoredTransaction,
  toSponsoredInput,
} from '../sponsoredTransactionHandler'

const REQUEST_ID = '22222222-2222-2222-2222-222222222222'

type StorageListener = (changes: {
  [key: string]: Browser.storage.StorageChange
}) => void

// The promise overload of storage.local.get.
type StorageGet = (
  keys?: string | string[] | null,
) => Promise<Record<string, unknown>>

const { mocks, logMethods } = vi.hoisted(() => ({
  mocks: {
    executeSponsoredTransaction: vi.fn(),
    fetchUnsignedSponsoredTransaction: vi.fn(),
    getJwt: vi.fn(),
    getApiContext: vi.fn(),
    getUserForNetwork: vi.fn(),
    requireSigningPermission: vi.fn(),
    openPopupWindow: vi.fn(),
    sendToTab: vi.fn(),
    recordCount: vi.fn(),
    recordDuration: vi.fn(),
    getTelemetryRequestHeaders: vi.fn((): Record<string, string> => ({})),
    listPackageVersions: vi.fn(),
  },
  logMethods: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

vi.mock(
  '@evefrontier/wallet-core/sponsored-transaction',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@evefrontier/wallet-core/sponsored-transaction')
    >()),
    executeSponsoredTransaction: mocks.executeSponsoredTransaction,
    fetchUnsignedSponsoredTransaction: mocks.fetchUnsignedSponsoredTransaction,
  }),
)

vi.mock('@evefrontier/wallet-core/tenant', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@evefrontier/wallet-core/tenant')>()
  return {
    ...actual,
    getTenantWorldPackageIds: vi.fn(actual.getTenantWorldPackageIds),
  }
})

vi.mock('@evevault/shared/auth', () => ({
  getApiContext: mocks.getApiContext,
  getJwt: mocks.getJwt,
  getStoredChain: async () => 'sui:testnet',
  getUserForNetwork: mocks.getUserForNetwork,
}))

vi.mock('@evevault/shared/sui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@evevault/shared/sui')>()),
  createSuiClient: () => ({
    movePackageService: { listPackageVersions: mocks.listPackageVersions },
  }),
}))

vi.mock('@evevault/shared/telemetry', () => ({
  getTelemetryRequestHeaders: mocks.getTelemetryRequestHeaders,
  recordCount: mocks.recordCount,
  recordDuration: mocks.recordDuration,
}))

vi.mock('@evevault/shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@evevault/shared/utils')>()),
  createLogger: () => logMethods,
}))

vi.mock('@/lib/background/messaging/tabMessaging', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/background/messaging/tabMessaging')
  >()),
  sendToTab: mocks.sendToTab,
}))

vi.mock('@/lib/background/services/popupWindow', () => ({
  openPopupWindow: mocks.openPopupWindow,
}))

vi.mock('../signingPermissions', () => ({
  requireSigningPermission: mocks.requireSigningPermission,
}))

const metadata = { name: 'Name', description: '', url: '' }
const MANIFEST_ID = `0x${'5'.repeat(64)}`
const SENDER = `0x${'a'.repeat(64)}`

describe('toSponsoredInput', () => {
  it('keeps only metadata for update-metadata', () => {
    expect(
      toSponsoredInput({
        action: SponsoredTransactionActions.UPDATE_METADATA,
        entityId: '1',
        metadata,
        on: true,
      }),
    ).toEqual({
      txAction: SponsoredTransactionActions.UPDATE_METADATA,
      entityId: '1',
      metadata,
    })
  })

  it('keeps only on for set-power-grid', () => {
    expect(
      toSponsoredInput({
        action: SponsoredTransactionActions.SET_POWER_GRID,
        entityId: '1',
        metadata,
        on: false,
      }),
    ).toEqual({
      txAction: SponsoredTransactionActions.SET_POWER_GRID,
      entityId: '1',
      on: false,
    })
  })

  it('keeps only the name for manifest-create', () => {
    expect(
      toSponsoredInput({
        action: SponsoredTransactionActions.MANIFEST_CREATE,
        name: 'Corp members',
        entityId: '1',
        manifestId: MANIFEST_ID,
      }),
    ).toEqual({
      txAction: SponsoredTransactionActions.MANIFEST_CREATE,
      name: 'Corp members',
    })
  })

  it('keeps only the entity and manifest for manifest-attach', () => {
    expect(
      toSponsoredInput({
        action: SponsoredTransactionActions.MANIFEST_ATTACH,
        entityId: '1',
        manifestId: MANIFEST_ID,
        characterIds: [10],
      }),
    ).toEqual({
      txAction: SponsoredTransactionActions.MANIFEST_ATTACH,
      entityId: '1',
      manifestId: MANIFEST_ID,
    })
  })

  it('keeps only the entity for manifest-detach', () => {
    expect(
      toSponsoredInput({
        action: SponsoredTransactionActions.MANIFEST_DETACH,
        entityId: '1',
        manifestId: MANIFEST_ID,
      }),
    ).toEqual({
      txAction: SponsoredTransactionActions.MANIFEST_DETACH,
      entityId: '1',
    })
  })

  it.each([
    [{ action: SponsoredTransactionActions.MANIFEST_CREATE }],
    [{ action: SponsoredTransactionActions.MANIFEST_CREATE, name: '' }],
    [{ action: SponsoredTransactionActions.MANIFEST_CREATE, name: '   ' }],
    [{ action: SponsoredTransactionActions.MANIFEST_ATTACH, entityId: '1' }],
    [
      {
        action: SponsoredTransactionActions.MANIFEST_ATTACH,
        manifestId: MANIFEST_ID,
      },
    ],
    [{ action: SponsoredTransactionActions.MANIFEST_DETACH }],
  ])('rejects %o for missing fields', (request) => {
    expect(() => toSponsoredInput(request)).toThrow(
      'Invalid sponsored transaction request',
    )
  })

  it.each([
    SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS,
    SponsoredTransactionActions.MANIFEST_REMOVE_CHARACTERS,
  ])('keeps only the manifest and character ids for %s', (action) => {
    expect(
      toSponsoredInput({
        action,
        entityId: '1',
        manifestId: MANIFEST_ID,
        characterIds: [10, 11],
      }),
    ).toEqual({
      txAction: action,
      manifestId: MANIFEST_ID,
      characterIds: [10, 11],
    })
  })

  it.each([
    { action: 'online', entityId: '1', metadata },
    { action: SponsoredTransactionActions.UPDATE_METADATA, entityId: '1' },
    { action: SponsoredTransactionActions.UPDATE_METADATA, metadata },
    { action: SponsoredTransactionActions.SET_POWER_GRID, entityId: '1' },
    { action: SponsoredTransactionActions.SET_POWER_GRID, on: true },
    {
      action: SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS,
      manifestId: MANIFEST_ID,
    },
    {
      action: SponsoredTransactionActions.MANIFEST_REMOVE_CHARACTERS,
      characterIds: [10],
    },
  ])('rejects $action without its fields', (message) => {
    expect(() => toSponsoredInput(message)).toThrow(
      `Invalid sponsored transaction request: ${message.action}`,
    )
  })
})

describe('handleSponsoredTransaction', () => {
  let storageListeners: StorageListener[]
  let windowListeners: ((windowId: number) => void)[] = []

  const message = {
    id: 'sp1',
    message: {
      action: SponsoredTransactionActions.SET_POWER_GRID,
      entityId: '1',
      on: true,
    },
  } as EveFrontierSponsoredTransactionMessage

  const fromTab = {
    tab: { id: 7 },
    documentId: 'doc-1',
  } as Browser.runtime.MessageSender
  const fromDocument = { tabId: 7, documentId: 'doc-1' }

  const signOutcome = (outcome: string) => [
    'vault_sign_requests_total',
    { action: 'sign_sponsored_tx', outcome },
  ]
  const submitOutcome = (outcome: string) => [
    'vault_tx_submit_total',
    { source: 'sponsored', outcome },
  ]

  beforeEach(() => {
    storageListeners = []
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(REQUEST_ID)
    mocks.getJwt.mockResolvedValue({ id_token: 'id-token' })
    mocks.getApiContext.mockReturnValue({
      apiBaseUrl: 'https://api.test',
      tenant: 'tiaki',
    })
    mocks.getUserForNetwork.mockResolvedValue({
      profile: { sui_address: SENDER },
    })
    mocks.requireSigningPermission.mockResolvedValue({
      allowed: true,
      context: { origin: 'https://dapp.example' },
    })
    mocks.fetchUnsignedSponsoredTransaction.mockResolvedValue({
      bcsDataB64Bytes: 'bcs',
      preparationId: 'prep-1',
    })
    mocks.openPopupWindow.mockResolvedValue(99)
    windowListeners = []
    vi.stubGlobal('browser', {
      windows: {
        get: vi.fn(async () => ({})),
        onRemoved: {
          addListener: vi.fn((fn: (windowId: number) => void) => {
            windowListeners.push(fn)
          }),
          removeListener: vi.fn((fn: (windowId: number) => void) => {
            windowListeners = windowListeners.filter((l) => l !== fn)
          }),
        },
      },
      storage: {
        local: {
          set: vi.fn(async () => undefined),
          get: vi.fn(async () => ({})),
          remove: vi.fn(async () => undefined),
        },
        onChanged: {
          addListener: vi.fn((fn: StorageListener) => {
            storageListeners.push(fn)
          }),
          removeListener: vi.fn(),
        },
      },
    } as unknown as typeof browser)
  })

  it('refuses a sender with no identifiable page before preparing or prompting', async () => {
    await handleSponsoredTransaction(
      message,
      { tab: { id: 7 } } as Browser.runtime.MessageSender,
      vi.fn(),
    )

    expect(mocks.fetchUnsignedSponsoredTransaction).not.toHaveBeenCalled()
    expect(mocks.openPopupWindow).not.toHaveBeenCalled()
    expect(mocks.sendToTab).not.toHaveBeenCalled()
    expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('error'))
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  async function startRequest() {
    await handleSponsoredTransaction(message, fromTab, vi.fn())
    const listener = storageListeners[storageListeners.length - 1]
    if (!listener) throw new Error('expected a storage listener')
    return (result: Record<string, unknown>) =>
      listener({
        transactionResult: {
          newValue: { windowId: 99, requestId: REQUEST_ID, ...result },
        },
      })
  }

  it.each([
    [{}, null],
    [{ 'X-EveVault-Version': '0.1' }, '0.1'],
  ])('adds usage-statistics headers to gateway requests (%o)', async (extra, version) => {
    mocks.getTelemetryRequestHeaders.mockReturnValue(extra)
    const fetchMock = vi.fn(async () => new Response(null))
    vi.stubGlobal('fetch', fetchMock)

    await handleSponsoredTransaction(message, fromTab, vi.fn())
    const context = mocks.fetchUnsignedSponsoredTransaction.mock.calls[0][1]
    await context.fetch('https://api.test/x', {
      headers: { Authorization: 'Bearer t' },
    })

    const init = (
      fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    )[1]
    const headers = new Headers(init.headers)
    expect(headers.get('Authorization')).toBe('Bearer t')
    expect(headers.get('X-EveVault-Version')).toBe(version)
    vi.unstubAllGlobals()
  })

  it('refuses before calling the gateway when the tenant has no known world packages', async () => {
    vi.mocked(getTenantWorldPackageIds).mockReturnValueOnce([])
    mocks.getApiContext.mockReturnValue({
      apiBaseUrl: 'https://api.test',
      tenant: 'stillness',
    })

    await handleSponsoredTransaction(message, fromTab, vi.fn())

    expect(mocks.fetchUnsignedSponsoredTransaction).not.toHaveBeenCalled()
    expect(mocks.openPopupWindow).not.toHaveBeenCalled()
    expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('error'))
    expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
      type: 'sign_sponsored_transaction_error',
      code: DappErrorCode.UNSUPPORTED,
      error:
        'Sponsored transactions are not available on this server yet: the transaction cannot be verified',
      id: 'sp1',
    })
  })

  it.each(
    Object.values(TenantId),
  )('has world packages for the %s tenant', (tenant) => {
    expect(getTenantWorldPackageIds(tenant)).not.toHaveLength(0)
  })

  it('verifies the prepared bytes against the account when the tenant has world packages', async () => {
    mocks.getApiContext.mockReturnValue({
      apiBaseUrl: 'https://api.test',
      tenant: 'tiaki',
    })

    await handleSponsoredTransaction(message, fromTab, vi.fn())

    expect(mocks.getUserForNetwork).toHaveBeenCalledWith('sui:testnet')
    const context = mocks.fetchUnsignedSponsoredTransaction.mock.calls[0][1]
    expect(context.expectedSender).toBe(SENDER)
    expect(context.suiGrpcClient).toBeDefined()
    expect(context.getApiGatewayUrl('v2/x')).toBe('https://api.test/v2/x')
  })

  it('refuses to open a popup while another approval is open', async () => {
    vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValue({
      pendingAction: { windowId: 5, requestId: 'r0', timestamp: Date.now() },
    })

    await handleSponsoredTransaction(message, fromTab, vi.fn())

    expect(mocks.openPopupWindow).not.toHaveBeenCalled()
    expect(browser.storage.local.set).not.toHaveBeenCalled()
    expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
      type: 'sign_sponsored_transaction_error',
      code: DappErrorCode.BUSY,
      error:
        'Another approval request is already open in EVE Vault. Answer or close it, then try again.',
      id: 'sp1',
    })
  })

  it('leaves the approval slot free while the gateway prepares the transaction', async () => {
    let prepared: (value: unknown) => void = () => undefined
    mocks.fetchUnsignedSponsoredTransaction.mockReturnValue(
      new Promise((resolve) => {
        prepared = resolve
      }),
    )

    const request = handleSponsoredTransaction(message, fromTab, vi.fn())
    await vi.waitFor(() =>
      expect(mocks.fetchUnsignedSponsoredTransaction).toHaveBeenCalled(),
    )

    await expect(beginApproval()).resolves.toBe(true)
    releaseApproval()

    prepared({ bcsDataB64Bytes: 'bcs', preparationId: 'prep-1' })
    await request
    expect(mocks.openPopupWindow).toHaveBeenCalled()
  })

  it('refuses when verification applies but the account cannot be resolved', async () => {
    mocks.getApiContext.mockReturnValue({
      apiBaseUrl: 'https://api.test',
      tenant: 'tiaki',
    })
    mocks.getUserForNetwork.mockResolvedValue(null)

    await handleSponsoredTransaction(message, fromTab, vi.fn())

    expect(mocks.fetchUnsignedSponsoredTransaction).not.toHaveBeenCalled()
    expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('error'))
    expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
      type: 'sign_sponsored_transaction_error',
      code: DappErrorCode.NOT_LOGGED_IN,
      error: 'Could not resolve the account to verify the transaction',
      id: 'sp1',
    })
  })

  describe('with wallet-core verifying gateway bytes', () => {
    const SPONSOR = `0x${'b'.repeat(64)}`
    const [WORLD_PACKAGE] = getTenantWorldPackageIds(TenantId.TIAKI)
    const UPGRADED = `0x${'e'.repeat(64)}`
    const STRANGER = `0x${'f'.repeat(64)}`
    // Each package's versions as the fullnode reports them.
    const LINEAGES: Record<string, string[]> = {
      [UPGRADED]: [WORLD_PACKAGE, UPGRADED],
      [STRANGER]: [STRANGER],
    }
    const tiakiToken = `e30.${btoa(JSON.stringify({ tenant: 'tiaki' }))}.sig`

    const entityObjectId = (entityId: string) =>
      deriveEntityObjectId(
        'tiaki',
        entityId,
        getTenantEntityDerivation(TenantId.TIAKI) as EntityDerivation,
      )

    // The gateway's set-power-grid call on the entity derived from `entityId`.
    async function gatewayBytes({
      sender = SENDER,
      target = `${WORLD_PACKAGE}::power_grid::set_power_grid`,
      entityId = '1',
    } = {}) {
      const tx = new Transaction()
      tx.setSender(sender)
      tx.setGasOwner(SPONSOR)
      tx.setGasPrice(1000)
      tx.setGasBudget(10_000_000)
      tx.setGasPayment([
        {
          objectId: `0x${'c'.repeat(64)}`,
          version: '1',
          digest: '11111111111111111111111111111111',
        },
      ])
      tx.moveCall({
        target,
        arguments: [
          tx.sharedObjectRef({
            objectId: entityObjectId(entityId),
            initialSharedVersion: '1',
            mutable: true,
          }),
          tx.pure.u64(1),
          tx.pure.bool(true),
        ],
      })
      return toBase64(await tx.build())
    }

    beforeEach(async () => {
      const actual = await vi.importActual<
        typeof import('@evefrontier/wallet-core/sponsored-transaction')
      >('@evefrontier/wallet-core/sponsored-transaction')
      mocks.fetchUnsignedSponsoredTransaction.mockImplementation(
        actual.fetchUnsignedSponsoredTransaction,
      )
      mocks.getJwt.mockResolvedValue({ id_token: tiakiToken })
      mocks.getApiContext.mockReturnValue({
        apiBaseUrl: 'https://api.test',
        tenant: 'tiaki',
      })
      // wallet-core caches lineage answers for the whole module.
      clearWorldPackageVersionCache()
      mocks.listPackageVersions.mockImplementation(
        async ({ packageId }: { packageId: string }) => ({
          response: {
            versions: (LINEAGES[packageId] ?? []).map((id, i) => ({
              packageId: id,
              version: BigInt(i + 1),
            })),
          },
        }),
      )
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    function stubGateway(bcsDataB64Bytes: string) {
      const fetchMock = vi.fn(async () =>
        Response.json({ bcsDataB64Bytes, preparationId: 'prep-1' }),
      )
      vi.stubGlobal('fetch', fetchMock)
    }

    it('opens the popup for bytes that match the request', async () => {
      stubGateway(await gatewayBytes())

      await handleSponsoredTransaction(message, fromTab, vi.fn())

      expect(mocks.openPopupWindow).toHaveBeenCalled()
      expect(browser.storage.local.set).toHaveBeenCalled()
      expect(mocks.listPackageVersions).not.toHaveBeenCalled()
    })

    it('opens the popup for bytes that call an upgrade of a world package', async () => {
      stubGateway(
        await gatewayBytes({
          target: `${UPGRADED}::power_grid::set_power_grid`,
        }),
      )

      await handleSponsoredTransaction(message, fromTab, vi.fn())

      expect(mocks.listPackageVersions).toHaveBeenCalledWith(
        { packageId: UPGRADED },
        expect.anything(),
      )
      expect(mocks.openPopupWindow).toHaveBeenCalled()
    })

    it('rejects the bytes with a retryable error when the lookup fails', async () => {
      mocks.listPackageVersions.mockRejectedValue(new Error('unavailable'))
      stubGateway(
        await gatewayBytes({
          target: `${UPGRADED}::power_grid::set_power_grid`,
        }),
      )

      await handleSponsoredTransaction(message, fromTab, vi.fn())

      expect(logMethods.warn).toHaveBeenCalledWith(
        'World package lookup failed; unpinned packages are refused',
        { error: expect.any(Error) },
      )
      expect(mocks.openPopupWindow).not.toHaveBeenCalled()
      expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
        type: 'sign_sponsored_transaction_error',
        code: DappErrorCode.INTERNAL_ERROR,
        error:
          'Could not check the transaction against the world contracts; please try again',
        id: 'sp1',
      })
    })

    it('accepts an upgraded package once a failed lookup succeeds', async () => {
      // wallet-core must not cache a failed lookup as a refusal.
      mocks.listPackageVersions.mockRejectedValueOnce(new Error('unavailable'))
      const bytes = await gatewayBytes({
        target: `${UPGRADED}::power_grid::set_power_grid`,
      })
      stubGateway(bytes)
      await handleSponsoredTransaction(message, fromTab, vi.fn())
      expect(mocks.openPopupWindow).not.toHaveBeenCalled()

      stubGateway(bytes)
      await handleSponsoredTransaction(message, fromTab, vi.fn())

      expect(mocks.listPackageVersions).toHaveBeenCalledTimes(2)
      expect(mocks.openPopupWindow).toHaveBeenCalled()
    })

    it.each([
      [
        'another sender',
        { sender: `0x${'d'.repeat(64)}` },
        'The sponsored transaction sender is not the signing account',
      ],
      [
        'another entity',
        { entityId: '2' },
        'which is not the requested object',
      ],
      [
        'a call outside the world packages',
        { target: '0x2::transfer::public_transfer' },
        'which is not a world package',
      ],
      [
        'a call to a package that is no version of a world package',
        { target: `${STRANGER}::power_grid::set_power_grid` },
        'which is not a world package',
      ],
    ])('rejects bytes with %s before opening the popup', async (_, bytes, error) => {
      stubGateway(await gatewayBytes(bytes))

      await handleSponsoredTransaction(message, fromTab, vi.fn())

      expect(mocks.openPopupWindow).not.toHaveBeenCalled()
      expect(browser.storage.local.set).not.toHaveBeenCalled()
      expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('error'))
      expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
        type: 'sign_sponsored_transaction_error',
        code: DappErrorCode.INVALID_REQUEST,
        error: expect.stringContaining(error),
        id: 'sp1',
      })
    })
  })

  it.each([
    [
      { action: SponsoredTransactionActions.MANIFEST_CREATE, name: 'Corp' },
      { name: 'Corp' },
      ['entityId', 'manifestId', 'characterIds'],
    ],
    [
      {
        action: SponsoredTransactionActions.MANIFEST_ATTACH,
        entityId: '1',
        manifestId: MANIFEST_ID,
      },
      { entityId: '1', manifestId: MANIFEST_ID },
      ['name', 'characterIds'],
    ],
    [
      { action: SponsoredTransactionActions.MANIFEST_DETACH, entityId: '1' },
      { entityId: '1' },
      ['name', 'manifestId', 'characterIds'],
    ],
  ])('stores the details of %o for the approval popup', async (request, details, absent) => {
    await handleSponsoredTransaction(
      { id: 'sp1', message: request } as EveFrontierSponsoredTransactionMessage,
      fromTab,
      vi.fn(),
    )

    const { pendingAction } = vi.mocked(browser.storage.local.set).mock
      .calls[0][0] as { pendingAction: Record<string, unknown> }
    expect(pendingAction).toMatchObject({
      sponsoredAction: request.action,
      ...details,
    })
    for (const key of absent) expect(pendingAction).not.toHaveProperty(key)
  })

  it('stores manifest details for the approval popup', async () => {
    await handleSponsoredTransaction(
      {
        id: 'sp1',
        message: {
          action: SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS,
          manifestId: MANIFEST_ID,
          characterIds: [10, 11],
        },
      } as EveFrontierSponsoredTransactionMessage,
      fromTab,
      vi.fn(),
    )

    expect(mocks.fetchUnsignedSponsoredTransaction).toHaveBeenCalledWith(
      {
        txAction: SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS,
        manifestId: MANIFEST_ID,
        characterIds: [10, 11],
      },
      expect.any(Object),
    )
    const { pendingAction } = vi.mocked(browser.storage.local.set).mock
      .calls[0][0] as { pendingAction: Record<string, unknown> }
    expect(pendingAction).toMatchObject({
      sponsoredAction: SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS,
      manifestId: MANIFEST_ID,
      characterIds: [10, 11],
      tenant: 'tiaki',
    })
    expect(pendingAction).not.toHaveProperty('entityId')
  })

  it('records an error when there is no session', async () => {
    mocks.getJwt.mockResolvedValue(null)

    await handleSponsoredTransaction(message, fromTab, vi.fn())

    expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('error'))
    expect(mocks.sendToTab).toHaveBeenCalledWith(
      fromDocument,
      expect.objectContaining({ type: 'sign_sponsored_transaction_error' }),
    )
  })

  it('records no_permission when the site is not connected', async () => {
    mocks.requireSigningPermission.mockResolvedValue({
      allowed: false,
      error: 'not connected',
    })

    await handleSponsoredTransaction(message, fromTab, vi.fn())

    expect(mocks.recordCount).toHaveBeenCalledWith(
      ...signOutcome('no_permission'),
    )
  })

  it('records an error when preparing the transaction fails', async () => {
    mocks.fetchUnsignedSponsoredTransaction.mockRejectedValue(
      new Error('prepare failed'),
    )

    await handleSponsoredTransaction(message, fromTab, vi.fn())

    expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('error'))
    expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
      type: 'sign_sponsored_transaction_error',
      code: DappErrorCode.INTERNAL_ERROR,
      error: 'prepare failed',
      id: 'sp1',
    })
  })

  it.each([
    [401, DappErrorCode.NOT_LOGGED_IN],
    [403, DappErrorCode.NOT_LOGGED_IN],
    [404, DappErrorCode.INVALID_REQUEST],
    [408, DappErrorCode.TIMEOUT],
    [429, DappErrorCode.BUSY],
    [503, DappErrorCode.INTERNAL_ERROR],
  ])('codes a gateway %i when preparing as %s', async (httpStatus, code) => {
    mocks.fetchUnsignedSponsoredTransaction.mockRejectedValue(
      new SponsoredTransactionError('fetch_failed', 'refused', { httpStatus }),
    )

    await handleSponsoredTransaction(message, fromTab, vi.fn())

    expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
      type: 'sign_sponsored_transaction_error',
      code,
      error: 'refused',
      id: 'sp1',
    })
  })

  it.each([
    [
      'a gateway refusal',
      new SponsoredTransactionError('execute_failed', 'refused', {
        httpStatus: 400,
      }),
      DappErrorCode.INVALID_REQUEST,
    ],
    [
      'a failed execution',
      new SponsoredTransactionError('execute_failed', 'refused', {
        httpStatus: 200,
        raw: { executionStatus: 'failure' },
      }),
      DappErrorCode.INTERNAL_ERROR,
    ],
    [
      'a rate limit',
      new SponsoredTransactionError('execute_failed', 'refused', {
        httpStatus: 429,
      }),
      DappErrorCode.BUSY,
    ],
    [
      'a gateway timeout',
      new SponsoredTransactionError('execute_failed', 'refused', {
        httpStatus: 408,
      }),
      DappErrorCode.OUTCOME_UNKNOWN,
    ],
    [
      'a gateway error',
      new SponsoredTransactionError('execute_failed', 'refused', {
        httpStatus: 502,
      }),
      DappErrorCode.OUTCOME_UNKNOWN,
    ],
    [
      'a success without a digest',
      new SponsoredTransactionError('invalid_shape', 'refused', {
        httpStatus: 200,
        raw: { executionStatus: 'success' },
      }),
      DappErrorCode.OUTCOME_UNKNOWN,
    ],
  ])('codes %s when executing', async (_, error, code) => {
    mocks.executeSponsoredTransaction.mockRejectedValue(error)
    const fireResult = await startRequest()

    fireResult({ status: 'signed', zkSignature: 'zk', preparationId: 'prep-1' })

    await vi.waitFor(() =>
      expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
        type: 'sign_sponsored_transaction_error',
        code,
        error: 'refused',
        id: 'sp1',
      }),
    )
  })

  it('ignores a stored code on a result that is not an error', async () => {
    const fireResult = await startRequest()

    fireResult({ status: 'signed', code: 'alias_required' })

    expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
      type: 'sign_sponsored_transaction_error',
      code: DappErrorCode.INTERNAL_ERROR,
      error: 'Transaction rejected or failed',
      id: 'sp1',
    })
  })

  it('records an approved request that lands on chain', async () => {
    mocks.executeSponsoredTransaction.mockResolvedValue({
      digest: 'digest',
      executionStatus: 'success',
    })
    const fireResult = await startRequest()

    fireResult({ status: 'signed', zkSignature: 'zk', preparationId: 'prep-1' })

    await vi.waitFor(() =>
      expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
        type: 'sign_success',
        digest: 'digest',
        executionStatus: 'success',
        id: 'sp1',
      }),
    )
    expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('approved'))
    expect(mocks.recordCount).toHaveBeenCalledWith(...submitOutcome('success'))
    expect(mocks.recordDuration).toHaveBeenCalledWith(
      'vault_tx_confirm_seconds',
      { source: 'sponsored' },
      expect.any(Number),
    )
  })

  it('records an on-chain failure', async () => {
    mocks.executeSponsoredTransaction.mockResolvedValue({
      digest: 'digest',
      executionStatus: 'failure',
    })
    const fireResult = await startRequest()

    fireResult({ status: 'signed', zkSignature: 'zk', preparationId: 'prep-1' })

    await vi.waitFor(() =>
      expect(mocks.recordCount).toHaveBeenCalledWith(
        ...submitOutcome('onchain_failure'),
      ),
    )
  })

  it('records an rpc error when execution fails', async () => {
    mocks.executeSponsoredTransaction.mockRejectedValue(new Error('down'))
    const fireResult = await startRequest()

    fireResult({ status: 'signed', zkSignature: 'zk', preparationId: 'prep-1' })

    await vi.waitFor(() =>
      expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
        type: 'sign_sponsored_transaction_error',
        code: DappErrorCode.OUTCOME_UNKNOWN,
        error: 'down',
        id: 'sp1',
      }),
    )
    expect(mocks.recordCount).toHaveBeenCalledWith(
      ...submitOutcome('rpc_error'),
    )
  })

  it('records a rejection and tells the page', async () => {
    const fireResult = await startRequest()

    fireResult({ status: 'rejected' })

    expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('rejected'))
    expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
      type: 'sign_sponsored_transaction_error',
      code: DappErrorCode.USER_REJECTED,
      error: 'Transaction rejected or failed',
      id: 'sp1',
    })
  })

  it('passes on the error code the popup stored', async () => {
    const fireResult = await startRequest()

    fireResult({
      status: 'error',
      code: DappErrorCode.ALIAS_REQUIRED,
      error: 'Set an alias',
    })

    expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
      type: 'sign_sponsored_transaction_error',
      code: DappErrorCode.ALIAS_REQUIRED,
      error: 'Set an alias',
      id: 'sp1',
    })
  })

  it('answers the page when a signed result is missing its signature', async () => {
    const fireResult = await startRequest()

    fireResult({ status: 'signed', preparationId: 'prep' })

    expect(mocks.executeSponsoredTransaction).not.toHaveBeenCalled()
    expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
      type: 'sign_sponsored_transaction_error',
      code: DappErrorCode.INTERNAL_ERROR,
      error: 'Transaction rejected or failed',
      id: 'sp1',
    })
  })

  it('answers the dApp and records abandoned when the window is closed', async () => {
    await startRequest()

    for (const listener of [...windowListeners]) listener(99)

    await vi.waitFor(() =>
      expect(mocks.sendToTab).toHaveBeenCalledWith(fromDocument, {
        type: 'sign_sponsored_transaction_error',
        code: DappErrorCode.USER_REJECTED,
        error: 'The approval window was closed without a response',
        id: 'sp1',
      }),
    )
    expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('abandoned'))
    expect(windowListeners).toHaveLength(0)
  })

  it('executes a result stored just before the window closed', async () => {
    mocks.executeSponsoredTransaction.mockResolvedValue({
      digest: 'digest',
      executionStatus: 'success',
    })
    await startRequest()
    vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValueOnce({
      transactionResult: {
        windowId: 99,
        requestId: REQUEST_ID,
        status: 'signed',
        zkSignature: 'zk',
        preparationId: 'prep-1',
      },
    })

    for (const listener of [...windowListeners]) listener(99)

    await vi.waitFor(() =>
      expect(mocks.executeSponsoredTransaction).toHaveBeenCalled(),
    )
    expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('approved'))
    expect(mocks.recordCount).not.toHaveBeenCalledWith(
      ...signOutcome('abandoned'),
    )
  })

  it('records an abandoned request and clears only its own storage', async () => {
    vi.useFakeTimers()
    vi.mocked(browser.storage.local.get as StorageGet).mockResolvedValue({
      pendingAction: { requestId: 'newer-request' },
    })
    await startRequest()

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

    expect(mocks.recordCount).toHaveBeenCalledWith(...signOutcome('abandoned'))
    expect(browser.storage.local.remove).not.toHaveBeenCalled()
  })
})
