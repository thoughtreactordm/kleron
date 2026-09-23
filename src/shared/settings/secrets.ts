// ---------------------------------------------------------------------------
// Secret settings keys — API keys stored via SecretsService (safeStorage).
// The renderer never receives plaintext: settings:get / getAll / changed
// redact these to ''. Main-process consumers decrypt through SecretsService.
// ---------------------------------------------------------------------------

export const SECRET_SETTING_KEYS = [
  'openrouter.apiKey',
  'vercelGateway.apiKey',
  'typesafe.apiKey',
  'kimi.apiKey'
] as const

export type SecretSettingKey = (typeof SECRET_SETTING_KEYS)[number]

/** Ciphertext prefix written to settings.json when OS encryption is available. */
export const SECRET_ENC_PREFIX = 'enc:v1:'

/** Prefix when falling back to plaintext (Linux without a keyring). */
export const SECRET_PLAIN_PREFIX = 'plain:v1:'

export interface SecretsStatus {
  encryptionAvailable: boolean
  plaintextFallbackAllowed: boolean
  /** True when a save would persist plaintext (no OS encryption + fallback on). */
  usingPlaintextFallback: boolean
  configured: Record<SecretSettingKey, boolean>
}

export function isSecretSettingKey(key: string): key is SecretSettingKey {
  return (SECRET_SETTING_KEYS as readonly string[]).includes(key)
}

/** Clone a settings snapshot with secret values blanked for renderer / logs. */
export function redactSecrets<T extends Record<string, unknown>>(settings: T): T {
  const out = { ...settings }
  for (const key of SECRET_SETTING_KEYS) {
    if (key in out) (out as Record<string, unknown>)[key] = ''
  }
  return out
}
