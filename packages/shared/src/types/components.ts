import type { TenantId } from '@evefrontier/wallet-core/tenant'
import type { SuiChain } from '@mysten/wallet-standard'
import type { User } from 'oidc-client-ts'
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  FC,
  InputHTMLAttributes,
  ReactNode,
  SVGProps,
} from 'react'
import type { ThemeToken } from '#/theme/colorTheme'

export interface SwitchProps {
  isChecked: boolean
  onChange: (isChecked: boolean) => void
  /** Accessible name for the switch, e.g. the visible label beside it. */
  label?: string
  disabled?: boolean
  className?: string
  style?: CSSProperties
}

export interface TokenListProps {
  user: User | null
  chain: SuiChain | null
  /** Explicit address for balance queries — overrides user.profile.sui_address (used on localnet) */
  balanceAddress?: string | null
  /** Localnet RPC URL for balance queries — required when chain is localnet */
  localnetUrl?: string
  onAddToken?: () => void
  onSendToken?: (coinType: string) => void
}

export type BracketsProps = {
  color?: ThemeToken
  spacing?: number // px
  boxWidth?: string | number
  className?: string
  style?: CSSProperties
  children: ReactNode
  /** Show brackets only on hover */
  showOnHover?: boolean
}

export type ButtonSize = 'small' | 'medium' | 'large' | 'fill'
export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'icon'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: ButtonSize
  variant?: ButtonVariant
  isLoading?: boolean
  iconNameLeft?: IconName
  iconNameRight?: IconName
  iconColor?: ThemeToken
  bracketFocusColor?: ThemeToken
  /** Internal flag to suppress brackets when used inside composite components */
  isDuoChild?: boolean
}

export type DuoButtonProps = {
  primaryLabel?: ReactNode
  secondaryLabel?: ReactNode
  onPrimaryActionPress?: () => void
  onSecondaryActionPress?: () => void
  buttonSize?: ButtonSize
  variant?: 'primary' | 'alert'
  hidePrimaryAction?: boolean
  hideSecondaryAction?: boolean
  primaryActionProps?: ButtonProps
  secondaryActionProps?: ButtonProps
  wrap?: boolean
  alert?: boolean
}

// Icons
const iconNames = [
  'Add',
  'ArrowDown',
  'ArrowDownSlant',
  'ArrowLeft',
  'ArrowRight',
  'ArrowTurnDownRight',
  'ArrowUpSlant',
  'Assets',
  'Browse',
  'ChevronArrowDown',
  'ChevronArrowLeft',
  'ChevronArrowRight',
  'ChevronArrowUp',
  'Close',
  'Copy',
  'CorporationFolder',
  'Edit',
  'EveNet',
  'Expand',
  'Eye',
  'Fitting',
  'Folder',
  'HideEye',
  'History',
  'ListView',
  'MoreVertical',
  'OpenWindow',
  'Refresh',
  'Settings',
  'Network',
  'Tokens',
] as const
export type IconName = (typeof iconNames)[number]

export type BaseIconProps = SVGProps<SVGSVGElement> & {
  name: IconName
  size?: 'small' | 'medium' | 'large'
  color?: string
}

export type IconWithoutNameProps = Omit<BaseIconProps, 'name'>

// main <Icon /> component type
export type IconComponent = FC<BaseIconProps> & {
  // static members: Icon.Folder, Icon.Whatever
  [K in IconName]: FC<IconWithoutNameProps>
}

export type CheckBoxProps = {
  name?: string
  value?: string
  isChecked: boolean
  text?: string
  description?: string
  focusable?: boolean
  isDisabled?: boolean
  onChange?:
    | React.Dispatch<React.SetStateAction<boolean>>
    | ((isSelected: boolean) => void)
  isIndeterminate?: boolean
  containerStyle?: React.CSSProperties
  checkBoxProps?: React.InputHTMLAttributes<HTMLInputElement>
  absolute?: boolean
  children?: React.ReactNode
}

export type InputSize = 'small' | 'base' | 'large'

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: InputSize
  label?: string
  errorText?: string
  statusText?: string
  uppercase?: boolean
  showLabel?: boolean
  height?: string
}

