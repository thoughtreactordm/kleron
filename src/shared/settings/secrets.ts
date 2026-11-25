// ---------------------------------------------------------------------------
// Secret settings keys — API keys stored via SecretsService (safeStorage).
// The renderer never receives plaintext: settings:get / getAll / changed
// redact these to ''. Main-process consumers decrypt through SecretsService.
// ---------------------------------------------------------------------------

export const SECRET_SETTING_KEYS = [
  'openrouter.apiKey',
  'anthropic.apiKey',
  'vercelGateway.apiKey',
  'typesafe.apiKey',
  'kimi.apiKey',
  'familiar.githubToken',
  'notifications.ntfy.server',
  'notifications.ntfy.topic',
  'notifications.ntfy.token',
  'familiar.connector.discord.token',
  'familiar.connector.telegram.token'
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

/**
 * A value SecretsService wrote (`enc:v1:` / `plain:v1:`), recognised by its
 * prefix — so a secret survives, and stays redacted, even in a build that
 * doesn't know its key (e.g. an older branch sharing the same settings.json).
 */
export function isStoredSecretValue(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    (value.startsWith(SECRET_ENC_PREFIX) || value.startsWith(SECRET_PLAIN_PREFIX))
  )
}

/** A non-ciphertext stored value's plaintext: the `plain:v1:` fallback, or a legacy bare value. */
export function plainSecretValue(stored: string): string {
  return stored.startsWith(SECRET_PLAIN_PREFIX) ? stored.slice(SECRET_PLAIN_PREFIX.length) : stored
}

export function isSecretSettingKey(key: string): key is SecretSettingKey {
  return (SECRET_SETTING_KEYS as readonly string[]).includes(key)
}

/**
 * Clone a settings snapshot with secret values blanked for renderer / logs:
 * every known secret key, plus any stored secret value under a key this build
 * doesn't know.
 */
export function redactSecrets<T extends Record<string, unknown>>(settings: T): T {
  const out = { ...settings } as Record<string, unknown>
  for (const key of SECRET_SETTING_KEYS) {
    if (key in out) out[key] = ''
  }
  for (const [key, value] of Object.entries(out)) {
    if (isStoredSecretValue(value)) out[key] = ''
  }
  return out as T
}
