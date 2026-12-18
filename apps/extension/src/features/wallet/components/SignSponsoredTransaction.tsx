import {
  PREDICTED_FAILURE_ACKNOWLEDGEMENT,
  requiresAcknowledgement,
  reviewTransaction,
} from '@evefrontier/wallet-core/transaction'
import { useRequireAlias } from '@evevault/shared'
import { Text } from '@evevault/shared/components'
import Json from '@evevault/shared/components/Json'
import { SignRequestView } from '@evevault/shared/screens'
import { isAvailableTenantId } from '@evevault/shared/stores'
import type { PendingSponsoredTransaction } from '@evevault/shared/types'
import {
  b64ToBytesOrNull,
  createLogger,
  parseTransactionBytes,
} from '@evevault/shared/utils'
import { useWalletSigningContext } from '@evevault/shared/wallet'
import {
  SIMULATION_UNAVAILABLE_ACKNOWLEDGEMENT,
  signingErrorCode,
  simulationApproval,
  UNREADABLE_TRANSACTION_BLOCKED,
  usePendingSignAction,
  useTransactionSimulation,
} from '@/features/wallet/hooks'
import {
  ADDRESS_ALIAS_SIGNING_BLOCKED,
  transactionContainsAddressAliasCall,
} from '../aliasCallGuard'
import { type ApprovalTab, ApprovalTabs } from './ApprovalTabs'
import { TransactionRiskPanel } from './TransactionRiskPanel'
import { TransactionSimulationPanel } from './TransactionSimulationPanel'

const log = createLogger()

/**
 * Sponsored transaction with the backend-returned BCS bytes decoded for review.
 * The bytes shown here are the bytes signed (both derive from sponsoredTxB64),
 * so the user is no longer blind-signing the backend payload.
 */
type ParsedSponsoredTransaction = PendingSponsoredTransaction & {
  displayValue?: string
  reviewValue?: unknown
  /** False when the bytes can't be decoded into a transaction. */
  readable: boolean
}

export async function parsePendingSponsoredAction(
  pendingAction: unknown,
): Promise<ParsedSponsoredTransaction> {
  const action = pendingAction as Partial<PendingSponsoredTransaction>
  if (action.sponsoredTxB64 == null || action.preparationId == null) {
    throw new Error('No pending sponsored transaction found')
  }

  const parsed = await parseTransactionBytes(action.sponsoredTxB64)
  return {
    ...(pendingAction as PendingSponsoredTransaction),
    readable: parsed.transactionForSigning !== undefined,
    displayValue: parsed.displayValue,
    ...(parsed.reviewValue !== undefined && {
      reviewValue: parsed.reviewValue,
    }),
  }
}

export function getSponsoredApproveError(
  isLocalnet: boolean,
  auth: { user: unknown; ephemeralPublicKey: unknown; maxEpoch: unknown },
): string | null {
  if (isLocalnet) return 'Sponsored transactions are not available on localnet.'
  if (!auth.user) return 'Sign in and try again.'
  if (!auth.ephemeralPublicKey)
    return 'Device key not found. Unlock the wallet and try again.'
  if (!auth.maxEpoch) return 'Max epoch not set. Re-authenticate and try again.'
  return null
}

// Decodes the backend payload once. `null` bytes means undecodable base64.
// Approve is blocked (with a warning) when the payload can't be decoded or
// carries an alias call.
function decodeSponsoredPayload(pending: ParsedSponsoredTransaction | null): {
  bytes: Uint8Array | null
  blockReason: string | null
} {
  if (typeof pending?.sponsoredTxB64 !== 'string') {
    return { bytes: null, blockReason: null }
  }
  const bytes = b64ToBytesOrNull(pending.sponsoredTxB64)
  if (bytes === null || !pending.readable) {
    return { bytes, blockReason: UNREADABLE_TRANSACTION_BLOCKED }
  }
  return {
    bytes,
    blockReason: transactionContainsAddressAliasCall(bytes)
      ? ADDRESS_ALIAS_SIGNING_BLOCKED
      : null,
  }
}

