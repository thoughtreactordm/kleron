// =============================================================================
// Production SecretsService singleton.
// =============================================================================
// Static-import SettingsService here and inject it. SecretsService itself must
// stay electron-free for vitest, and a lazy require() fallback cannot cover
// that: electron-vite bundles main into `out/main/index.js`, where a relative
// require('./SettingsService') has nothing to resolve against.
// =============================================================================

import { app } from 'electron'
import { settingsService } from './SettingsService'
import { SecretsService } from './SecretsService'
import type { SecretSettingKey } from '../../shared/settings/secrets'

let singleton: SecretsService | undefined

let ready: Promise<void> | undefined

/**
 * Main-process singleton — constructed after SettingsService is in the bundle.
 * A reader that can run at boot awaits {@link secretsReady} before `get()`.
 */
export function getSecretsService(): SecretsService {
  singleton ??= new SecretsService({ settings: settingsService, strict: !app.isPackaged })
  return singleton
}

/**
 * Start decrypting every stored secret into SecretsService's cache (once),
 * then keep it in step with settings.json edits. Boot does not await this:
 * a slow Linux keyring must never hold up first paint (WS48-2, D7).
 */
export function initSecretsService(): Promise<void> {
  ready ??= (async () => {
    const secrets = getSecretsService()
    try {
      await secrets.init()
    } catch (err) {
      // Readers still go ahead: a key that won't decrypt reads as unset, which they report.
      console.error('[secrets] decrypting stored secrets failed:', err)
    }
    settingsService.onChange(() => {
      void secrets.refresh()
    })
  })()
  return ready
}

/**
 * Resolves once stored secrets are decrypted. Every secret reader that can run
 * before that (an IPC handler, a chat or delegate start, the squad) awaits it.
 */
export function secretsReady(): Promise<void> {
  return initSecretsService()
}

type SecretChangeListener = (key: SecretSettingKey) => void

const secretListeners = new Set<SecretChangeListener>()

/**
 * Hear about a secret saved or cleared from Settings (a chat app token, say),
 * so its owner can reconnect without the IPC layer knowing about it. Returns
 * the unsubscribe.
 */
export function onSecretChanged(listener: SecretChangeListener): () => void {
  secretListeners.add(listener)
  return () => secretListeners.delete(listener)
}

/** Tell every listener a secret changed. One listener's throw doesn't stop the rest. */
export function notifySecretChanged(key: SecretSettingKey): void {
  for (const listener of secretListeners) {
    try {
      listener(key)
    } catch (err) {
      console.warn('[secrets] a secret-change listener failed:', err)
    }
  }
}
