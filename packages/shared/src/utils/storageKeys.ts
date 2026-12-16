/** Individual storage keys for persisted stores and auth. */
export const AUTH_STORAGE_KEY = 'evevault:auth'
export const DEVICE_STORAGE_KEY = 'evevault:device'
export const CONTEXT_STORAGE_KEY = 'evevault:context'
export const TOKENLIST_STORAGE_KEY = 'evevault:tokenlist'
export const JWT_STORAGE_KEY = 'evevault:jwt'
/** Telemetry consent. Deliberately absent from the reset lists below. */
export const TELEMETRY_STORAGE_KEY = 'evevault:telemetry'

/** Persist keys used by Zustand and auth (localStorage / chrome.storage.local). Cleared on reset. */
export const EVEVAULT_STORAGE_KEYS = [
  AUTH_STORAGE_KEY,
  DEVICE_STORAGE_KEY,
  CONTEXT_STORAGE_KEY,
  TOKENLIST_STORAGE_KEY,
  JWT_STORAGE_KEY,
] as const

/** Extension-only persisted dApp permission store. */
export const DAPP_PERMISSIONS_STORAGE_KEY = 'dappPermissions'

/** Extension-only chrome.storage.local keys explicitly cleared on vault reset. */
/** chrome.storage.local key counting wrong PINs since the last unlock. */
export const UNLOCK_ATTEMPTS_STORAGE_KEY = 'unlockAttempts'

export const EXTENSION_EXTRA_KEYS = [
  'pendingAction',
  'transactionResult',
  DAPP_PERMISSIONS_STORAGE_KEY,
  UNLOCK_ATTEMPTS_STORAGE_KEY,
] as const

/** sessionStorage key for post-login redirect path. */
export const SESSION_STORAGE_REDIRECT_KEY = 'evevault_redirect_after_login'
