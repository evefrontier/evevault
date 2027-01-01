import { useDeviceStore } from '@evevault/shared/stores'
import { DappErrorCode } from '@evevault/shared/types'
import { createLogger } from '@evevault/shared/utils'
import { type Browser, browser } from 'wxt/browser'
import type { MessageWithId } from '@/lib/background/types'
import { connectDapp, handleDappLogin } from './auth/dappLogin'
import { handleExtLogin } from './auth/extLogin'
import {
  clearPendingAuth,
  getPending,
  getPendingAndClear,
  type PendingDappAuth,
  sendPendingAuthError,
  takePendingDapp,
} from './auth/pendingAuth'
import { handleWebUnlock } from './auth/webUnlock'

const log = createLogger()

// Sent instead of the error's own text, which stays in the log.
const RESUME_FAILED_MESSAGE = 'Sign-in failed. Please try again.'

function closeUnlockWindow(windowId: number): void {
  try {
    void browser?.windows?.remove?.(windowId)?.catch((error) => {
      log.debug('Failed to close unlock popup window', { windowId, error })
    })
  } catch (error) {
    log.debug('Failed to close unlock popup window', { windowId, error })
  }
}

if (browser?.windows?.onRemoved) {
  browser.windows.onRemoved.addListener((removedWindowId) => {
    const pending = getPending()
    if (pending?.windowId === removedWindowId) {
      clearPendingAuth()
      sendPendingAuthError(pending, DappErrorCode.USER_REJECTED)
    }
  })
}

if (browser?.tabs?.onRemoved) {
  browser.tabs.onRemoved.addListener((removedTabId) => {
    if (takePendingDapp(removedTabId)) {
      log.debug('Dropped pending dapp login for closed tab', {
        tabId: removedTabId,
      })
    }
  })
}

async function resumeDappConnect(pending: PendingDappAuth): Promise<void> {
  // The popup saved to storage while unlocking and this store has not seen it.
  // Writing any field saves the whole state, so read storage again first. This
  // resolves even if the read fails, which rehydrateDeviceStore() does not, and
  // then leaves the store not hydrated.
  await useDeviceStore.persist.rehydrate()
  // openVaultForConnect set isLocked: true before opening the unlock window;
  // clear it here so closing the window before the renderer finishes does not
  // leave isLocked: true persisted for the next popup open.
  if (useDeviceStore.persist.hasHydrated()) {
    useDeviceStore.setState({ isLocked: false })
  }
  // Pending state is already cleared, so closing the unlock window will not
  // trigger a USER_REJECTED reply from the windows.onRemoved listener.
  if (pending.windowId !== undefined) {
    closeUnlockWindow(pending.windowId)
  }
  // Replies go only to the document captured when the connect was made.
  await connectDapp(pending)
}

export function checkPendingAuthAfterUnlock(): void {
  const pending = getPendingAndClear()
  if (!pending) return
  if (pending.type === 'ext') {
    handleExtLogin(
      {
        action: 'ext_login',
        id: pending.id,
        ...(pending.tenantId && { tenantId: pending.tenantId }),
      } as MessageWithId,
      undefined as unknown as Browser.runtime.MessageSender,
      () => {},
    ).catch((error) => {
      log.error('Failed to resume extension login after unlock', error)
      sendPendingAuthError(
        pending,
        DappErrorCode.INTERNAL_ERROR,
        RESUME_FAILED_MESSAGE,
      )
    })
  } else {
    resumeDappConnect(pending).catch((error) => {
      log.error('Failed to resume dapp login after unlock', error)
      sendPendingAuthError(
        pending,
        DappErrorCode.INTERNAL_ERROR,
        RESUME_FAILED_MESSAGE,
      )
    })
  }
}

export { handleDappLogin, handleExtLogin, handleWebUnlock }
