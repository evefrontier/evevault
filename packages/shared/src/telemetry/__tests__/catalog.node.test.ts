import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  HISTOGRAM_NAMES,
  METRIC_CATALOG,
  TELEMETRY_SCHEMA_VERSION,
  TELEMETRY_SURFACES,
  TELEMETRY_TENANTS,
} from '#/telemetry/metrics'

// docs/telemetry-catalog.json is copied verbatim into the collector
// (eve-frontier-go-services api-gateway internal/vaulttelemetry/testdata).
// A catalog change must update both repos.
const fixture = JSON.parse(
  readFileSync(
    new URL('../../../../../docs/telemetry-catalog.json', import.meta.url),
    'utf8',
  ),
) as {
  schema_version: number
  surfaces: string[]
  tenants: string[]
  metrics: Record<
    string,
    { type: 'counter' | 'histogram'; labels: Record<string, string[]> }
  >
}

describe('telemetry catalog', () => {
  it('matches the shared collector fixture', () => {
    expect(fixture.schema_version).toBe(TELEMETRY_SCHEMA_VERSION)
    expect(fixture.surfaces).toEqual([...TELEMETRY_SURFACES])
    expect(fixture.tenants).toEqual([...TELEMETRY_TENANTS])

    const fromCode = Object.fromEntries(
      Object.entries(METRIC_CATALOG).map(([name, labels]) => [
        name,
        {
          type: (HISTOGRAM_NAMES as readonly string[]).includes(name)
            ? 'histogram'
            : 'counter',
          labels: Object.fromEntries(
            Object.entries(labels).map(([key, values]) => [key, [...values]]),
          ),
        },
      ]),
    )
    expect(fixture.metrics).toEqual(fromCode)
  })
})
