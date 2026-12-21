import { formatMistToSui } from '@evefrontier/wallet-core/utils'
import type { SuiGrpcClient } from '@mysten/sui/grpc'
import { useEffect, useRef, useState } from 'react'
import { createLogger, toSmallestUnit } from '#/utils'
import { buildTransferTransactionBytes } from './useSendToken.transaction'

type GasEstimateParams = {
  formValidForEstimate: boolean
  suiClient: SuiGrpcClient
  getSenderAddress: () => Promise<string | null>
  senderAddress: string | null | undefined
  chain: string | null | undefined
  amount: string
  decimals: number
  recipientAddress: string
  coinType: string
}

type GasUsedShape = {
  computationCost?: string
  storageCost?: string
  storageRebate?: string
  nonRefundableStorageFee?: string
}

type EstimateGasMistParams = Omit<
  GasEstimateParams,
  'formValidForEstimate' | 'senderAddress' | 'chain'
>

type SimulateResult =
  | {
      $kind: 'Transaction'
      Transaction: { effects?: { gasUsed?: GasUsedShape } }
    }
  | {
      $kind: 'FailedTransaction'
      FailedTransaction: { effects?: { gasUsed?: GasUsedShape } }
    }

type EstimateGasFeeTaskParams = EstimateGasMistParams & {
  runId: number
  estimateRunIdRef: { current: number }
  setEstimatedGasFee: (value: string | null) => void
  inputs: string
  setGasReserve: (value: GasReserve | null) => void
  setEstimateFailed: (value: boolean) => void
  setEstimatedGasFeeLoading: (value: boolean) => void
}

// A reserve and the form inputs it was simulated for.
type GasReserve = { mist: string; inputs: string }

const log = createLogger()
const ESTIMATE_DEBOUNCE_MS = 600

/** Debounces estimation to avoid firing a simulation on every keystroke; uses a runId to discard stale results from overlapping requests. */
export const useEstimatedGasFee = ({
  formValidForEstimate,
  suiClient,
  getSenderAddress,
  senderAddress,
  chain,
  amount,
  decimals,
  recipientAddress,
  coinType,
}: GasEstimateParams) => {
  const [estimatedGasFee, setEstimatedGasFee] = useState<string | null>(null)
  const [gasReserve, setGasReserve] = useState<GasReserve | null>(null)
  const inputs = [
    senderAddress,
    chain,
    amount,
    decimals,
    recipientAddress,
    coinType,
  ].join('|')
  const [estimateFailed, setEstimateFailed] = useState(false)
  const [estimatedGasFeeLoading, setEstimatedGasFeeLoading] = useState(false)
  const estimateRunIdRef = useRef(0)

  useEffect(() => {
    if (!formValidForEstimate || !suiClient) {
      setEstimatedGasFee(null)
      setGasReserve(null)
      setEstimateFailed(false)
      setEstimatedGasFeeLoading(false)
      return
    }

    const runId = ++estimateRunIdRef.current
    const timer = setTimeout(() => {
      void estimateGasFee({
        runId,
        estimateRunIdRef,
        setEstimatedGasFee,
        inputs,
        setGasReserve,
        setEstimateFailed,
        setEstimatedGasFeeLoading,
        getSenderAddress,
        amount,
        decimals,
        recipientAddress,
        coinType,
        suiClient,
      })
    }, ESTIMATE_DEBOUNCE_MS)

    return () => clearTimeout(timer)
  }, [
    formValidForEstimate,
    suiClient,
    getSenderAddress,
    amount,
    decimals,
    recipientAddress,
    coinType,
    inputs,
  ])

  return {
    estimatedGasFee,
    estimatedGasFeeLoading,
    // Null until the estimate for the current inputs is back.
    gasReserveMist: gasReserve?.inputs === inputs ? gasReserve.mist : null,
    estimateFailed,
  }
}

/**
 * Computation plus storage cost in MIST, without the rebate: what the gas coin
 * has to cover before the rebate is paid back.
 */
