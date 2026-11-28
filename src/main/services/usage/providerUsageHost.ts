// providerUsageHost.ts — Electron-bound wiring for ProviderUsageService.
//
// The service class itself is pure (see ProviderUsageService.ts) so it can be
// unit-tested without Electron; everything that touches the OS, the secrets
// store, or the windows lives here, mirroring
// secretsHost.ts.

import { USAGE_IPC, usageLoginSetting } from '@shared/providerUsage'
import { openRouterAuthHeaders } from '../../adapters/http-agentic/providers/openrouter'
import {
  resolveOpenRouterConfig,
  resolveVercelGatewayConfig
} from '../../adapters/http-agentic/providers/resolve'
import { getSecretsService } from '../secretsHost'
import { settingsService } from '../SettingsService'
import { broadcast } from '../windowBroadcast'
import { createClaudeUsageFetcher } from './claudeUsage'
import { createCodexUsageFetcher } from './codexUsage'
import { createKiroUsageFetcher } from './kiroUsage'
import { createOpenRouterUsageFetcher } from './openrouterUsage'
import { ProviderUsageService } from './ProviderUsageService'
import type { ProviderUsageFetcher } from './types'
import { createVercelGatewayUsageFetcher } from './vercelGatewayUsage'

/**
 * Production fetcher set. Ollama is local and unmetered. Cursor and Kimi come
 * in a follow-up: Cursor's endpoint needs a live check, and Kimi isn't a
 * selectable brand yet.
 */
export function createDefaultUsageFetchers(): ProviderUsageFetcher[] {
  // Claude and Codex ask their own CLIs (WS40-13): Kleron sends no request on their logins.
  // Antigravity has no fetcher: its only usage source is `agy -p`, which Google's
  // FAQ says isn't supported inside third-party apps on consumer plans.
  return [
    createClaudeUsageFetcher(),
    createCodexUsageFetcher(),
    createKiroUsageFetcher(),
    createOpenRouterUsageFetcher({
      getBaseUrl: () => resolveOpenRouterConfig().baseUrl,
      // Attribution headers; the fetcher sets Authorization itself.
      headers: () => openRouterAuthHeaders(resolveOpenRouterConfig())
    }),
    createVercelGatewayUsageFetcher({ getBaseUrl: () => resolveVercelGatewayConfig().baseUrl })
  ]
}

let singleton: ProviderUsageService | null = null
let unsubscribeSettings: (() => void) | null = null

export function getProviderUsageService(): ProviderUsageService {
  if (singleton) return singleton
  const service = new ProviderUsageService({
    fetchers: createDefaultUsageFetchers(),
    getSecret: (key) => getSecretsService().get(key),
    publish: (snapshot) => broadcast(USAGE_IPC.update, snapshot),
    readCliLogin: (brand) => {
      const key = usageLoginSetting(brand)
      return !key || settingsService.get(key) !== false
    }
  })
  unsubscribeSettings = settingsService.onChange(() => {
    service.readCliLoginsChanged()
  })
  singleton = service
  return service
}

/** Stop the pollers at quit without constructing the service if it never ran. */
export function disposeProviderUsageService(): void {
  unsubscribeSettings?.()
  unsubscribeSettings = null
  singleton?.dispose()
  singleton = null
}
