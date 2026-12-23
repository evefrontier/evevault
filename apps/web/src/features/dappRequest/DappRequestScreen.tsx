import { LockScreen, switchTenantAndReload } from '@evevault/shared'
import { useAuth } from '@evevault/shared/auth'
import {
  Button,
  Heading,
  TenantSelector,
  Text,
} from '@evevault/shared/components'
import { useContext, useDevice } from '@evevault/shared/hooks'
import {
  ConnectApproval,
  type ConnectApprovalResult,
  ExecuteTransactionApproval,
  PersonalMessageApproval,
  type PersonalMessageApprovalResult,
  type ReportResult,
  TransactionApproval,
  type TransactionApprovalResult,
} from '@evevault/shared/screens'
import {
  getAvailableTenantIds,
  getCurrentTenantId,
} from '@evevault/shared/stores'
import { DappErrorCode, type DappRequestContext } from '@evevault/shared/types'
import {
  nonEmptyString,
  type ParseTransactionBytesResult,
  parseTransactionBytes,
  SESSION_STORAGE_REDIRECT_KEY,
  WEB_ROUTES,
} from '@evevault/shared/utils'
import { normalizeSuiAddress } from '@mysten/sui/utils'
import type { SuiChain } from '@mysten/wallet-standard'
import type { WalletPostMessageChannel } from '@mysten/window-wallet-core'
import { useEffect, useState } from 'react'
import { confirmOpener } from './handshake'
import { checkWebDappPermission, grantWebDappPermission } from './permissions'
import {
  type DappRequestPlan,
  loadDappRequest,
  rejectRequest,
  replyAndClose,
} from './request'
import { createSessionToken } from './sessionToken'

type Refusal = { code: DappErrorCode; message: string }

// Nothing to do on close: replying closes the popup.
const noop = () => {}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-6 h-full text-center">
      <img src="/images/logo.png" alt="EVE Vault" className="h-20" />
      <Heading level={2}>{title}</Heading>
      <Text variant="light">{text}</Text>
    </div>
  )
}

function ConnectRequest({
  channel,
  dapp,
}: {
  channel: WalletPostMessageChannel
  dapp: DappRequestContext
}) {
  const { user } = useAuth()
  const { chain } = useContext()

  const onResult: ReportResult<ConnectApprovalResult> = async (result) => {
    if (result.status === 'rejected') {
      rejectRequest(channel, DappErrorCode.USER_REJECTED, result.error)
      return true
    }

    const address = nonEmptyString(user?.profile?.sui_address)
    const publicKey = nonEmptyString(user?.profile?.sui_public_key)
    if (!address || !publicKey) {
      throw new Error('Log out and log in again to connect this site.')
    }

    const session = await createSessionToken({
      address,
      publicKey,
      chain,
      audience: dapp.origin,
    })
    await grantWebDappPermission(address, dapp, chain)
    replyAndClose(channel, {
      type: 'resolve',
      data: { type: 'connect', session },
    })
    return true
  }

  return (
    <ConnectApproval
      request={{ chain, dapp }}
      onResult={onResult}
      onClose={noop}
    />
  )
}

type SigningRequest = {
  channel: WalletPostMessageChannel
  dapp: DappRequestContext
  chain: SuiChain
  address: string
}

/**
 * Why a signing request is refused, checked once the account is known:
 * another network, another account, or a site that isn't connected. Refuses
 * the request with its code, and gives the site as it was connected.
 */
function useSigningRefusal({
  channel,
  dapp: requestDapp,
  chain: requestChain,
  address: requestAddress,
}: SigningRequest) {
  const { user } = useAuth()
  const { chain } = useContext()
  const address = nonEmptyString(user?.profile?.sui_address)
  let dapp = requestDapp

  let refusal: Refusal | null = null
  if (chain !== requestChain) {
    refusal = {
      code: DappErrorCode.WRONG_NETWORK,
      message: 'EVE Vault is on a different network from this request.',
    }
  } else if (user && !address) {
    // Without a user the approval screen asks for a login, so a user without
    // an address can't be checked against the request.
    refusal = {
      code: DappErrorCode.NOT_LOGGED_IN,
      message: 'Log out and log in again to sign for this site.',
    }
  } else if (
    address &&
    normalizeSuiAddress(address) !== normalizeSuiAddress(requestAddress)
  ) {
    refusal = {
      code: DappErrorCode.INVALID_REQUEST,
      message: 'The requested account is not the one logged in to EVE Vault.',
    }
  } else if (address) {
    const permission = checkWebDappPermission(address, dapp, requestChain)
    if (permission.allowed) {
      dapp = permission.context
    } else {
      refusal = { code: permission.code, message: permission.error }
    }
  }

  const refusalCode = refusal?.code
  const refusalMessage = refusal?.message
  useEffect(() => {
    if (refusalCode && refusalMessage) {
      rejectRequest(channel, refusalCode, refusalMessage)
    }
  }, [channel, refusalCode, refusalMessage])

  return { refusal, dapp }
}

function SignMessageRequest({
  message,
  ...signing
}: SigningRequest & { message: Uint8Array }) {
  const { channel } = signing
  const { refusal, dapp } = useSigningRefusal(signing)

  if (refusal) return <Message title="Request refused" text={refusal.message} />

  const onResult: ReportResult<PersonalMessageApprovalResult> = async (
    result,
  ) => {
    if (result.status === 'signed') {
      replyAndClose(channel, {
        type: 'resolve',
        data: {
          type: 'sign-personal-message',
          bytes: result.bytes,
          signature: result.signature,
        },
      })
    } else {
      rejectRequest(
        channel,
        result.status === 'rejected'
          ? DappErrorCode.USER_REJECTED
          : result.code,
        result.error,
      )
    }
    return true
  }

  return (
    <PersonalMessageApproval
      request={{ message, dapp }}
      onResult={onResult}
      onClose={noop}
    />
  )
}

