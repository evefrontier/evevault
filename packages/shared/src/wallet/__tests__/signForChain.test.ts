import type { User } from 'oidc-client-ts'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('#/wallet/zkSignAny', () => ({
  zkSignAny: vi.fn(),
}))

// Enforcement is exercised in aliasEnforcement.test.ts; keep it a no-op here
// so these tests stay focused on routing/delegation.
vi.mock('#/wallet/aliasEnforcement', () => ({
  assertAliasEnforced: vi.fn().mockResolvedValue(undefined),
}))

// Detection is unit-tested in aliasCall.test.ts; stub it so we can drive the
// backstop's routing (blocked vs allowed) directly.
vi.mock('#/wallet/aliasCall', () => ({
  ADDRESS_ALIAS_SIGNING_BLOCKED: 'BLOCKED_ALIAS',
  transactionContainsAddressAliasCall: vi.fn(),
}))

import { SUI_LOCALNET_CHAIN, SUI_TESTNET_CHAIN } from '@mysten/wallet-standard'
import { DappErrorCode } from '#/types'
import { transactionContainsAddressAliasCall } from '#/wallet/aliasCall'
import { signForChain } from '#/wallet/signForChain'
import { zkSignAny } from '#/wallet/zkSignAny'

type BrowserStub = { runtime?: { sendMessage?: unknown } }

const MSG = new Uint8Array([1, 2, 3])
const LOCALNET = SUI_LOCALNET_CHAIN
const TESTNET = SUI_TESTNET_CHAIN
const LOCAL_ADDR = '0xlocal'

const minimalUser = {
  profile: { sui_address: '0x1', salt: '1', sub: 'sub', aud: 'aud' },
} as unknown as User

function setBrowser(sendMessage: unknown) {
  ;(globalThis as unknown as { browser: BrowserStub }).browser = {
    runtime: { sendMessage },
  }
}

function clearBrowser() {
  delete (globalThis as unknown as { browser?: BrowserStub }).browser
}

describe('signForChain — localnet path', () => {
  afterEach(() => {
    clearBrowser()
    vi.clearAllMocks()
  })

  it('throws when localnetAddress is missing', async () => {
    await expect(
      signForChain('PersonalMessage', MSG, {
        chain: LOCALNET,
        user: null,
        getZkProof: null,
        localnetAddress: null,
      }),
    ).rejects.toThrow('[signForChain] No localnet address')
  })

  it('throws when browser.runtime returns no response', async () => {
    setBrowser(vi.fn().mockResolvedValue(undefined))

    await expect(
      signForChain('PersonalMessage', MSG, {
        chain: LOCALNET,
        user: null,
        getZkProof: null,
        localnetAddress: LOCAL_ADDR,
      }),
    ).rejects.toThrow('No response from background script')
  })

  it('throws with response.error when ok is false', async () => {
    setBrowser(vi.fn().mockResolvedValue({ ok: false, error: 'keeper locked' }))

    await expect(
      signForChain('PersonalMessage', MSG, {
        chain: LOCALNET,
        user: null,
        getZkProof: null,
        localnetAddress: LOCAL_ADDR,
      }),
    ).rejects.toThrow('keeper locked')
  })

  it('unwraps structured response errors instead of stringifying objects', async () => {
    setBrowser(
      vi.fn().mockResolvedValue({
        ok: false,
        error: { message: 'keeper object failure' },
      }),
    )

    await expect(
      signForChain('PersonalMessage', MSG, {
        chain: LOCALNET,
        user: null,
        getZkProof: null,
        localnetAddress: LOCAL_ADDR,
      }),
    ).rejects.toThrow('keeper object failure')
  })

  it("throws 'Failed to sign bytes' when ok is false and no error field", async () => {
    setBrowser(vi.fn().mockResolvedValue({ ok: false }))

    await expect(
      signForChain('PersonalMessage', MSG, {
        chain: LOCALNET,
        user: null,
        getZkProof: null,
        localnetAddress: LOCAL_ADDR,
      }),
    ).rejects.toThrow('Failed to sign bytes')
  })

  it('returns { bytes, signature } on success', async () => {
    setBrowser(
      vi.fn().mockResolvedValue({
        ok: true,
        bytes: 'b64bytes',
        signature: 'b64sig',
      }),
    )

    const result = await signForChain('TransactionData', MSG, {
      chain: LOCALNET,
      user: null,
      getZkProof: null,
      localnetAddress: LOCAL_ADDR,
    })

    expect(result).toEqual({ bytes: 'b64bytes', signature: 'b64sig' })
  })

  it('serialises msgBytes as a plain array in the message', async () => {
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      bytes: 'b',
      signature: 's',
    })
    setBrowser(sendMessage)

    await signForChain('PersonalMessage', MSG, {
      chain: LOCALNET,
      user: null,
      getZkProof: null,
      localnetAddress: LOCAL_ADDR,
    })

    const sentPayload = sendMessage.mock.calls[0][0]
    expect(Array.isArray(sentPayload.msgBytes)).toBe(true)
    expect(sentPayload.scope).toBe('PersonalMessage')
  })
})

