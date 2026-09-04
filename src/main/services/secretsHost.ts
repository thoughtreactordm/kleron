// =============================================================================
// Production SecretsService singleton.
// =============================================================================
// Static-import SettingsService here and inject it. SecretsService itself must
// stay electron-free for vitest, and a lazy require() fallback cannot cover
// that: electron-vite bundles main into `out/main/index.js`, where a relative
// require('./SettingsService') has nothing to resolve against.
// =============================================================================

import { settingsService } from './SettingsService'
import { SecretsService } from './SecretsService'

let singleton: SecretsService | undefined

/** Main-process singleton — constructed after SettingsService is in the bundle. */
export function getSecretsService(): SecretsService {
  singleton ??= new SecretsService({ settings: settingsService })
  return singleton
}
