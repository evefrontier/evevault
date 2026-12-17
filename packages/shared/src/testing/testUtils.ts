// ─── test utility functions ────────────────────────────────────────────────

const b64url = (obj: unknown) =>
  btoa(JSON.stringify(obj))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '')

// Creates a JWT with the given claims in base64url format
export function makeJwt(claims: Record<string, unknown>): string {
  return `${b64url({ alg: 'HS256' })}.${b64url(claims)}.sig`
}

export function makeJwtWithExp(exp: number): string {
  return `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ exp })}.signature`
}

export function setWindowLocation(value: Partial<Location>): void {
  Object.defineProperty(window, 'location', {
    value,
    configurable: true,
  })
}