export type RadioButtonProps = {
  name?: string
  value?: string
  isChecked: boolean
  text?: string
  isDisabled?: boolean
  onChange: (
    idChecked: boolean,
  ) => undefined | React.Dispatch<React.SetStateAction<boolean>>
  absolute?: boolean
  containerStyle?: React.CSSProperties
  radioProps?: React.InputHTMLAttributes<HTMLInputElement>
}

export type TextProps = React.HTMLAttributes<HTMLParagraphElement> & {
  size?: 'xsmall' | 'small' | 'medium' | 'large'
  variant?:
    | 'light'
    | 'regular'
    | 'bold'
    | 'secondary'
    | 'label'
    | 'label-semi'
    | 'label-medium'
    | 'label-small'
  color?: ThemeToken
  style?: React.CSSProperties
  className?: string
  rest?: React.HTMLAttributes<HTMLParagraphElement>
  children: React.ReactNode
}

export interface HeaderMobileProps {
  address: string
  email: string
  logoSrc?: string
  identicon?: number
  /** Callback when "Transaction History" menu item is clicked */
  onTransactionsClick?: () => void
  /** Callback when "Manage Address Aliases" menu item is clicked */
  onAddressAliasesClick?: () => void
  /** Callback when "Connected Sites" menu item is clicked */
  onConnectedSitesClick?: () => void
  /** Whether push notifications are on for this device */
  notificationsEnabled?: boolean
  /** Turns push notifications on or off; the switch is hidden without it */
  onNotificationsToggle?: () => void | Promise<void>
  /** When true, show "Sign and submit test" (when callbacks provided) */
  showDevActions?: boolean
  /** Callback when "Dev mode" toggle menu item is clicked (may be async). */
  onDevModeToggle?: () => void | Promise<void>
  /** Callback when "Sign and submit test" menu item is clicked */
  onSignSubmitTxClick?: () => void
  /** Callback when "Rotate eph key" menu item is clicked (dev mode only) */
  onRotateEphKeyClick?: () => void
  /** Callback when "Faucet test SUI" menu item is clicked (dev mode only) */
  onFaucetTestSuiClick?: () => void
  /** Callback when "Localnet Settings" menu item is clicked (dev mode only) */
  onLocalnetSettingsClick?: () => void
  /** Callback when "Copy push subscription" menu item is clicked (dev mode only) */
  onCopyPushSubscriptionClick?: () => void
  /** App version shown in dev dropdown (from each app's package.json at build time) */
  version?: string
  /** Current tenant id (for Server dropdown when in dev mode) */
  currentTenantId?: string
  /** Callback when user selects a different Server (tenant) in dev mode */
  onServerChange?: (tenantId: TenantId) => void
  /** Dev-mode display: vault unlock time remaining, formatted m:ss */
  unlockRemainingLabel?: string
}

export type CornersColor =
  | 'quantum'
  | 'quantum-50'
  | 'neutral'
  | 'neutral-50'
  | 'grey'
  | 'error'
  | 'success'

export interface CornersProps {
  color?: CornersColor
  size?: number
  thickness?: number
  className?: string
  style?: CSSProperties
  /** For animated bottom corners (like dropdown expand) */
  bottomOffset?: number
  /** Transition duration for animations */
  transition?: string
}

export interface NetworkSelectorProps {
  chain: string
  className?: string
  /** Compact mode shows only a badge with short network label */
  compact?: boolean
  /** Callback when network switch starts (before re-auth) */
  onNetworkSwitchStart?: (
    previousNetwork: string,
    targetNetwork: string,
  ) => void
  /** Callback when network switch requires re-authentication */
  onRequiresReauth?: (targetNetwork: string) => void
  /** Extension-only callback for localnet setup after successful selection */
  onLocalnetSelected?: () => void | Promise<void>
}

export interface AddTokenScreenProps {
  user: User
  chain: SuiChain | null
  onSuccess: () => void
  onCancel: () => void
}

export interface SendTokenScreenProps {
  // Optional: on localnet there is no zkLogin user, only a local key address.
  // The header falls back to the active Sui address in that case.
  user?: User | null
  coinType: string
  onCancel?: () => void
}

export interface DropdownItem {
  label: string
  icon?: IconName
  onClick: () => void
  /** When true, clicking this item does not close the dropdown */
  preventCloseOnClick?: boolean
  /** When set, renders this instead of default icon + label (e.g. for a row with a toggle) */
  customContent?: ReactNode
  /** When true, renders the label in warning color (used for dev-only actions) */
  devMode?: boolean
}

