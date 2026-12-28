// Barrel that preserves the historical `@shared/settings/schema` import surface (types, defaults,
// metadata) after the split into sibling files.

export * from './types'
export { SETTINGS_DEFAULTS } from './defaults'
export { SETTINGS_METADATA } from './metadata'
export * from './agentAccess'
export * from './controls'
export * from './modes'
export {
  SECRET_SETTING_KEYS,
  SECRET_ENC_PREFIX,
  SECRET_PLAIN_PREFIX,
  isSecretSettingKey,
  redactSecrets,
  restoreRedactedSecrets,
  type SecretSettingKey,
  type SecretsStatus
} from './secrets'
