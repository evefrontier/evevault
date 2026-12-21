import { SponsoredTransactionActions } from '@evefrontier/wallet-core/sponsored-transaction'
import { isRecord } from './predicates'

/** The fields of a sponsored request, as the wallet bridge carries them. */
export interface SponsoredFields {
  entityId?: string
  metadata?: { name?: unknown; description?: unknown; url?: unknown }
  on?: boolean
  manifestId?: string
  characterIds?: number[]
  name?: string
}

type Field = keyof SponsoredFields

const ACTION_FIELDS: Record<SponsoredTransactionActions, readonly Field[]> = {
  [SponsoredTransactionActions.UPDATE_METADATA]: ['entityId', 'metadata'],
  [SponsoredTransactionActions.SET_POWER_GRID]: ['entityId', 'on'],
  [SponsoredTransactionActions.MANIFEST_CREATE]: ['name'],
  [SponsoredTransactionActions.MANIFEST_ATTACH]: ['entityId', 'manifestId'],
  [SponsoredTransactionActions.MANIFEST_DETACH]: ['entityId'],
  [SponsoredTransactionActions.MANIFEST_ADD_CHARACTERS]: [
    'manifestId',
    'characterIds',
  ],
  [SponsoredTransactionActions.MANIFEST_REMOVE_CHARACTERS]: [
    'manifestId',
    'characterIds',
  ],
}

const SPONSORED_ACTIONS: readonly string[] = Object.values(
  SponsoredTransactionActions,
)

const isString = (value: unknown): value is string => typeof value === 'string'

const FIELD_RULES: Record<
  Field,
  { valid: (value: unknown) => boolean; problem: string }
> = {
  entityId: { valid: isString, problem: 'entityId must be a string' },
  manifestId: { valid: isString, problem: 'manifestId must be a string' },
  name: {
    valid: (value) => isString(value) && value.trim() !== '',
    problem: 'name must be a non-blank string',
  },
  on: {
    valid: (value) => typeof value === 'boolean',
    problem: 'on must be a boolean',
  },
  metadata: { valid: isRecord, problem: 'metadata must be an object' },
  characterIds: {
    valid: (value) =>
      Array.isArray(value) && value.every((id) => typeof id === 'number'),
    problem: 'characterIds must be an array of numbers',
  },
}

function isSponsoredAction(
  value: unknown,
): value is SponsoredTransactionActions {
  return isString(value) && SPONSORED_ACTIONS.includes(value)
}

// A copy of a field's value, so the result shares nothing with the request.
function copyField(field: Field, value: unknown): unknown {
  if (field === 'characterIds') return [...(value as number[])]
  if (field === 'metadata') {
    const { name, description, url } = value as Record<string, unknown>
    return { name, description, url }
  }
  return value
}

/**
 * Reads the fields `action` uses from a sponsored request, ignoring any
 * others. Fails with a reason on an unknown action or a missing or mistyped
 * field.
 */
export function parseSponsoredFields(
  action: unknown,
  source: Record<string, unknown>,
):
  | { ok: true; action: SponsoredTransactionActions; fields: SponsoredFields }
  | { ok: false; problem: string } {
  if (!isSponsoredAction(action)) {
    return {
      ok: false,
      problem: `Unsupported sponsored transaction action: ${String(action)}`,
    }
  }
  const fields: Record<string, unknown> = {}
  for (const field of ACTION_FIELDS[action]) {
    const rule = FIELD_RULES[field]
    if (!rule.valid(source[field])) return { ok: false, problem: rule.problem }
    fields[field] = copyField(field, source[field])
  }
  return { ok: true, action, fields }
}