// Shown for an empty metadata field.
const CLEARED_VALUE = '(cleared)'

function SponsoredDetail({
  label,
  value,
}: {
  label: string
  value: string | undefined
}) {
  if (!value) return null

  return (
    <div className="grid grid-cols-[82px_minmax(0,1fr)] gap-2 text-left">
      <span className="text-[10px] uppercase text-(--grey-neutral)">
        {label}
      </span>
      <span className="truncate text-xs text-(--neutral)" title={value}>
        {value}
      </span>
    </div>
  )
}

function SponsoredRequestDetails({
  pending,
}: {
  pending: ParsedSponsoredTransaction | null
}) {
  return (
    <div className="w-[320px] max-w-[88vw] border border-(--matter-05) p-3">
      <Text size="small" color="grey-neutral">
        Sponsored request
      </Text>
      <div className="mt-2 flex flex-col gap-2">
        <SponsoredDetail label="Action" value={pending?.sponsoredAction} />
        <SponsoredDetail label="Entity" value={pending?.entityId} />
        <SponsoredDetail label="Manifest" value={pending?.manifestId} />
        <SponsoredDetail label="Name" value={pending?.name} />
        <SponsoredDetail
          label="Characters"
          value={pending?.characterIds?.join(', ')}
        />
        <SponsoredDetail
          label="Power"
          value={
            typeof pending?.on === 'boolean'
              ? pending.on
                ? 'On'
                : 'Off'
              : undefined
          }
        />
        {pending?.metadata && (
          <>
            <SponsoredDetail
              label="Name"
              value={pending.metadata.name || CLEARED_VALUE}
            />
            <SponsoredDetail
              label="Description"
              value={pending.metadata.description || CLEARED_VALUE}
            />
            <SponsoredDetail
              label="URL"
              value={pending.metadata.url || CLEARED_VALUE}
            />
          </>
        )}
      </div>
    </div>
  )
}

function buildSponsoredTabs({
  simulation,
  senderAddress,
  riskFindings,
  needsRiskAck,
  displayValue,
}: {
  simulation: ReturnType<typeof useTransactionSimulation>
  senderAddress: string | undefined
  riskFindings: ReturnType<typeof reviewTransaction>
  needsRiskAck: boolean
  displayValue: string | undefined
}): ApprovalTab[] {
  return [
    {
      id: 'outcome',
      label: 'Outcome',
      content: (
        <TransactionSimulationPanel
          state={simulation}
          senderAddress={senderAddress}
          gasPaidBySponsor
        />
      ),
    },
    ...(riskFindings.length > 0
      ? [
          {
            id: 'warnings',
            label: `Warnings (${riskFindings.length})`,
            tone: needsRiskAck ? ('danger' as const) : ('default' as const),
            content: <TransactionRiskPanel findings={riskFindings} />,
          },
        ]
      : []),
    ...(displayValue
      ? [
          {
            id: 'payload',
            label: 'Payload',
            content: <Json value={displayValue} className="max-h-52 text-xs" />,
          },
        ]
      : []),
  ]
}

