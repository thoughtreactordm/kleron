// The production SecretsService singleton. SettingsService must be a static import: main is
// bundled into one file, where a relative require() resolves to nothing.
import { app } from 'electron'
import { settingsService } from './SettingsService'
import { SecretsService } from './SecretsService'
import { recordDiagnostic } from '../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import type { SecretSettingKey } from '../../shared/settings/secrets'

let singleton: SecretsService | undefined

let ready: Promise<void> | undefined

export function getSecretsService(): SecretsService {
  singleton ??= new SecretsService({ settings: settingsService, strict: !app.isPackaged })
  return singleton
}

/**
 * Start decrypting every stored secret into SecretsService's cache (once), then keep it in step
 * with settings.json edits. Boot does not await this: a slow Linux keyring must never hold up
 * first paint.
 */
export function initSecretsService(): Promise<void> {
  ready ??= (async () => {
    const secrets = getSecretsService()
    try {
      await secrets.init()
    } catch (err) {
      // Readers still go ahead: a key that won't decrypt reads as unset, which they report.
      recordDiagnostic({
        level: 'error',
        tag: 'secrets:init-failed',
        msg: 'decrypting stored secrets failed; affected keys read as unset',
        data: { error: serializeError(err) }
      })
    }
    settingsService.onChange(() => {
      void secrets.refresh()
    })
  })()
  return ready
}

/**
 * Resolves once stored secrets are decrypted. Every secret reader that can run before that (an
 * IPC handler, a chat or delegate start, the squad) awaits it.
 */
export function secretsReady(): Promise<void> {
  return initSecretsService()
}

type SecretChangeListener = (key: SecretSettingKey) => void

const secretListeners = new Set<SecretChangeListener>()

export function onSecretChanged(listener: SecretChangeListener): () => void {
  secretListeners.add(listener)
  return () => secretListeners.delete(listener)
}

export function notifySecretChanged(key: SecretSettingKey): void {
  for (const listener of secretListeners) {
    try {
      listener(key)
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'secrets:listener-failed',
        msg: 'a secret-change listener failed',
        data: { key, error: serializeError(err) }
      })
    }
  }
}
