import type { TelemetryObservation } from './metrics'

export interface TelemetryBufferOptions {
  send: (batch: TelemetryObservation[]) => void | Promise<void>
  /** Flush immediately at this many observations. */
  maxBatch?: number
  /** Base debounce before a flush; the actual delay is jittered 0.5–1.5×. */
  delayMs?: number
  /** Oldest observations beyond this are dropped. */
  cap?: number
  random?: () => number
}

export interface TelemetryBuffer {
  push: (obs: TelemetryObservation) => void
  flush: () => Promise<void>
  size: () => number
}

/** In-memory queue that flushes on size or after a jittered delay. */
export function createTelemetryBuffer({
  send,
  maxBatch = 25,
  delayMs = 30_000,
  cap = 200,
  random = Math.random,
}: TelemetryBufferOptions): TelemetryBuffer {
  let queue: TelemetryObservation[] = []
  let timer: ReturnType<typeof setTimeout> | null = null

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  const flush = async () => {
    clearTimer()
    if (queue.length === 0) return
    const batch = queue
    queue = []
    try {
      await send(batch)
    } catch {
      // Dropped: telemetry is best-effort.
    }
  }

  const push = (obs: TelemetryObservation) => {
    queue.push(obs)
    if (queue.length > cap) queue.splice(0, queue.length - cap)
    if (queue.length >= maxBatch) {
      void flush()
      return
    }
    if (!timer) {
      timer = setTimeout(
        () => {
          timer = null
          void flush()
        },
        delayMs * (0.5 + random()),
      )
    }
  }

  return { push, flush, size: () => queue.length }
}
