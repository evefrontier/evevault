import { isTelemetryGranted, useTelemetryStore } from '#/stores/telemetryStore'
import {
  type CounterLabels,
  type CounterName,
  type HistogramLabels,
  type HistogramName,
  isValidObservation,
  MAX_DURATION_MS,
  type TelemetryObservation,
} from './metrics'

type TelemetrySink = (obs: TelemetryObservation) => void

let sink: TelemetrySink | null = null

/** Sets where accepted observations go (a buffer, or a message to the background). */
export function setTelemetrySink(next: TelemetrySink | null): void {
  sink = next
}

// Held until the stored consent has loaded, then re-checked.
const MAX_PENDING = 50
let pending: TelemetryObservation[] = []
let awaitingHydration = false

function holdUntilHydrated(obs: TelemetryObservation): void {
  pending.push(obs)
  if (pending.length > MAX_PENDING) pending.splice(0, 1)
  if (awaitingHydration) return
  awaitingHydration = true
  const unsubscribe = useTelemetryStore.persist.onFinishHydration(() => {
    unsubscribe()
    awaitingHydration = false
    const held = pending
    pending = []
    for (const o of held) emit(o)
  })
}

function emit(obs: TelemetryObservation): void {
  if (!useTelemetryStore.persist.hasHydrated()) {
    holdUntilHydrated(obs)
    return
  }
  if (!sink || !isTelemetryGranted() || !isValidObservation(obs)) return
  sink(obs)
}

function isObservationShape(value: unknown): value is TelemetryObservation {
  if (typeof value !== 'object' || value === null) return false
  const { m, l, v } = value as Record<string, unknown>
  return (
    typeof m === 'string' &&
    typeof v === 'number' &&
    typeof l === 'object' &&
    l !== null &&
    Object.values(l).every((x) => typeof x === 'string')
  )
}

/** Accepts an observation from another context (e.g. a popup message). */
export function recordObservation(value: unknown): void {
  if (!isObservationShape(value)) return
  emit({ m: value.m, l: { ...value.l }, v: value.v })
}

/** Increments a counter by one. Dropped unless consent is granted. */
export function recordCount<N extends CounterName>(
  name: N,
  labels: CounterLabels[N],
): void {
  emit({ m: name, l: { ...labels }, v: 1 })
}

/**
 * Records a duration, rounded to 10 ms and capped at the collector's limit.
 * Dropped unless consent is granted.
 */
export function recordDuration<N extends HistogramName>(
  name: N,
  labels: HistogramLabels[N],
  ms: number,
): void {
  const v = Math.min(MAX_DURATION_MS, Math.max(0, Math.round(ms / 10) * 10))
  emit({ m: name, l: { ...labels }, v })
}
