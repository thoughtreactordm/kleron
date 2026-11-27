// serverConfig.ts — the Kleron-settings application `AntigravitySession`,
// the delegate runner, and the model-catalog IPC handler all need before touching
// the shared `AntigravityServerManager` singleton. Extracted out of
// `AntigravitySession.applyServerConfig()` (session.ts, private method) so a
// caller with no session instance gets the same `antigravity.overrideIdeVersion`
// wiring instead of running the manager on its bare hardcoded default.

import { settingsService } from '../../services/SettingsService'
import type { AntigravityServerManager } from './AntigravityServerManager'

/**
 * Apply Kleron settings to the (singleton) server manager. Reads
 * `antigravity.enabled` and `antigravity.overrideIdeVersion` from settings and configures the server with
 * it (or undefined when unset). Safe to call repeatedly across sessions,
 * delegate runs, or catalog queries: `configure()` is idempotent, and early
 * calls where settings aren't ready fall back to the server manager's default.
 */
export function applyAntigravityServerConfig(server: AntigravityServerManager): void {
  try {
    const overrideIdeVersion = settingsService.get('antigravity.overrideIdeVersion')
    const enabled = settingsService.get('antigravity.enabled')
    server.configure({
      overrideIdeVersion: overrideIdeVersion || undefined,
      // Only a real boolean gates: a stubbed settings read leaves it alone.
      enabled: typeof enabled === 'boolean' ? enabled : undefined
    })
  } catch {
    // Settings not ready yet (e.g. a very early call in tests) — the server
    // manager's hardcoded default still works, just without the override.
  }
}