export interface DropdownSelectProps {
  /** Dropdown menu items (used if children not provided) */
  items?: DropdownItem[]
  trigger: React.ReactNode
  className?: string
  /** Identicon index (0-3) for avatar display */
  identicon?: number
  /** Custom menu content (overrides items) */
  children?: React.ReactNode
  /** Controlled open state */
  isOpen?: boolean
  /** Callback when open state changes */
  onOpenChange?: (isOpen: boolean) => void
}

export interface DropdownProps {
  /** Menu content */
  children: React.ReactNode
  /** Additional class name */
  className?: string
  /** Callback when clicking outside the menu */
  onClickOutside?: () => void
  /** Ref to the trigger element (clicks on trigger won't trigger onClickOutside) */
  triggerRef?: React.RefObject<HTMLElement | null>
  /** Open menu above trigger (e.g. for extension footer) or below (default) */
  placement?: 'top' | 'bottom'
}

export type HeadingProps = React.HTMLAttributes<HTMLHeadingElement> & {
  level: 1 | 2 | 3 | 4 | 5 | 6
  variant?: 'regular' | 'bold' | 'secondary'
  color?: ThemeToken
  style?: React.CSSProperties
  className?: string
  rest?: React.HTMLAttributes<HTMLHeadingElement>
  children: React.ReactNode
}

export type NavItem = {
  name: string
  path: string
  icon: string
  label: string
}

export interface NavigationBarProps {
  items: readonly NavItem[]
  activePath?: string
}

export type ToastVariant = 'default' | 'error'

export interface ToastProps {
  title: string
  message?: string
  isVisible: boolean
  onClose: () => void
  duration?: number
  variant?: ToastVariant
}

export interface TokenRowProps {
  coinType: string
  user: User | null
  chain: SuiChain | null
  isSelected: boolean
  onSelect: () => void
  onCopyAddress: (address: string) => void
}

export interface ExtendedTokenRowProps extends TokenRowProps {
  onTransfer?: () => void
  isRefreshing?: boolean
  refreshTick?: number
  balanceAddress?: string | null
  localnetUrl?: string
}

export type LayoutVariant = 'web' | 'extension'

export interface LayoutProps {
  children: React.ReactNode
  /** Layout variant: "web" (default) for full app, "extension" for browser popup */
  variant?: LayoutVariant
  showNav?: boolean
  navItems?: NavigationBarProps['items']
  /** Extension variant: props for HeaderMobile (required when variant="extension") */
  headerProps?: HeaderMobileProps
}

/** Re-exported from utils/routes (single source of truth for route path types). */
export type { NavPath, RoutePath } from '#/utils/routes'

// Transaction History Types
export type TransactionDirection = 'sent' | 'received'

/** Single balance change within a transaction (e.g. EVE transfer or SUI gas) */
export interface TransactionBalanceChange {
  /** Formatted amount (human-readable, always non-negative; use isDebit for sign) */
  amount: string
  /** Token symbol (e.g., "SUI", "EVE") */
  tokenSymbol: string
  /** Human-readable token name from metadata (e.g. "Sui", "EVE Token") */
  tokenName?: string
  /** Full coin type identifier */
  coinType: string
  /** True when this change is a debit (e.g. gas, sent amount); used for display sign */
  isDebit?: boolean
}

export interface Transaction {
  /** Unique transaction digest */
  digest: string
  /** Unix timestamp in milliseconds */
  timestamp: number
  /** Whether user sent or received this transaction (from primary change) */
  direction: TransactionDirection
  /** Recipient if sent, sender if received */
  counterparty: string
  /** All balance changes for the user in this tx (e.g. EVE + SUI gas) */
  balanceChanges: TransactionBalanceChange[]
}

export type TransactionStatusMessage = {
  color: 'error' | 'grey-neutral'
  text: string
}

export interface TransactionsScreenProps {
  user: User
  chain: string
  onBack: () => void
}

export interface AddressAliasesScreenProps {
  user: User
  onBack: () => void
}

export interface TransactionRowProps {
  transaction: Transaction
  chain: string
  localnetUrl?: string
  senderAddress?: string
  isExpanded: boolean
  onToggle: () => void
}
