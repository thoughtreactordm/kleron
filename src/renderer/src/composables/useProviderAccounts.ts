import { computed, watch, type ComputedRef } from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import { agentBrandIcon, agentBrandLabel } from '@shared/agentBrands'
import { BRAND_CAPABILITY } from '@shared/capabilities'
import { PROVIDER_SIGN_IN, type ProviderSignIn } from '@shared/providerUsage'
import { useAppStore } from '@renderer/stores/app'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useUsageStore } from '@renderer/stores/usage'
import { notifyError } from '@renderer/utils/notifyError'
import { openSettingsAt } from './openSettingsAt'
import { useAntigravityModels } from './useAntigravityModels'
import { useSecretsStatus } from './useSecretsStatus'

/**
 * - `signed-out`: the only state that asks for attention (bottom bar, toast).
 * - `not-installed` / `no-key`: the brand isn't set up here, so it never nags.
 * - `reading-off`: the brand's plan-usage switch (`USAGE_LOGIN_SETTING`) is off, so Kleron doesn't look.
 * - `unchecked`: nothing fetched yet; brands are checked lazily (first turn,
 *   the Providers tab, or the cheap startup credential-file check).
 */
export type AccountState =
  | 'signed-in'
  | 'signed-out'
  | 'not-installed'
  | 'no-key'
  | 'not-running'
  | 'reading-off'
  | 'unchecked'
  | 'error'

export interface ProviderAccount {
  brand: AgentBrand
  label: string
  icon: string
  state: AccountState
  /** Plan name when signed in, otherwise the reason or remedy. */
  detail: string | null
  signIn: ProviderSignIn
}

/** Why a brand reads as `reading-off`, and where to turn it back on. */
export const READING_OFF_DETAIL =
  "Plan usage is off for this account, so Kleron doesn't read its login (Settings → Providers)."

/** Brands with a sign-in remedy, in display order. */
export const ACCOUNT_BRANDS = Object.keys(PROVIDER_SIGN_IN) as AgentBrand[]

/**
 * Account-level sign-in state per agent brand, derived from the provider usage
 * snapshots (which already detect sign-out), the CLI capability probe, and the
 * secrets status, plus the sign-in shortcuts. Stateless: every caller reads
 * the same stores.
 */