function TransactionRequest({
  kind,
  transaction,
  ...signing
}: SigningRequest & {
  kind: 'sign-transaction' | 'sign-and-execute-transaction'
  transaction: string
}) {
  const { channel, chain, address } = signing
  const { refusal, dapp } = useSigningRefusal(signing)
  const [parsed, setParsed] = useState<ParseTransactionBytesResult | null>(null)

  useEffect(() => {
    let active = true
    parseTransactionBytes(transaction)
      .then((result) => {
        if (active) setParsed(result)
      })
      .catch(() => {
        rejectRequest(
          channel,
          DappErrorCode.INVALID_REQUEST,
          'This transaction could not be read.',
        )
      })
    return () => {
      active = false
    }
  }, [channel, transaction])

  if (refusal) return <Message title="Request refused" text={refusal.message} />

  // Signs only what was reviewed: never falls back to the site's raw value.
  const request = parsed && {
    transaction: parsed.transactionForSigning ?? null,
    displayValue: parsed.displayValue,
    reviewValue: parsed.reviewValue,
    chain,
    account: { address },
    dapp,
  }

  const onResult: ReportResult<TransactionApprovalResult> = async (result) => {
    switch (result.status) {
      case 'submitting':
        // The site learns the outcome once it is known.
        break
      case 'signed':
        replyAndClose(channel, {
          type: 'resolve',
          data: {
            type: 'sign-transaction',
            bytes: result.bytes,
            signature: result.signature,
          },
        })
        break
      case 'signed_and_executed':
        replyAndClose(channel, {
          type: 'resolve',
          data: {
            type: 'sign-and-execute-transaction',
            bytes: result.bytes,
            signature: result.signature,
            digest: result.digest,
            effects: result.effects,
          },
        })
        break
      case 'rejected':
        rejectRequest(channel, DappErrorCode.USER_REJECTED, result.error)
        break
      case 'error':
        rejectRequest(channel, result.code, result.error)
        break
    }
    return true
  }

  const Approval =
    kind === 'sign-transaction'
      ? TransactionApproval
      : ExecuteTransactionApproval
  return <Approval request={request} onResult={onResult} onClose={noop} />
}

function PlannedRequest({
  channel,
  plan,
}: {
  channel: WalletPostMessageChannel
  plan: Exclude<DappRequestPlan, { kind: 'reject' }>
}) {
  const { isLocked, isPinSet, unlock } = useDevice()
  const { user } = useAuth()
  const { devMode } = useContext()

  // A login from this page comes back here to finish the request.
  useEffect(() => {
    sessionStorage.setItem(
      SESSION_STORAGE_REDIRECT_KEY,
      WEB_ROUTES.DAPP_REQUEST,
    )
  }, [])

  if (isLocked) {
    return (
      <div className="flex flex-col items-center gap-4 h-full">
        <LockScreen
          isPinSet={isPinSet}
          unlock={unlock}
          // A reset forgets every connected site and the login redirect, so
          // the site has to ask again.
          onResetComplete={() =>
            rejectRequest(
              channel,
              DappErrorCode.VAULT_LOCKED,
              'EVE Vault was reset on this device.',
            )
          }
        />
        <Button
          variant="secondary"
          onClick={() =>
            rejectRequest(
              channel,
              DappErrorCode.VAULT_LOCKED,
              'EVE Vault is locked.',
            )
          }
        >
          Cancel
        </Button>
      </div>
    )
  }

  const request =
    plan.kind === 'connect' ? (
      <ConnectRequest channel={channel} dapp={plan.dapp} />
    ) : plan.kind === 'sign-personal-message' ? (
      <SignMessageRequest channel={channel} {...plan} />
    ) : (
      <TransactionRequest channel={channel} {...plan} />
    )
  if (user) return request

  // Logged out, the approval screen asks for a login: pick its server here.
  // Switching reloads the page, which reads the request back from the session.
  return (
    <div className="flex flex-col items-center gap-4 h-full">
      <div className="flex-1 w-full">{request}</div>
      <TenantSelector
        currentTenantId={getCurrentTenantId()}
        availableTenantIds={getAvailableTenantIds(devMode)}
        onServerChange={switchTenantAndReload}
      />
    </div>
  )
}

/** The popup a site opens to connect to EVE Vault or ask for a signature. */
export function DappRequestScreen() {
  const [loaded] = useState(loadDappRequest)
  // Whether the window that opened this popup is on the site the request names.
  const [confirmed, setConfirmed] = useState<boolean | null>(null)

  useEffect(() => {
    if (!loaded.ok) return
    let active = true
    confirmOpener(loaded.channel.getRequestData()).then((ok) => {
      if (!active) return
      setConfirmed(ok)
      if (!ok) {
        rejectRequest(
          loaded.channel,
          DappErrorCode.INVALID_REQUEST,
          'The site did not confirm it sent this request.',
        )
      } else if (loaded.plan.kind === 'reject') {
        rejectRequest(loaded.channel, loaded.plan.code, loaded.plan.message)
      }
    })
    return () => {
      active = false
    }
  }, [loaded])

  if (!loaded.ok)
    return <Message title="Request not available" text={loaded.error} />
  if (confirmed === null) {
    return (
      <Message
        title="Checking the site"
        text="Making sure this request came from the site it names."
      />
    )
  }
  if (!confirmed) {
    return (
      <Message
        title="Request refused"
        text="The site did not confirm it sent this request."
      />
    )
  }
  if (loaded.plan.kind === 'reject') {
    return <Message title="Request refused" text={loaded.plan.message} />
  }
  return <PlannedRequest channel={loaded.channel} plan={loaded.plan} />
}
