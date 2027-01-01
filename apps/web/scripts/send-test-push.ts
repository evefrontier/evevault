/**
 * Sends one push to a browser, standing in for the backend. Reads the
 * subscription from stdin; copy it from the wallet menu (Dev mode > Copy push
 * subscription), then run in apps/web:
 *
 *   pbpaste | bun run push:send "Title" "Body" /wallet/transactions
 *
 * Needs VITE_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in the root .env; see
 * .envsample.
 */
import { sendNotification, WebPushError } from 'web-push'

const { VITE_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env
if (!VITE_VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.error('Set VITE_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in .env')
  process.exit(1)
}

const [
  title = 'EVE Vault',
  body = 'This is a test notification.',
  path = '/wallet',
] = process.argv.slice(2)

const input = await Bun.stdin.text()
let subscription: PushSubscription
try {
  subscription = JSON.parse(input)
} catch {
  console.error(
    'That is not a push subscription. Copy it again: Dev mode > Copy push subscription',
  )
  process.exit(1)
}

try {
  const { statusCode } = await sendNotification(
    subscription,
    JSON.stringify({ title, body, path }),
    {
      vapidDetails: {
        subject: 'https://evevault.evefrontier.com',
        publicKey: VITE_VAPID_PUBLIC_KEY,
        privateKey: VAPID_PRIVATE_KEY,
      },
      TTL: 60,
    },
  )
  console.log(`Sent (HTTP ${statusCode})`)
} catch (error) {
  if (!(error instanceof WebPushError)) throw error
  console.error(
    `Push service refused it (HTTP ${error.statusCode})`,
    error.body,
  )
  process.exit(1)
}
