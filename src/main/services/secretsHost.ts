// =============================================================================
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

export function initSecretsService(): Promise<void> {
  ready ??= (async () => {
    const secrets = getSecretsService()
    try {
      await secrets.init()
    } catch (err) {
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
