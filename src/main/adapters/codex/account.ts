import { getProviderUsageService } from '../../services/usage/providerUsageHost'
import { settingsService } from '../../services/SettingsService'
import { record } from './activity'
import type { AppServerRpc } from './appServerRpc'
import { accountSnapshot } from './telemetry'

// Account notifications have no thread or turn identity and can arrive while idle.
export function watchAccount(
  rpc: Pick<AppServerRpc, 'request'>,
  closed: () => boolean
): (method: string, data: Record<string, unknown>) => void {
  let auth: string | null = null
  let plan: unknown
  let revision = 0
  const enabled = (): boolean => !closed() && settingsService.get('usage.readLogin.codex')
  function publish(limits?: unknown): void {
    if (enabled()) getProviderUsageService().acceptCodexAccount(accountSnapshot(auth, limits, plan))
  }
  async function read(): Promise<void> {
    const start = revision
    try {
      const result = record(await rpc.request('account/read', { refreshToken: false }))
      if (!enabled() || revision !== start) return
      const account = record(result.account)
      if (result.account !== null && typeof account.type !== 'string') return
      auth = typeof account.type === 'string' ? account.type : null
      plan = account.planType
      if (auth !== 'chatgpt') return publish()
      const limits = record(await rpc.request('account/rateLimits/read', {}))
      if (start === revision) publish(limits.rateLimits)
    } catch {
      // Optional account methods may be unavailable. The existing CLI poller remains active.
    }
  }
  if (enabled()) void read()
  return (method, data) => {
    if (!enabled()) return
    if (
      method === 'account/updated' &&
      (data.authMode === null || typeof data.authMode === 'string')
    ) {
      revision++
      auth = data.authMode
      plan = data.planType
      publish()
      if (auth) void read()
    } else if (method === 'account/rateLimits/updated' && auth && data.rateLimits) {
      const id = record(data.rateLimits).limitId
      if (id && id !== 'codex') return
      revision++
      publish(data.rateLimits)
    }
  }
}
