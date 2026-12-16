import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'wxt/browser'

const { onMessage } = vi.hoisted(() => ({
  onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
}))

vi.mock('wxt/browser', () => ({ browser: { runtime: { onMessage } } }))

import { handlePortConnection } from '@/lib/background/handlers/portHandlers'

describe('handlePortConnection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('removes its message listener when the port disconnects', () => {
    const onDisconnect = { addListener: vi.fn() }
    const port = { name: 'popup', postMessage: vi.fn(), onDisconnect }

    handlePortConnection(port as unknown as Browser.runtime.Port)
    const listener = onMessage.addListener.mock.calls[0][0]
    listener({ action: 'logout' })
    onDisconnect.addListener.mock.calls[0][0]()

    expect(port.postMessage).toHaveBeenCalledWith({ action: 'logout' })
    expect(onMessage.removeListener).toHaveBeenCalledWith(listener)
  })
})
