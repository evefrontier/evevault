import type React from 'react'
import { useCallback, useMemo } from 'react'
import { useAuth } from '#/auth'
import {
  type DropdownItem,
  DropdownSelect,
  getIdenticon,
} from '#/components/Dropdown'
import Switch from '#/components/Switch'
import { TelemetryConsentBar } from '#/components/TelemetryConsent'
import Text from '#/components/Text'
import { useCopyToClipboard, useDevice } from '#/hooks'
import {
  denyTelemetryConsent,
  grantTelemetryConsent,
  useTelemetryStore,
} from '#/stores/telemetryStore'
import type { HeaderMobileProps, IconName } from '#/types'
import { formatAddress } from '#/utils'

/**
 * Dev-only actions (shown under "Dev mode" when the toggle is on). Each is
 * included only when its handler is provided. Ordered as they appear in the menu.
 */
type DevActionHandlerKey =
  | 'onSignSubmitTxClick'
  | 'onRotateEphKeyClick'
  | 'onFaucetTestSuiClick'
  | 'onLocalnetSettingsClick'
  | 'onCopyPushSubscriptionClick'

const DEV_DROPDOWN_ACTIONS = [
  {
    handlerKey: 'onSignSubmitTxClick',
    label: 'Sign and submit test',
    icon: 'ArrowRight',
  },
  {
    handlerKey: 'onRotateEphKeyClick',
    label: 'Rotate eph key',
    icon: 'Refresh',
  },
  {
    handlerKey: 'onFaucetTestSuiClick',
    label: 'Faucet test SUI',
    icon: 'OpenWindow',
  },
  {
    handlerKey: 'onLocalnetSettingsClick',
    label: 'Localnet Settings',
    icon: 'Settings',
  },
  {
    handlerKey: 'onCopyPushSubscriptionClick',
    label: 'Copy push subscription',
    icon: 'Copy',
  },
] as const satisfies ReadonlyArray<{
  handlerKey: DevActionHandlerKey
  label: string
  icon: IconName
}>

interface DropdownItemsParams {
  address: string
  showDevActions: boolean
  onDevModeToggle?: () => void | Promise<void>
  telemetryGranted: boolean
  onTelemetryToggle: () => void
  notificationsEnabled: boolean
  onNotificationsToggle?: () => void | Promise<void>
  devHandlers: Partial<Record<DevActionHandlerKey, () => void>>
  onTransactionsClick?: () => void
  onAddressAliasesClick?: () => void
  onConnectedSitesClick?: () => void
  version?: string
  unlockRemainingLabel?: string
  copy: (value: string) => void
  lock: () => void
  logout: () => void
}

/** Dropdown row with a label and a switch. */
const ToggleRowContent = ({
  label,
  isChecked,
  onToggle,
}: {
  label: string
  isChecked: boolean
  onToggle: () => void | Promise<void>
}) => (
  <>
    {getIdenticon(0)}
    <Text variant="label">{label}</Text>
    <Switch isChecked={isChecked} onChange={() => onToggle()} label={label} />
  </>
)

