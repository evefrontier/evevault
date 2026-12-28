import { createLogger } from './logger'

const log = createLogger()

/**
 * Removes this device's push subscription, if any. Never throws, so it can't
 * block a logout; returns false if the subscription may still exist.
 */
export async function unsubscribeFromPush(): Promise<boolean> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    const subscription = await registration?.pushManager?.getSubscription()
    return subscription ? await subscription.unsubscribe() : true
  } catch (error) {
    log.warn('Failed to remove the push subscription', error)
    return false
  }
}