export function parseGasReserveFromSimulation(result: unknown): string | null {
  try {
    const gasUsed = getSimulationGasUsed(result)
    if (!gasUsed) return null
    const reserve =
      BigInt(gasUsed.computationCost ?? '0') +
      BigInt(gasUsed.storageCost ?? '0')
    return reserve > 0n ? reserve.toString() : null
  } catch {
    return null
  }
}

/** Works on both `Transaction` and `FailedTransaction` response shapes since a failed simulation still reports gas consumed. */
export function parseGasUsedFromSimulation(result: unknown): string | null {
  try {
    const gasUsed = getSimulationGasUsed(result)
    const total = gasUsed ? calculateTotalGas(gasUsed) : 0n
    return total > 0n ? total.toString() : null
  } catch {
    return null
  }
}

const estimateGasFee = async ({
  runId,
  estimateRunIdRef,
  setEstimatedGasFee,
  inputs,
  setGasReserve,
  setEstimateFailed,
  setEstimatedGasFeeLoading,
  getSenderAddress,
  amount,
  decimals,
  recipientAddress,
  coinType,
  suiClient,
}: EstimateGasFeeTaskParams) => {
  setEstimatedGasFeeLoading(true)
  setEstimatedGasFee(null)
  setGasReserve(null)
  setEstimateFailed(false)
  const isCurrent = () => runId === estimateRunIdRef.current

  try {
    const estimate = await estimateGasMist({
      suiClient,
      getSenderAddress,
      amount,
      decimals,
      recipientAddress,
      coinType,
    })
    updateEstimateState(
      runId,
      estimateRunIdRef,
      setEstimatedGasFee,
      estimate?.fee ?? null,
    )
    if (isCurrent()) {
      setGasReserve(
        estimate?.reserve ? { mist: estimate.reserve, inputs } : null,
      )
      setEstimateFailed(!estimate?.reserve)
    }
  } catch (err) {
    log.warn('Gas estimation failed', { err })
    updateEstimateState(runId, estimateRunIdRef, setEstimatedGasFee, null)
    if (isCurrent()) setEstimateFailed(true)
  } finally {
    if (runId === estimateRunIdRef.current) {
      setEstimatedGasFeeLoading(false)
    }
  }
}

const estimateGasMist = async ({
  suiClient,
  getSenderAddress,
  amount,
  decimals,
  recipientAddress,
  coinType,
}: EstimateGasMistParams): Promise<{
  fee: string | null
  reserve: string | null
} | null> => {
  const senderAddress = await getSenderAddress()
  if (!senderAddress) {
    return null
  }

  const txBytes = await buildTransferTransactionBytes(
    senderAddress,
    recipientAddress,
    toSmallestUnit(amount, decimals),
    coinType,
    suiClient,
  )
  const sim = await suiClient.simulateTransaction({
    transaction: txBytes,
    include: { effects: true },
  })
  return {
    fee: parseGasUsedFromSimulation(sim),
    reserve: parseGasReserveFromSimulation(sim),
  }
}

/** Guards against out-of-order async responses — only the most recent estimate updates the displayed fee. */
const updateEstimateState = (
  runId: number,
  estimateRunIdRef: { current: number },
  setEstimatedGasFee: (value: string | null) => void,
  mist: string | null,
) => {
  if (runId === estimateRunIdRef.current) {
    setEstimatedGasFee(mist ? formatMistToSui(mist) : null)
  }
}

const getSimulationGasUsed = (result: unknown): GasUsedShape | undefined => {
  const r = result as SimulateResult
  return r?.$kind === 'Transaction'
    ? r.Transaction?.effects?.gasUsed
    : r?.$kind === 'FailedTransaction'
      ? r.FailedTransaction?.effects?.gasUsed
      : undefined
}

const calculateTotalGas = (gasUsed: GasUsedShape): bigint => {
  // Net gas = computation + storage − rebate.
  return (
    BigInt(gasUsed.computationCost ?? '0') +
    BigInt(gasUsed.storageCost ?? '0') -
    BigInt(gasUsed.storageRebate ?? '0')
  )
}
