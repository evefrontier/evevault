import { createLogger } from '@evevault/shared/utils'
import { type Browser, browser } from 'wxt/browser'

const log = createLogger()

function handlePortConnection(port: Browser.runtime.Port) {
  log.info('Port connected', { name: port.name })

  // Listen for logout requests
  const onMessage = (message: { action?: string }) => {
    if (message.action === 'logout') {
      port.postMessage({ action: 'logout' })
    }
  }
  browser.runtime.onMessage.addListener(onMessage)
  port.onDisconnect.addListener(() => {
    browser.runtime.onMessage.removeListener(onMessage)
  })
}

export { handlePortConnection }
