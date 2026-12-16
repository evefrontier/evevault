import { Layout, ToastProvider } from '@evevault/shared/components'
import { queryClient } from '@evevault/shared/queryClient'
import { clearPendingSecretFromClipboard } from '@evevault/shared/utils'
import { QueryClientProvider } from '@tanstack/react-query'
import React, { type ComponentType } from 'react'
import ReactDOM from 'react-dom/client'
import { initPopupTelemetry } from '@/lib/telemetry'

export function renderSignPopup(Component: ComponentType) {
  initPopupTelemetry()
  clearPendingSecretFromClipboard()
  const root = document.getElementById('root')
  if (!root) {
    throw new Error('Root element not found')
  }

  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <Layout variant="extension" showNav={false}>
            <Component />
          </Layout>
        </ToastProvider>
      </QueryClientProvider>
    </React.StrictMode>,
  )
}