function SignSponsoredTransaction() {
  const {
    isLocalnet,
    sign,
    suiClient,
    chain,
    getSenderAddress,
    senderAddress,
  } = useWalletSigningContext()
  const { ensureAlias, aliasSetupModal } = useRequireAlias()
  const {
    pending,
    loading,
    setLoading,
    error,
    setError,
    auth,
    handleReject,
    recoverIfLocked,
    storeResult,
    storeErrorResult,
  } = usePendingSignAction({
    parsePending: parsePendingSponsoredAction,
    missingError: 'No pending sponsored transaction found',
    rejectError: 'Transaction rejected by user',
    rejectFailureError: 'Failed to reject transaction',
    rejectLogMessage: 'Failed to reject transaction',
    getWindowId: (pending) => pending.windowId,
  })

  const { bytes: sponsoredBytes, blockReason: approveBlockedReason } =
    decodeSponsoredPayload(pending)

  const handleApprove = async () => {
    // Never sign unreadable bytes or an alias call, even if the disabled
    // button is bypassed. sponsoredBytes is only null when approveBlockedReason
    // is set.
    if (!pending || approveBlockedReason || !sponsoredBytes) return
    const validationError = getSponsoredApproveError(isLocalnet, auth)
    if (validationError) {
      setError(validationError)
      return
    }

    if (!(await ensureAlias())) return

    try {
      setLoading(true)
      setError(null)

      const { signature: zkSignature } = await sign(
        'TransactionData',
        sponsoredBytes,
      )

      const stored = await storeResult({
        status: 'signed',
        zkSignature,
        preparationId: pending.preparationId,
      })
      // A refused write (e.g. missing requestId) would strand the sponsored
      // request, so keep the popup open and surface the error instead of closing.
      if (stored) {
        window.close()
      } else {
        setError('Failed to record the signing result. Please try again.')
      }
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Unknown error occurred'
      if (!(await recoverIfLocked(errorMessage))) {
        log.error('Sponsored transaction signing failed', err)
        setError(errorMessage)
        await storeErrorResult(errorMessage, signingErrorCode(err))
      }
    } finally {
      setLoading(false)
    }
  }

  const riskFindings = pending ? reviewTransaction(pending.reviewValue) : []

  // The sponsored bytes are already fully built (sender + sponsor gas), so
  // simulate them as-is rather than rebuilding, which would drop the sponsor.
  const simulation = useTransactionSimulation({
    payload: pending?.sponsoredTxB64 ?? null,
    mode: 'bytes',
    suiClient,
    chain,
    getSenderAddress,
    fallbackSender: senderAddress ?? undefined,
    // An unknown JWT tenant falls back to the stored tenant.
    tenantId:
      pending?.tenant && isAvailableTenantId(pending.tenant, true)
        ? pending.tenant
        : undefined,
  })

  const {
    pending: simulationPending,
    predictedFailure,
    unavailable: simulationUnavailable,
  } = simulationApproval(pending?.sponsoredTxB64, simulation)
  const needsRiskAck = requiresAcknowledgement(riskFindings)

  const tabs = buildSponsoredTabs({
    simulation,
    senderAddress: senderAddress ?? undefined,
    riskFindings,
    needsRiskAck,
    displayValue: pending?.displayValue,
  })

  return (
    <>
      <SignRequestView
        auth={auth}
        title="Approve sponsored transaction"
        hasPending={!!pending}
        loading={loading}
        error={error}
        loadingMessage="Loading..."
        chain={pending?.chain}
        dapp={pending?.dapp}
        requestKind="Sponsored transaction"
        requireAcknowledgement={
          needsRiskAck || predictedFailure || simulationUnavailable
        }
        acknowledgementLabel={
          needsRiskAck
            ? undefined
            : predictedFailure
              ? PREDICTED_FAILURE_ACKNOWLEDGEMENT
              : simulationUnavailable
                ? SIMULATION_UNAVAILABLE_ACKNOWLEDGEMENT
                : undefined
        }
        approvePending={simulationPending}
        approveBlockedReason={approveBlockedReason}
        onApprove={handleApprove}
        onReject={handleReject}
      >
        <div className="flex w-full flex-col items-center gap-2">
          <SponsoredRequestDetails pending={pending} />

          {pending && (
            <ApprovalTabs
              tabs={tabs}
              initialId={
                approveBlockedReason && riskFindings.length > 0
                  ? 'warnings'
                  : undefined
              }
            />
          )}
        </div>
      </SignRequestView>
      {aliasSetupModal}
    </>
  )
}

export default SignSponsoredTransaction
