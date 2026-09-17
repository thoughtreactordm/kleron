// serverConfig.ts — the Kleron-settings application `AntigravitySession` and
// the delegate runner both need before touching the shared
// `AntigravityServerManager` singleton. Extracted out of
// `AntigravitySession.applyServerConfig()` (session.ts, private method) so a
// caller with no session instance — today: `runAntigravityDelegate` in
// `services/delegate/runners.ts` — gets the same `antigravity.overrideIdeVersion`
// wiring instead of running the manager on its bare hardcoded default.
// `session.ts` itself still has its own copy for now; a follow-up switches it
// to call this helper instead (tracked separately — not done here).

import { settingsService } from '../../services/SettingsService'
import type { AntigravityServerManager } from './AntigravityServerManager'

/**
 * Apply Kleron settings to the (singleton) server manager. Safe to call on
 * every run: `configure()` itself tolerates repeat calls (its own docstring
 * calls it idempotent), so this carries no "already configured" flag of its
 * own — unlike `AntigravitySession`, which additionally caches a
 * `configured` boolean to skip the settings read on every turn of a
 * long-lived session. A one-shot delegate run has no such hot path to guard.
 */
export function applyAntigravityServerConfig(server: AntigravityServerManager): void {
  try {
    const overrideIdeVersion = settingsService.get('antigravity.overrideIdeVersion')
    server.configure({ overrideIdeVersion: overrideIdeVersion || undefined })
  } catch {
    // Settings not ready yet (e.g. a very early call in tests) — the server
    // manager's hardcoded default still works, just without the override.
  }
}
