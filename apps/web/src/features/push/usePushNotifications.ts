import { useToast } from '@evevault/shared/components'
import { useCopyToClipboard } from '@evevault/shared/hooks'
import {
  createLogger,
  PUSH_OPT_IN_STORAGE_KEY,
  unsubscribeFromPush,
} from '@evevault/shared/utils'
import { useCallback, useEffect, useState } from 'react'

const log = createLogger()

function isPushSupported(): boolean {
  return (
    !!import.meta.env.VITE_VAPID_PUBLIC_KEY &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

const isOptedIn = () => localStorage.getItem(PUSH_OPT_IN_STORAGE_KEY) !== null

// A request can finish after a logout or reload, so a subscription found
// without an opt-in is removed.
async function readSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.ready
  const subscription = await registration.pushManager.getSubscription()
  if (!subscription || isOptedIn()) return subscription
  await unsubscribeFromPush()
  return null
}

// Must run from a click: browsers refuse to ask for permission otherwise.
async function subscribe(): Promise<PushSubscription | null> {
  if ((await Notification.requestPermission()) !== 'granted') return null
  const registration = await navigator.serviceWorker.ready
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: import.meta.env.VITE_VAPID_PUBLIC_KEY,
  })
}

/**
 * Header props for the Notifications switch. Empty, which hides it, when the
 * build has no VAPID key, the browser has no push support, or no service worker
 * is running (the dev server, or iOS outside the Home Screen app).
 */
export function usePushNotifications() {
  const { showErrorToast } = useToast()
  const { copy } = useCopyToClipboard()
  // `undefined` until the service worker is ready.
  const [subscription, setSubscription] = useState<PushSubscription | null>()
  // A browser's first subscription can take half a minute, so the switch shows
  // on straight away and goes back if it fails.
  const [isSubscribing, setIsSubscribing] = useState(false)

  useEffect(() => {
    if (!isPushSupported()) return
    readSubscription()
      .then(setSubscription)
      .catch((error) => log.warn('Failed to read push subscription', error))
  }, [])

  const onNotificationsToggle = useCallback(async () => {
    if (isSubscribing) return
    if (subscription) {
      if (await unsubscribeFromPush()) setSubscription(null)
      else showErrorToast('Could not turn off notifications')
      return
    }
    setIsSubscribing(true)
    try {
      localStorage.setItem(PUSH_OPT_IN_STORAGE_KEY, 'true')
      const created = await subscribe()
      if (created && !isOptedIn()) {
        await created.unsubscribe()
        return
      }
      setSubscription(created)
      if (created) return
      localStorage.removeItem(PUSH_OPT_IN_STORAGE_KEY)
      if (Notification.permission === 'denied') {
        showErrorToast(
          'Notifications are blocked',
          'Allow them for EVE Vault in your browser settings.',
        )
      }
    } catch (error) {
      localStorage.removeItem(PUSH_OPT_IN_STORAGE_KEY)
      log.error('Failed to subscribe to push', error)
      showErrorToast('Could not turn on notifications')
    } finally {
      setIsSubscribing(false)
    }
  }, [isSubscribing, subscription, showErrorToast])

  if (subscription === undefined) return {}
  return {
    notificationsEnabled: isSubscribing || subscription !== null,
    onNotificationsToggle,
    onCopyPushSubscriptionClick: subscription
      ? () => void copy(JSON.stringify(subscription))
      : undefined,
  }
}
