import { isTelemetryGranted } from '#/stores/telemetryStore'
import {
  type CounterLabels,
  type CounterName,
  type HistogramLabels,
  type HistogramName,
  isValidObservation,
  type TelemetryObservation,
} from './metrics'

type TelemetrySink = (obs: TelemetryObservation) => void

let sink: TelemetrySink | null = null

/** Sets where accepted observations go (a buffer, or a message to the background). */
export function setTelemetrySink(next: TelemetrySink | null): void {
  sink = next
}

function emit(obs: TelemetryObservation): void {
  if (!sink || !isTelemetryGranted() || !isValidObservation(obs)) return
  sink(obs)
}

/** Increments a counter by one. Dropped unless consent is granted. */
export function recordCount<N extends CounterName>(
  name: N,
  labels: CounterLabels[N],
): void {
  emit({ m: name, l: { ...labels }, v: 1 })
}

/** Records a duration, rounded to 10 ms. Dropped unless consent is granted. */
export function recordDuration<N extends HistogramName>(
  name: N,
  labels: HistogramLabels[N],
  ms: number,
): void {
  emit({ m: name, l: { ...labels }, v: Math.max(0, Math.round(ms / 10) * 10) })
}