export function useProviderAccounts(): {
  accounts: ComputedRef<ProviderAccount[]>
  signedOut: ComputedRef<ProviderAccount[]>
  accountFor: (brand: AgentBrand) => ProviderAccount | null
  signIn: (brand: AgentBrand) => Promise<void>
  recheck: (brand: AgentBrand) => Promise<void>
} {
  const usageStore = useUsageStore()
  const capStore = useCapabilitiesStore()
  const secrets = useSecretsStatus()
  const settingsStore = useSettingsStore()
  const antigravity = useAntigravityModels()
  // Filesystem-only probe in main, shared and run once; a no-op while the opt-in is off.
  void antigravity.checkInstalled()

  function accountFor(brand: AgentBrand): ProviderAccount | null {
    const signIn = PROVIDER_SIGN_IN[brand]
    if (!signIn) return null
    const base = {
      brand,
      label: agentBrandLabel(brand),
      icon: agentBrandIcon(brand) ?? 'i-lucide-bot',
      signIn
    }
    const capId = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
    // isAvailable honours the gating escape hatch for CLIs on a nonstandard PATH.
    if (capId && !capStore.isAvailable(capId)) {
      return { ...base, state: 'not-installed', detail: capStore.hintFor(capId) }
    }
    // Antigravity sits behind its opt-in, and `installed` stays false while it's off.
    if (brand === 'antigravity' && !antigravity.installed.value) {
      return {
        ...base,
        state: 'not-installed',
        detail: settingsStore.get('antigravity.enabled')
          ? 'Requires the Antigravity CLI (`agy`) on your PATH.'
          : 'Turned off in Settings → Providers → Antigravity.'
      }
    }
    if (signIn.kind === 'api-key' && secrets.value?.configured[signIn.secret] === false) {
      return { ...base, state: 'no-key', detail: 'No API key set.' }
    }
    const snap = usageStore.providerByBrand[brand]
    if (!snap) return { ...base, state: 'unchecked', detail: null }
    if (snap.readingOff) {
      return { ...base, state: 'reading-off', detail: READING_OFF_DETAIL }
    }
    if (snap.signedOut) return { ...base, state: 'signed-out', detail: snap.error }
    if (snap.notStarted) {
      return {
        ...base,
        state: 'not-running',
        detail: snap.error
      }
    }
    if (snap.available) return { ...base, state: 'signed-in', detail: snap.planName }
    return { ...base, state: 'error', detail: snap.error }
  }

  const accounts = computed(() =>
    ACCOUNT_BRANDS.map(accountFor).filter((a): a is ProviderAccount => a !== null)
  )
  const signedOut = computed(() => accounts.value.filter((a) => a.state === 'signed-out'))

  async function recheck(brand: AgentBrand): Promise<void> {
    try {
      await usageStore.refreshProvider(brand)
    } catch (err) {
      notifyError({
        title: `Couldn't check your ${agentBrandLabel(brand)} sign-in`,
        error: err,
        actions: [{ label: 'Retry', onClick: () => void recheck(brand) }]
      })
    }
  }

  /**
   * Run the brand's own login command in a Kleron terminal, then re-check once
   * it exits (or its tab is closed) and say whether it worked. Without an open
   * project there is no terminal panel, so the command goes to the clipboard.
   */
  function runLogin(brand: AgentBrand, command: string): void {
    const label = agentBrandLabel(brand)
    if (!useAppStore().currentProject) {
      navigator.clipboard
        .writeText(command)
        .then(() =>
          useToast().add({
            title: `Copied \`${command}\``,
            description: `Run it in a terminal to sign in to ${label}, then re-check.`,
            icon: 'i-lucide-clipboard-check'
          })
        )
        .catch((err: unknown) =>
          notifyError({
            title: `Couldn't copy the ${label} sign-in command`,
            error: err,
            description: `Run \`${command}\` in a terminal to sign in.`
          })
        )
      return
    }
    const terminalStore = useTerminalStore()
    const tabId = terminalStore.openTab({ cwd: terminalStore.resolveNewTerminalCwd(), command })
    useLayoutStore().ensurePanel(terminalStore.activeGroupId ?? 'terminal')
    const stop = watch(
      () => terminalStore.allTabs.find((t) => t.id === tabId)?.status ?? 'exited',
      async (status) => {
        if (status !== 'exited') return
        stop()
        await recheck(brand)
        if (accountFor(brand)?.state === 'signed-in') {
          useToast().add({
            title: `Signed in to ${label}`,
            color: 'success',
            icon: 'i-lucide-circle-check'
          })
        } else if (accountFor(brand)?.state === 'signed-out') {
          notifyError({
            title: `Still signed out of ${label}`,
            description: `\`${command}\` finished without a login. Check the terminal output, then try again.`,
            actions: [{ label: 'Try again', onClick: () => runLogin(brand, command) }]
          })
        }
      }
    )
  }

  async function signIn(brand: AgentBrand): Promise<void> {
    const remedy = PROVIDER_SIGN_IN[brand]
    if (!remedy) return
    if (remedy.kind === 'cli') runLogin(brand, remedy.command)
    else if (remedy.kind === 'api-key') {
      openSettingsAt({ section: 'providers', item: brand, key: remedy.secret })
    } else await recheck(brand)
  }

  return { accounts, signedOut, accountFor, signIn, recheck }
}

/**
 * One toast per brand when it turns up signed out (at startup or mid-session),
 * with a Sign in action. A brand that signs back in can alert again later.
 * Call once, from App.vue.
 */
export function useSignInAlerts(): void {
  const { signedOut, signIn } = useProviderAccounts()
  const capStore = useCapabilitiesStore()
  const alerted = new Set<AgentBrand>()
  watch(
    // Wait for the CLI probe: until it lands an uninstalled CLI reads as installed.
    () => (capStore.hydrated ? signedOut.value : []),
    (accounts) => {
      const now = new Set(accounts.map((a) => a.brand))
      for (const brand of alerted) if (!now.has(brand)) alerted.delete(brand)
      for (const account of accounts) {
        if (alerted.has(account.brand)) continue
        alerted.add(account.brand)
        useToast().add({
          title: `Signed out of ${account.label}`,
          description: account.detail ?? undefined,
          color: 'warning',
          icon: 'i-lucide-log-in',
          actions: [
            {
              label: account.signIn.kind === 'api-key' ? 'Add key' : 'Sign in',
              icon: 'i-lucide-log-in',
              onClick: () => void signIn(account.brand)
            }
          ]
        })
      }
    },
    { immediate: true }
  )
}
