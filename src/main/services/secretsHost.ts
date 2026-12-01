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

/**
 * Main-process singleton — constructed after SettingsService is in the bundle.
 * `initSecretsService()` must resolve before anything reads a secret.
 */
export function getSecretsService(): SecretsService {
  singleton ??= new SecretsService({ settings: settingsService, strict: !app.isPackaged })
  return singleton
}

/**
 * Decrypt every stored secret into SecretsService's cache, then keep it in
 * step with settings.json edits. Await in app.whenReady() before any reader.
 */
export async function initSecretsService(): Promise<void> {
  const secrets = getSecretsService()
  await secrets.init()
  settingsService.onChange(() => {
    void secrets.refresh()
  })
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
