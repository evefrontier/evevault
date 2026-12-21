/**
 * Stable error codes EVE Vault returns to dApps. The message text alongside a
 * code may change; the codes don't.
 */
export enum DappErrorCode {
  /** The player declined, or closed the approval without answering. */
  USER_REJECTED = 'user_rejected',
  /** The player must unlock or set up the Vault. */
  VAULT_LOCKED = 'vault_locked',
  /** The player must log in again. */
  NOT_LOGGED_IN = 'not_logged_in',
  /** The site must connect before it asks for a signature. */
  NOT_CONNECTED = 'not_connected',
  /** The site is connected, but not on the requested chain. */
  WRONG_NETWORK = 'wrong_network',
  /** The address needs an address alias before it can sign. */
  ALIAS_REQUIRED = 'alias_required',
  /** Another request is in progress; try again later. */
  BUSY = 'busy',
  /** No answer arrived in time. */
  TIMEOUT = 'timeout',
  /** The transaction may have run; check before retrying. */
  OUTCOME_UNKNOWN = 'outcome_unknown',
  /** The dApp sent a request the Vault won't accept. */
  INVALID_REQUEST = 'invalid_request',
  /** This server can't do what was asked. */
  UNSUPPORTED = 'unsupported',
  /** Anything else. */
  INTERNAL_ERROR = 'internal_error',
}

const DAPP_ERROR_CODES: readonly string[] = Object.values(DappErrorCode)

export function isDappErrorCode(value: unknown): value is DappErrorCode {
  return typeof value === 'string' && DAPP_ERROR_CODES.includes(value)
}

/** The code of a value received from elsewhere, or `fallback` when it has none. */
export function toDappErrorCode(
  value: unknown,
  fallback: DappErrorCode = DappErrorCode.INTERNAL_ERROR,
): DappErrorCode {
  return isDappErrorCode(value) ? value : fallback
}

/** An error returned to a dApp: today's message text, plus a stable code. */
export class DappError extends Error {
  readonly code: DappErrorCode

  constructor(code: DappErrorCode, message: string) {
    super(message)
    this.name = 'DappError'
    this.code = code
  }
}

/** The code of a thrown error: a DappError's own code, otherwise `fallback`. */
export function dappErrorCodeOf(
  error: unknown,
  fallback: DappErrorCode = DappErrorCode.INTERNAL_ERROR,
): DappErrorCode {
  return error instanceof DappError ? error.code : fallback
}
