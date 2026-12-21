import type { DappErrorCode } from '@evevault/shared/types'
import { sendToTab, type TabDocument } from './tabMessaging'

/** Sends an auth_error for request `id`, its error as `{ message, ...extra }`. */
export function sendAuthErrorToTab(
  target: number | TabDocument,
  id: string,
  code: DappErrorCode,
  message: string,
  extra?: Record<string, unknown>,
): void {
  sendToTab(target, {
    id,
    type: 'auth_error',
    code,
    error: { message, ...extra },
  })
}