/** Builds the dropdown menu items in display order based on the active props. */
const buildDropdownItems = ({
  address,
  showDevActions,
  onDevModeToggle,
  telemetryGranted,
  onTelemetryToggle,
  notificationsEnabled,
  onNotificationsToggle,
  devHandlers,
  onTransactionsClick,
  onAddressAliasesClick,
  onConnectedSitesClick,
  version,
  unlockRemainingLabel,
  copy,
  lock,
  logout,
}: DropdownItemsParams): DropdownItem[] => {
  const items: DropdownItem[] = []

  // Dev mode toggle (optional) – top of list, row with switch
  if (onDevModeToggle) {
    items.push({
      label: 'Dev mode',
      onClick: () => {},
      preventCloseOnClick: true,
      customContent: (
        <ToggleRowContent
          label="Dev mode"
          isChecked={showDevActions}
          onToggle={onDevModeToggle}
        />
      ),
    })
  }

  // Copy Address (always)
  items.push({
    label: 'Copy Address',
    onClick: () => copy(address),
  })

  // Transaction History (optional)
  if (onTransactionsClick) {
    items.push({
      label: 'Transaction History',
      onClick: onTransactionsClick,
    })
  }

  // Manage Address Aliases (optional)
  if (onAddressAliasesClick) {
    items.push({
      label: 'Manage Address Aliases',
      onClick: onAddressAliasesClick,
    })
  }

  // Connected Sites (optional)
  if (onConnectedSitesClick) {
    items.push({
      label: 'Connected Sites',
      onClick: onConnectedSitesClick,
    })
  }

  // Push notifications (optional)
  if (onNotificationsToggle) {
    items.push({
      label: 'Notifications',
      onClick: () => {},
      preventCloseOnClick: true,
      customContent: (
        <ToggleRowContent
          label="Notifications"
          isChecked={notificationsEnabled}
          onToggle={onNotificationsToggle}
        />
      ),
    })
  }

  // Usage statistics consent (always)
  items.push({
    label: 'Share usage statistics',
    onClick: () => {},
    preventCloseOnClick: true,
    customContent: (
      <ToggleRowContent
        label="Share usage statistics"
        isChecked={telemetryGranted}
        onToggle={onTelemetryToggle}
      />
    ),
  })

  // Lock Wallet and Logout (always)
  items.push(
    { label: 'Lock Wallet', onClick: lock },
    { label: 'Logout', onClick: logout },
  )

  // Dev-only actions (only those whose handler is provided), under Dev mode
  if (showDevActions) {
    for (const { handlerKey, label, icon } of DEV_DROPDOWN_ACTIONS) {
      const onClick = devHandlers[handlerKey]
      if (onClick) items.push({ label, icon, onClick, devMode: true })
    }

    if (unlockRemainingLabel) {
      // Vault unlock countdown (dev only, display-only)
      items.push({
        label: `Unlock expires in ${unlockRemainingLabel}`,
        icon: 'HideEye',
        onClick: () => {},
        preventCloseOnClick: true,
        devMode: true,
      })
    }

    // App version (dev only, display-only)
    if (version) {
      items.push({
        label: `v${version}`,
        onClick: () => {},
        preventCloseOnClick: true,
        devMode: true,
      })
    }
  }

  return items
}

export const HeaderMobile: React.FC<HeaderMobileProps> = ({
  address,
  email,
  logoSrc = '/images/logo.png',
  identicon = 0,
  onTransactionsClick,
  onAddressAliasesClick,
  onConnectedSitesClick,
  showDevActions = false,
  onDevModeToggle,
  onSignSubmitTxClick,
  onRotateEphKeyClick,
  onFaucetTestSuiClick,
  onLocalnetSettingsClick,
  notificationsEnabled = false,
  onNotificationsToggle,
  onCopyPushSubscriptionClick,
  version,
  unlockRemainingLabel,
}) => {
  const { copy } = useCopyToClipboard()
  const { lock } = useDevice()
  const { logout } = useAuth()
  const telemetryGranted = useTelemetryStore(
    (s) => s.telemetryConsent === 'granted',
  )
  const onTelemetryToggle = useCallback(
    () => (telemetryGranted ? denyTelemetryConsent() : grantTelemetryConsent()),
    [telemetryGranted],
  )

  const dropdownItems: DropdownItem[] = useMemo(
    () =>
      buildDropdownItems({
        address,
        showDevActions,
        onDevModeToggle,
        telemetryGranted,
        onTelemetryToggle,
        notificationsEnabled,
        onNotificationsToggle,
        devHandlers: {
          onSignSubmitTxClick,
          onRotateEphKeyClick,
          onFaucetTestSuiClick,
          onLocalnetSettingsClick,
          onCopyPushSubscriptionClick,
        },
        onTransactionsClick,
        onAddressAliasesClick,
        onConnectedSitesClick,
        version,
        unlockRemainingLabel,
        copy,
        lock,
        logout,
      }),
    [
      onTransactionsClick,
      onAddressAliasesClick,
      onConnectedSitesClick,
      showDevActions,
      onDevModeToggle,
      telemetryGranted,
      onTelemetryToggle,
      onSignSubmitTxClick,
      onRotateEphKeyClick,
      onFaucetTestSuiClick,
      onLocalnetSettingsClick,
      notificationsEnabled,
      onNotificationsToggle,
      onCopyPushSubscriptionClick,
      copy,
      address,
      lock,
      logout,
      version,
      unlockRemainingLabel,
    ],
  )

  const displayText = email || formatAddress(address)

  return (
    <header className="flex flex-col w-full">
      <div className="flex justify-between items-start w-full">
        <img
          src={logoSrc}
          alt="EVE Vault"
          className="w-auto"
          style={{
            height: 'clamp(3rem, calc(5rem - (500px - 100vw) * 0.08), 5rem)',
          }}
        />
        <DropdownSelect
          items={dropdownItems}
          trigger={displayText}
          identicon={identicon}
        />
      </div>
      <TelemetryConsentBar />
    </header>
  )
}

export default HeaderMobile
