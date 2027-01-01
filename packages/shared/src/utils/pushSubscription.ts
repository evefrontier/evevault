import { isWeb } from './environment'
import { createLogger } from './logger'
import { PUSH_OPT_IN_STORAGE_KEY } from './storageKeys'

const log = createLogger()

const UNSUBSCRIBE_TIMEOUT_MS = 3000

async function removeSubscription(): Promise<boolean> {
  const registration = await navigator.serviceWorker?.getRegistration()
  const subscription = await registration?.pushManager?.getSubscription()
  return subscription ? await subscription.unsubscribe() : true
}

/**
 * Clears the opt-in and removes this browser's push subscription, if any (web
 * only). Never throws and gives up after a few seconds, so it can't block a
 * logout; returns false if the subscription may still exist. The web app removes
 * a subscription it finds without an opt-in.
 */
export async function unsubscribeFromPush(): Promise<boolean> {
  if (!isWeb()) return true
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    localStorage.removeItem(PUSH_OPT_IN_STORAGE_KEY)
    return await Promise.race([
      removeSubscription(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Timed out')),
          UNSUBSCRIBE_TIMEOUT_MS,
        )
      }),
    ])
  } catch (error) {
    log.warn('Failed to remove the push subscription', error)
    return false
  } finally {
    clearTimeout(timer)
  }
}
