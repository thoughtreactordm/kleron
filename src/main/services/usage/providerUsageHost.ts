// providerUsageHost.ts — Electron-bound wiring for ProviderUsageService.
//
// The service class itself is pure (see ProviderUsageService.ts) so it can be
// unit-tested without Electron; everything that touches the OS, the secrets
// store, the Antigravity server, or the windows lives here, mirroring
// secretsHost.ts.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { USAGE_IPC } from '@shared/providerUsage'
import { resolveExecutable, resolveLoginShellPATH, resolveSpawnTarget } from '../../platform'
import { AntigravityServerManager } from '../../adapters/antigravity/AntigravityServerManager'
import { openRouterAuthHeaders } from '../../adapters/http-agentic/providers/openrouter'
import {
  resolveOpenRouterConfig,
  resolveVercelGatewayConfig
} from '../../adapters/http-agentic/providers/resolve'
import { getSecretsService } from '../secretsHost'
import { broadcast } from '../windowBroadcast'
import { createAntigravityUsageFetcher } from './antigravityUsage'
import { createClaudeUsageFetcher } from './claudeUsage'
import { createCodexUsageFetcher } from './codexUsage'
import { createKiroUsageFetcher } from './kiroUsage'
import { createOpenRouterUsageFetcher } from './openrouterUsage'
import { ProviderUsageService } from './ProviderUsageService'
import type { ProviderUsageFetcher } from './types'
import { createVercelGatewayUsageFetcher } from './vercelGatewayUsage'

const execFileAsync = promisify(execFile)

/** `claude-code/<version>` from the installed CLI, probed once; falls back to a generic UA. */
function claudeUserAgentProbe(): () => Promise<string> {
  let cached: Promise<string> | null = null
  return () => {
    cached ??= (async () => {
      try {
        // Login-shell PATH so a Dock launch finds a Homebrew/npm install, and
        // resolveSpawnTarget so an npm `claude.cmd` runs without EINVAL.
        const bin = resolveExecutable('claude', { pathEnv: resolveLoginShellPATH() ?? undefined })
        if (!bin) return 'claude-code/unknown'
        const target = resolveSpawnTarget(bin, ['--version'])
        const { stdout } = await execFileAsync(target.command, target.args, {
          timeout: 8000,
          windowsHide: true
        })
        const version = stdout.trim().match(/\d+\.\d+\.\d+/)?.[0]
        return version ? `claude-code/${version}` : 'claude-code/unknown'
      } catch {
        return 'claude-code/unknown'
      }
    })()
    return cached
  }
}

/**
 * Production fetcher set. Ollama is local and unmetered. Cursor and Kimi come
 * in a follow-up: Cursor's endpoint needs a live check, and Kimi isn't a
 * selectable brand yet.
 */
export function createDefaultUsageFetchers(): ProviderUsageFetcher[] {
  return [
    createClaudeUsageFetcher({ userAgent: claudeUserAgentProbe() }),
    createCodexUsageFetcher({}),
    createAntigravityUsageFetcher({ server: AntigravityServerManager.shared() }),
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

export function getProviderUsageService(): ProviderUsageService {
  singleton ??= new ProviderUsageService({
    fetchers: createDefaultUsageFetchers(),
    getSecret: (key) => getSecretsService().get(key),
    publish: (snapshot) => broadcast(USAGE_IPC.update, snapshot)
  })
  return singleton
}

/** Stop the pollers at quit without constructing the service if it never ran. */
export function disposeProviderUsageService(): void {
  singleton?.dispose()
  singleton = null
}
