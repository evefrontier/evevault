import { Text } from '#/components'
import Json from '#/components/Json'
import { formatAddress, formatDisplayAmount } from '#/utils'
import type {
  SimulatedBalanceChange,
  SimulatedEvent,
  SimulatedObjectChange,
  TransactionSimulation,
} from '#/wallet'
import type { SimulationState } from '#/wallet/hooks/useTransactionSimulation'

// The tab that hosts this content supplies the border and heading, so the
// panel itself is just a vertical stack.
function PanelShell({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-2">{children}</div>
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <Text size="xsmall" color="grey-neutral">
      {children}
    </Text>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 items-baseline">
      <span className="text-[10px] uppercase text-(--grey-neutral)">
        {label}
      </span>
      <span className="text-xs leading-4 text-(--neutral) break-all">
        {value}
      </span>
    </div>
  )
}

// Shortens every address, including type arguments:
// 0xpackage::module::Name → 0x1234…cdef::module::Name
function formatCoinType(coinType: string): string {
  return coinType.replace(/0x[0-9a-fA-F]+/g, (address) =>
    formatAddress(address, 6, 4),
  )
}

function BalanceChangeRow({ change }: { change: SimulatedBalanceChange }) {
  const sign = change.isDebit ? '−' : '+'
  return (
    <Text
      size="small"
      variant="bold"
      color={change.isDebit ? 'neutral' : 'success'}
    >
      {sign}
      {formatDisplayAmount(change.amount, 9)} {change.symbol}
      {/* A symbol is not an identity: flag unpinned coins and show their type. */}
      {change.known ? null : (
        <span className="ml-1 text-(--error)" title={change.coinType}>
          (unverified coin {formatCoinType(change.coinType)})
        </span>
      )}
    </Text>
  )
}

// Turns an owner display token (address | shared | immutable | object:0x…)
// into a short label, showing "you" for the signing account.
function formatOwner(
  token: string | undefined,
  senderAddress?: string,
): string | undefined {
  if (!token) return undefined
  if (token === 'shared' || token === 'immutable') return token
  if (token.startsWith('object:')) {
    return `object ${formatAddress(token.slice('object:'.length), 6, 4)}`
  }
  if (senderAddress && token.toLowerCase() === senderAddress.toLowerCase()) {
    return 'you'
  }
  return formatAddress(token, 6, 4)
}

function ownerTransition(
  change: SimulatedObjectChange,
  senderAddress?: string,
): string | undefined {
  const before = formatOwner(change.ownerBefore, senderAddress)
  const after = formatOwner(change.ownerAfter, senderAddress)
  if (before && after) return `${before} → ${after}`
  if (after) return `owner: ${after}`
  return undefined
}

// Renders "0x12ab… · struct" plus, when meaningful, the ownership transition.
function ObjectChangeRow({
  change,
  senderAddress,
}: {
  change: SimulatedObjectChange
  senderAddress?: string
}) {
  const shortType = change.objectType?.split('::').pop()
  const owner = ownerTransition(change, senderAddress)
  return (
    <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-2 items-baseline">
      <span className="text-[10px] uppercase text-(--grey-neutral)">
        {change.kind}
      </span>
      <div className="flex flex-col gap-0.5 min-w-0">
        <span
          className="text-xs leading-4 text-(--neutral) truncate"
          title={`${change.objectId}${change.objectType ? `\n${change.objectType}` : ''}`}
        >
          {formatAddress(change.objectId, 6, 4)}
          {shortType ? ` · ${shortType}` : ''}
        </span>
        {owner && (
          <span className="text-[10px] leading-3 text-(--grey-neutral) truncate">
            {owner}
          </span>
        )}
      </div>
    </div>
  )
}

// Decoded Move struct data can contain bigints (u64/u128) that plain
// JSON.stringify throws on; coerce them to strings and swallow any residual
// serialization failure so one odd event can't crash the whole panel.
function safeJson(value: unknown): string | null {
  try {
    return JSON.stringify(value, (_, v) =>
      typeof v === 'bigint' ? v.toString() : v,
    )
  } catch {
    return null
  }
}

function EventRow({ event }: { event: SimulatedEvent }) {
  const json = event.json != null ? safeJson(event.json) : null
  return (
    <div className="flex flex-col gap-0.5">
      <span
        className="text-xs leading-4 text-(--neutral) truncate"
        title={event.type}
      >
        {event.label}
      </span>
      {json && <Json value={json} className="max-h-24 text-[10px]" />}
    </div>
  )
}

function OutcomeBody({
  simulation,
  senderAddress,
  gasPaidBySponsor,
}: {
  simulation: TransactionSimulation
  senderAddress?: string
  gasPaidBySponsor?: boolean
}) {
  const failed = simulation.status === 'failure'
  return (
    <>
      <Text size="small" variant="bold" color={failed ? 'error' : 'success'}>
        {failed ? 'Expected to fail' : 'Expected to succeed'}
      </Text>
      {failed && simulation.error && (
        <Text size="xsmall" color="grey-neutral">
          {simulation.error}
        </Text>
      )}

      {simulation.digest && (
        <InfoRow label="Digest" value={simulation.digest} />
      )}
      <InfoRow
        label="Gas fee"
        value={`${formatDisplayAmount(simulation.gas.net, 9)} SUI${
          gasPaidBySponsor ? ' · paid by sponsor' : ''
        }`}
      />

      {!failed && (
        <div className="flex flex-col gap-1">
          <SectionLabel>Balance changes</SectionLabel>
          {simulation.balanceChanges.length === 0 ? (
            <Text size="small" color="neutral">
              None
            </Text>
          ) : (
            simulation.balanceChanges.map((change) => (
              <BalanceChangeRow
                key={`${change.coinType}:${change.isDebit}:${change.amount}`}
                change={change}
              />
            ))
          )}
        </div>
      )}

      {simulation.changedObjects.length > 0 && (
        <div className="flex flex-col gap-1">
          <SectionLabel>
            Changed objects ({simulation.changedObjects.length})
          </SectionLabel>
          {simulation.changedObjects.map((change) => (
            <ObjectChangeRow
              key={change.objectId}
              change={change}
              senderAddress={senderAddress}
            />
          ))}
        </div>
      )}

      {simulation.events.length > 0 && (
        <div className="flex flex-col gap-1">
          <SectionLabel>Events ({simulation.events.length})</SectionLabel>
          {simulation.events.map((event, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: events have no id, and the list never reorders
            <EventRow key={`${event.type}:${i}`} event={event} />
          ))}
        </div>
      )}
    </>
  )
}

export function TransactionSimulationPanel({
  state,
  senderAddress,
  gasPaidBySponsor,
}: {
  state: SimulationState | null
  senderAddress?: string
  gasPaidBySponsor?: boolean
}) {
  if (!state || state.status === 'loading') {
    return (
      <PanelShell>
        <Text size="small" color="grey-neutral">
          Simulating transaction…
        </Text>
      </PanelShell>
    )
  }

  if (state.status === 'unavailable') {
    return (
      <PanelShell>
        <Text size="small" color="error">
          Could not simulate this transaction. Approve with caution.
        </Text>
        {state.reason && (
          <Text size="xsmall" color="grey-neutral">
            {state.reason}
          </Text>
        )}
      </PanelShell>
    )
  }

  return (
    <PanelShell>
      <OutcomeBody
        simulation={state.simulation}
        senderAddress={senderAddress}
        gasPaidBySponsor={gasPaidBySponsor}
      />
    </PanelShell>
  )
}
