// providerUsageHost.ts — Electron-bound wiring for ProviderUsageService.
//
// The service class itself is pure (see ProviderUsageService.ts) so it can be
// unit-tested without Electron; everything that touches the OS, the secrets
// store, or the windows lives here, mirroring
// secretsHost.ts.

import { app } from 'electron'
import { USAGE_IPC, usageLoginSetting } from '@shared/providerUsage'
import {
  agyInstalled,
  readAgyAuthKind,
  readAntigravityEnabled
} from '../../adapters/antigravity/agyApiAuth'
import { openRouterAuthHeaders } from '../../adapters/http-agentic/providers/openrouter'
import {
  resolveOpenRouterConfig,
  resolveVercelGatewayConfig
} from '../../adapters/http-agentic/providers/resolve'
import { getSecretsService } from '../secretsHost'
import { settingsService } from '../SettingsService'
import { broadcast } from '../windowBroadcast'
import { createAntigravityUsageFetcher } from './antigravityUsage'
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
  // An honest UA, not the CLI's (WS38-5). Anthropic's usage endpoint accepts it;
  // if chatgpt.com ever refuses it, Codex falls back to its session logs.
  const userAgent = `Kleron/${app.getVersion()}`
  return [
    createClaudeUsageFetcher({ userAgent }),
    createCodexUsageFetcher({ userAgent }),
    createAntigravityUsageFetcher({
      // Cheapest check first: the PATH probe is a filesystem walk.
      gate: () =>
        !readAntigravityEnabled() ? 'off' : !agyInstalled() ? 'not-installed' : readAgyAuthKind()
    }),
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
  // Antigravity's gate reads the opt-in and the sign-in: a change to either
  // makes the cached snapshot (off, a key's "no plan", a Google plan) wrong.
  const agyGateKey = (s: ReturnType<typeof settingsService.getAll>): string =>
    `${s['antigravity.enabled']}|${s['antigravity.apiAuth']}`
  let agyGate = agyGateKey(settingsService.getAll())
  unsubscribeSettings = settingsService.onChange((settings) => {
    service.readCliLoginsChanged()
    const next = agyGateKey(settings)
    if (next === agyGate) return
    agyGate = next
    // Nothing cached means nothing stale: the next ask fetches anyway.
    if (!service.getAll().some((s) => s.brand === 'antigravity')) return
    service.refetch('antigravity').catch((err: unknown) => {
      console.warn('[usage] antigravity refetch after a sign-in change failed:', err)
    })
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
