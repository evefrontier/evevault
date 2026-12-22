import { buildTransactionBytes } from '@evefrontier/wallet-core/crypto'
import type { TenantId } from '@evefrontier/wallet-core/tenant'
import {
  classifyBuildFailure,
  simulateTransactionOutcome,
  type TransactionSimulation,
} from '@evefrontier/wallet-core/transaction'
import type { SuiGrpcClient } from '@mysten/sui/grpc'
import { Transaction } from '@mysten/sui/transactions'
import { fromBase64 } from '@mysten/sui/utils'
import type { SuiChain } from '@mysten/wallet-standard'
import { useEffect, useMemo, useRef, useState } from 'react'
import { getCurrentTenantId, useContextStore } from '#/stores'
import { createSuiGraphQLClient } from '#/sui'
import { createLogger } from '#/utils'
import { createGraphQLCoinMetadataResolver } from '../utils/coinMetadata'

const log = createLogger()

export type SimulationState =
  | { status: 'loading' }
  | { status: 'ready'; simulation: TransactionSimulation }
  | { status: 'unavailable'; reason?: string } // Transport/build failure — outcome unknown

/** How long a simulation may take before its outcome counts as unavailable. */
export const SIMULATION_TIMEOUT_MS = 15_000

/** Acknowledgement shown when the outcome could not be simulated. */
export const SIMULATION_UNAVAILABLE_ACKNOWLEDGEMENT =
  'The outcome of this transaction could not be simulated. I want to approve it anyway.'

/**
 * What the simulation of a pending payload means for the Approve button:
 * - `pending`: the result isn't in yet, so Approve stays disabled
 * - `predictedFailure`: the transaction is predicted to fail on chain
 * - `unavailable`: the simulation could not run, so the outcome is unknown
 */
export function simulationApproval(
  payload: string | null | undefined,
  state: SimulationState | null,
) {
  return {
    pending: !!payload && (state === null || state.status === 'loading'),
    predictedFailure:
      state?.status === 'ready' && state.simulation.status === 'failure',
    unavailable: state?.status === 'unavailable',
  }
}

type SimulationParams = {
  /**
   * The transaction payload to simulate, or null when nothing is pending.
   * - `build`: a serialized `Transaction` that still needs sender + gas
   *   resolved (the dApp sign / sign-and-execute path).
   * - `bytes`: base64 BCS `TransactionData` that is already fully built,
   *   including gas payment (the sponsored path — rebuilding would drop the
   *   sponsor's gas).
   */
  payload: string | null
  mode: 'build' | 'bytes'
  suiClient: SuiGrpcClient
  chain: SuiChain
  getSenderAddress: () => Promise<string | null>
  /** Used only to filter balance changes if `getSenderAddress` returns null. */
  fallbackSender?: string
  /**
   * Tenant that decides which EVE coin type counts as known. Defaults to the
   * stored tenant once the context store has loaded.
   */
  tenantId?: TenantId
}

// The stored tenant, or null until the context store has loaded from storage.
function useStoredTenantId(): TenantId | null {
  const storedTenantId = useContextStore(() => getCurrentTenantId())
  const [hydrated, setHydrated] = useState(() =>
    useContextStore.persist.hasHydrated(),
  )
  useEffect(() => {
    if (hydrated) return
    const unsubscribe = useContextStore.persist.onFinishHydration(() =>
      setHydrated(true),
    )
    if (useContextStore.persist.hasHydrated()) setHydrated(true)
    return unsubscribe
  }, [hydrated])
  return hydrated ? storedTenantId : null
}

async function resolveBytes(
  mode: 'build' | 'bytes',
  payload: string,
  sender: string,
  suiClient: SuiGrpcClient,
): Promise<Uint8Array> {
  if (mode === 'bytes') return fromBase64(payload)
  return buildTransactionBytes(Transaction.from(payload), sender, suiClient)
}

/**
 * Simulates the pending transaction as soon as it is decoded, re-running when
 * the selected network changes. Resolves the sender the same way the signing
 * path does (`getSenderAddress`) rather than from the dApp payload, whose
 * `account.address` does not survive the storage round-trip into the popup.
 */
export function useTransactionSimulation({
  payload,
  mode,
  suiClient,
  chain,
  getSenderAddress,
  fallbackSender,
  tenantId: tenantIdParam,
}: SimulationParams): SimulationState | null {
  const [state, setState] = useState<SimulationState | null>(null)
  const runIdRef = useRef(0)

  const storedTenantId = useStoredTenantId()
  const tenantId = tenantIdParam ?? storedTenantId

  // One resolver per network and tenant, holding the metadata cache across
  // simulation runs. The tenant decides which EVE coin type counts as known.
  const coinMetadataResolver = useMemo(
    () =>
      tenantId === null
        ? null
        : createGraphQLCoinMetadataResolver(createSuiGraphQLClient(chain), {
            tenantId,
          }),
    [chain, tenantId],
  )

  useEffect(() => {
    if (!payload) {
      setState(null)
      return
    }

    const runId = ++runIdRef.current
    setState({ status: 'loading' })
    // A run that hasn't answered in time is discarded and reported as
    // unavailable, so Approve doesn't wait on it forever.
    const timeoutId = setTimeout(() => {
      if (runId !== runIdRef.current) return
      runIdRef.current++
      log.warn('Transaction simulation timed out')
      setState({ status: 'unavailable', reason: 'Simulation timed out' })
    }, SIMULATION_TIMEOUT_MS)
    const cancel = () => {
      clearTimeout(timeoutId)
      runIdRef.current++
    }
    // Wait for the stored tenant before simulating.
    if (tenantId === null || coinMetadataResolver === null) return cancel

    const run = async () => {
      try {
        const sender = (await getSenderAddress()) ?? fallbackSender
        if (!sender) {
          throw new Error('No sender address available')
        }
        const bytes = await resolveBytes(mode, payload, sender, suiClient)
        const simulation = await simulateTransactionOutcome({
          transactionBytes: bytes,
          sender,
          suiClient,
          tenantId,
          // Inject evevault's cached GraphQL metadata source; wallet-core falls
          // back to 9 decimals + coin-type-derived symbol when this returns null.
          resolveCoinMetadata: (coinType) =>
            coinMetadataResolver.resolve(coinType),
        })
        if (runId === runIdRef.current) {
          setState({ status: 'ready', simulation })
        }
      } catch (err) {
        if (runId !== runIdRef.current) return

        const classified = classifyBuildFailure(err)
        if (classified) {
          setState({ status: 'ready', simulation: classified })
          return
        }
        log.warn('Transaction simulation failed', err)
        setState({
          status: 'unavailable',
          reason: err instanceof Error ? err.message : String(err),
        })
      }
    }

    void run().finally(() => clearTimeout(timeoutId))
    // Discard this run's result if a newer one starts (e.g. network switch).
    return cancel
  }, [
    payload,
    mode,
    suiClient,
    tenantId,
    coinMetadataResolver,
    getSenderAddress,
    fallbackSender,
  ])

  return state
}
