import {
  PREDICTED_FAILURE_ACKNOWLEDGEMENT,
  requiresAcknowledgement,
  reviewTransaction,
} from '@evefrontier/wallet-core/transaction'
import Json from '#/components/Json'
import { useRequireAlias } from '#/screens/AliasRecoverySetupScreen/useRequireAlias'
import { useWalletSigningContext } from '#/wallet'
import {
  ADDRESS_ALIAS_SIGNING_BLOCKED,
  transactionContainsAddressAliasCall,
} from '#/wallet/aliasCall'
import { highGasBudgetSui } from '#/wallet/gasBudgetGuard'
import {
  SIMULATION_UNAVAILABLE_ACKNOWLEDGEMENT,
  simulationApproval,
  useTransactionSimulation,
} from '#/wallet/hooks/useTransactionSimulation'
import { type ApprovalTab, ApprovalTabs } from './ApprovalTabs'
import { SignRequestView } from './SignRequestView'
import { TransactionRiskPanel } from './TransactionRiskPanel'
import { TransactionSimulationPanel } from './TransactionSimulationPanel'
import type { ReportResult } from './useApprovalState'
import {
  type SignResult,
  type TransactionApprovalProps,
  type TransactionApprovalResult,
  useTransactionApproval,
} from './useTransactionApproval'

/** Shown in the approval popup when the transaction can't be restored for signing. */
export const UNREADABLE_TRANSACTION_BLOCKED =
  'Unable to complete signing: Eve Vault could not read this transaction.'

type TransactionApprovalFlowProps = TransactionApprovalProps & {
  title: string
  onSign: (
    result: SignResult,
    storeResult: ReportResult<TransactionApprovalResult>,
  ) => Promise<void>
}

export function TransactionApprovalFlow({
  title,
  onSign,
  ...approval
}: TransactionApprovalFlowProps) {
  const { suiClient, chain, getSenderAddress, senderAddress } =
    useWalletSigningContext()
  const {
    pendingTransaction,
    loading,
    error,
    auth,
    handleReject,
    withSigning,
    storeResult,
  } = useTransactionApproval(approval)

  const simulation = useTransactionSimulation({
    payload: pendingTransaction?.transaction ?? null,
    mode: 'build',
    suiClient,
    chain,
    getSenderAddress,
    fallbackSender: pendingTransaction?.account?.address,
  })

  const { ensureAlias, aliasSetupModal } = useRequireAlias()

  // Block Approve (with a warning) when the transaction can't be restored for
  // signing or carries an alias call.
  const transaction = pendingTransaction?.transaction
  const approveBlockedReason =
    transaction === null
      ? UNREADABLE_TRANSACTION_BLOCKED
      : typeof transaction === 'string' &&
          transactionContainsAddressAliasCall(transaction)
        ? ADDRESS_ALIAS_SIGNING_BLOCKED
        : null

  const handleApprove = async () => {
    // Never sign an unreadable transaction or an alias call.
    if (approveBlockedReason) return
    if (!(await ensureAlias())) return
    await withSigning((result) => onSign(result, storeResult))
  }

  const riskFindings = pendingTransaction
    ? reviewTransaction(pendingTransaction.reviewValue)
    : []

  // Approve waits for the simulation. A predicted on-chain failure, or a
  // simulation that could not run, needs the acknowledgement even when the
  // static review is clean.
  const {
    pending: simulationPending,
    predictedFailure,
    unavailable: simulationUnavailable,
  } = simulationApproval(
    typeof transaction === 'string' ? transaction : null,
    simulation,
  )
  const needsRiskAck = requiresAcknowledgement(riskFindings)
  // A gas budget far above a normal fee, set by the dApp.
  const highGasBudget =
    typeof transaction === 'string' ? highGasBudgetSui(transaction) : null

  const tabs: ApprovalTab[] = pendingTransaction
    ? [
        {
          id: 'outcome',
          label: 'Outcome',
          content: (
            <TransactionSimulationPanel
              state={simulation}
              senderAddress={
                senderAddress ?? pendingTransaction.account?.address
              }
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
        {
          id: 'payload',
          label: 'Payload',
          content: (
            <Json
              value={pendingTransaction.displayValue}
              className="max-h-52 text-xs"
            />
          ),
        },
      ]
    : []

  return (
    <>
      <SignRequestView
        auth={auth}
        title={title}
        hasPending={!!pendingTransaction}
        loading={loading}
        error={error}
        approveBlockedReason={approveBlockedReason}
        loadingMessage="Loading transaction..."
        chain={pendingTransaction?.chain}
        dapp={pendingTransaction?.dapp}
        accountAddress={senderAddress ?? pendingTransaction?.account?.address}
        requestKind={title}
        requireAcknowledgement={
          needsRiskAck ||
          predictedFailure ||
          simulationUnavailable ||
          highGasBudget !== null
        }
        acknowledgementLabel={
          needsRiskAck
            ? undefined
            : predictedFailure
              ? PREDICTED_FAILURE_ACKNOWLEDGEMENT
              : simulationUnavailable
                ? SIMULATION_UNAVAILABLE_ACKNOWLEDGEMENT
                : highGasBudget !== null
                  ? `This transaction can spend up to ${highGasBudget} SUI on gas. I want to approve it anyway.`
                  : undefined
        }
        approvePending={simulationPending}
        onApprove={handleApprove}
        onReject={handleReject}
      >
        {pendingTransaction && (
          <div className="flex w-full flex-col items-center gap-2">
            {highGasBudget !== null && (
              <div
                className="w-[320px] max-w-[88vw] rounded border border-critical bg-critical/50 p-2 text-xs"
                role="alert"
                data-testid="high-gas-budget"
              >
                This site set a gas budget of {highGasBudget} SUI, far above a
                normal fee.
              </div>
            )}
            <ApprovalTabs
              tabs={tabs}
              initialId={
                approveBlockedReason && riskFindings.length > 0
                  ? 'warnings'
                  : undefined
              }
            />
          </div>
        )}
      </SignRequestView>
      {aliasSetupModal}
    </>
  )
}
