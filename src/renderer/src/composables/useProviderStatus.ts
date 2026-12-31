import type { AgentBrand } from '@shared/adapters/types'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useAntigravityModels } from './useAntigravityModels'
import { useMuseModels } from './useMuseModels'
import { useOllamaModels } from './useOllamaModels'
import { useProviderAccounts, type AccountState, type ProviderAccount } from './useProviderAccounts'
import type { StatusDotState } from './statusDot'

/** One brand's live status in Settings → Providers. */
export interface ProviderStatus {
  dot: StatusDotState
  text: string
  /** The plan, credit, reason or remedy. */
  detail: string | null
  /** The one fix, shown left of the status. */
  action?: 'Sign in' | 'Add key'
}

const ACCOUNT_STATUS: Record<AccountState, Omit<ProviderStatus, 'detail' | 'action'>> = {
  'signed-in': { dot: 'ok', text: 'Signed in' },
  'signed-out': { dot: 'attention', text: 'Signed out' },
  'no-key': { dot: 'attention', text: 'No key' },
  'not-installed': { dot: 'off', text: 'Not installed' },
  'not-running': { dot: 'idle', text: 'Not running' },
  'reading-off': { dot: 'idle', text: 'Sign-in not checked' },
  unchecked: { dot: 'busy', text: 'Checking…' },
  error: { dot: 'failed', text: "Couldn't check" }
}

function fromAccount(account: ProviderAccount): ProviderStatus {
  const byKey = account.signIn.kind === 'api-key'
  const base = ACCOUNT_STATUS[account.state]
  const status: ProviderStatus = {
    ...base,
    text: byKey && account.state === 'signed-in' ? 'Key saved' : base.text,
    detail: account.detail
  }
  if (account.state === 'no-key') status.action = 'Add key'
  if (account.state === 'signed-out') status.action = byKey ? 'Add key' : 'Sign in'
  return status
}

/**
 * Live status per brand, from the stores that already track it: the provider accounts
 * (usage snapshots + the CLI capability probe + secrets), the Antigravity catalog and the
 * Ollama detection. Reads only; nothing here starts a probe.
 */
export function useProviderStatus(): { statusFor: (brand: AgentBrand) => ProviderStatus } {
  const { accountFor } = useProviderAccounts()
  const capStore = useCapabilitiesStore()
  const agy = useAntigravityModels()
  const muse = useMuseModels()
  const ollama = useOllamaModels()

  function museStatus(): ProviderStatus {
    // The catalog read a real `muse acp` session: its health is the sign-in
    // truth. The capability probe below only covers "not loaded yet".
    const health = muse.health.value
    if (health.state === 'degraded' && health.reason === 'not-signed-in') {
      return {
        dot: 'attention',
        text: 'Signed out',
        detail: health.detail ?? 'Run `muse login`, then retry.'
      }
    }
    if (!capStore.result('cli.muse')) return { dot: 'busy', text: 'Checking…', detail: null }
    if (capStore.isAvailable('cli.muse')) {
      const version = capStore.result('cli.muse')?.version
      const count = muse.models.value.length
      return {
        dot: 'ok',
        text: 'Installed',
        detail: count
          ? `${count} model${count === 1 ? '' : 's'} offered${version ? ` — muse ${version}` : ''}, sign-in is Muse's own (\`muse login\`)`
          : version
            ? `muse ${version} — sign-in is Muse's own (\`muse login\`)`
            : null
      }
    }
    return { dot: 'off', text: 'Not installed', detail: capStore.hintFor('cli.muse') ?? null }
  }

  function cursorStatus(): ProviderStatus {
    if (!capStore.result('cli.cursor')) return { dot: 'busy', text: 'Checking…', detail: null }
    if (capStore.isAvailable('cli.cursor')) {
      const version = capStore.result('cli.cursor')?.version
      return { dot: 'ok', text: 'Installed', detail: version ? `agent ${version}` : null }
    }
    return { dot: 'off', text: 'Not installed', detail: capStore.hintFor('cli.cursor') ?? null }
  }

  function antigravityStatus(): ProviderStatus {
    if (!agy.enabled.value) {
      return { dot: 'off', text: 'Off', detail: 'Turn on Use Antigravity to chat through agy.' }
    }
    const health = agy.health.value
    if (agy.loading.value && !agy.models.value.length) {
      return { dot: 'busy', text: 'Checking…', detail: null }
    }
    if (health.state === 'degraded') {
      if (health.reason === 'not-installed') {
        return { dot: 'off', text: 'Not installed', detail: health.detail ?? null }
      }
      if (health.reason === 'not-signed-in') {
        return { dot: 'attention', text: 'Signed out', detail: health.detail ?? null }
      }
      return { dot: 'failed', text: "Couldn't reach agy", detail: health.detail ?? null }
    }
    const account = agy.account.value
    if (!account) return { dot: 'idle', text: 'Not checked yet', detail: null }
    const how =
      account.signIn === 'google'
        ? 'Google sign-in'
        : account.signIn === 'api-key'
          ? 'Gemini API key'
          : 'Vertex'
    return { dot: 'ok', text: 'Signed in', detail: account.plan ? `${how} · ${account.plan}` : how }
  }

  function ollamaStatus(): ProviderStatus {
    const s = ollama.status.value
    if (!s) return { dot: 'busy', text: 'Checking…', detail: null }
    if (s.disabled) {
      return { dot: 'off', text: 'Off', detail: 'Turn on Use local models in Local Models.' }
    }
    if (!s.installed) return { dot: 'off', text: 'Not installed', detail: null }
    if (!s.running) return { dot: 'idle', text: 'Stopped', detail: null }
    const n = ollama.installed.value.length
    const count =
      ollama.installedLoaded.value || n > 0 ? `${n} ${n === 1 ? 'model' : 'models'}` : null
    return { dot: 'ok', text: 'Running', detail: count }
  }

  function statusFor(brand: AgentBrand): ProviderStatus {
    if (brand === 'muse') return museStatus()
    if (brand === 'cursor') return cursorStatus()
    if (brand === 'antigravity') return antigravityStatus()
    if (brand === 'ollama') return ollamaStatus()
    const account = accountFor(brand)
    return account ? fromAccount(account) : { dot: 'idle', text: 'Unknown', detail: null }
  }

  return { statusFor }
}