describe('signForChain — zkLogin path', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('throws when user is null', async () => {
    await expect(
      signForChain('PersonalMessage', MSG, {
        chain: TESTNET,
        user: null,
        getZkProof: null,
        localnetAddress: null,
      }),
    ).rejects.toThrow('User not found')
  })

  it('throws when getZkProof is null', async () => {
    await expect(
      signForChain('PersonalMessage', MSG, {
        chain: TESTNET,
        user: minimalUser,
        getZkProof: null,
        localnetAddress: null,
      }),
    ).rejects.toThrow('getZkProof is required')
  })

  it('delegates to zkSignAny and remaps the signature field', async () => {
    vi.mocked(zkSignAny).mockResolvedValue({
      bytes: 'zk_bytes',
      zkSignature: 'zk_sig',
    })

    const result = await signForChain('PersonalMessage', MSG, {
      chain: TESTNET,
      user: minimalUser,
      getZkProof: vi.fn(),
      localnetAddress: null,
    })

    expect(zkSignAny).toHaveBeenCalled()
    expect(result).toEqual({ bytes: 'zk_bytes', signature: 'zk_sig' })
  })
})

describe('signForChain — address-alias backstop', () => {
  afterEach(() => {
    clearBrowser()
    vi.clearAllMocks()
  })

  it('refuses a TransactionData carrying an alias call as an invalid request and never signs', async () => {
    vi.mocked(transactionContainsAddressAliasCall).mockReturnValue(true)

    await expect(
      signForChain('TransactionData', MSG, {
        chain: TESTNET,
        user: minimalUser,
        getZkProof: vi.fn(),
        localnetAddress: null,
      }),
    ).rejects.toMatchObject({
      code: DappErrorCode.INVALID_REQUEST,
      message: 'BLOCKED_ALIAS',
    })
    expect(zkSignAny).not.toHaveBeenCalled()
  })

  it('detects with failClosed:false so a parse hiccup never blocks all signing', async () => {
    vi.mocked(transactionContainsAddressAliasCall).mockReturnValue(false)

    await signForChain('TransactionData', MSG, {
      chain: TESTNET,
      user: minimalUser,
      getZkProof: vi.fn(),
      localnetAddress: null,
    })

    expect(transactionContainsAddressAliasCall).toHaveBeenCalledWith(MSG, {
      failClosed: false,
    })
  })

  it('allows an alias call when the caller opts in (Eve Vault alias setup)', async () => {
    vi.mocked(transactionContainsAddressAliasCall).mockReturnValue(true)
    vi.mocked(zkSignAny).mockResolvedValue({
      bytes: 'zk_bytes',
      zkSignature: 'zk_sig',
    })

    const result = await signForChain('TransactionData', MSG, {
      chain: TESTNET,
      user: minimalUser,
      getZkProof: vi.fn(),
      localnetAddress: null,
      allowAddressAliasCalls: true,
    })

    expect(result).toEqual({ bytes: 'zk_bytes', signature: 'zk_sig' })
  })

  it('does not gate non-transaction scopes (personal messages)', async () => {
    vi.mocked(transactionContainsAddressAliasCall).mockReturnValue(true)
    vi.mocked(zkSignAny).mockResolvedValue({
      bytes: 'zk_bytes',
      zkSignature: 'zk_sig',
    })

    await signForChain('PersonalMessage', MSG, {
      chain: TESTNET,
      user: minimalUser,
      getZkProof: vi.fn(),
      localnetAddress: null,
    })

    expect(transactionContainsAddressAliasCall).not.toHaveBeenCalled()
    expect(zkSignAny).toHaveBeenCalled()
  })

  it('blocks before the localnet branch, so localnet is covered too', async () => {
    vi.mocked(transactionContainsAddressAliasCall).mockReturnValue(true)
    const sendMessage = vi.fn()
    setBrowser(sendMessage)

    await expect(
      signForChain('TransactionData', MSG, {
        chain: LOCALNET,
        user: null,
        getZkProof: null,
        localnetAddress: LOCAL_ADDR,
      }),
    ).rejects.toThrow('BLOCKED_ALIAS')
    expect(sendMessage).not.toHaveBeenCalled()
  })
})
