// SecretsService — encrypt provider API keys at rest via Electron safeStorage.
// Ciphertext (or a prefixed plaintext fallback) lives in settings.json under
// the schema keys; the renderer never sees plaintext. See [[kra-runtime-design]] Q7.
//
// Electron-free — settings (and crypto, in tests) are injected. Production
// wiring lives in `secretsHost.ts`; a lazy `require('./SettingsService')` is
// NOT an option, since relative requires do not survive the bundle into
// `out/main/index.js`.

import {
  SECRET_ENC_PREFIX,
  SECRET_PLAIN_PREFIX,
  SECRET_SETTING_KEYS,
  isSecretSettingKey,
  type SecretSettingKey,
  type SecretsStatus
} from '../../shared/settings/secrets'
import type { SettingsSchema } from '../../shared/settings/types'

/** Injected so unit tests don't load Electron. */
export interface SecretCrypto {
  isAvailable(): boolean
  encrypt(plaintext: string): Buffer
  decrypt(ciphertext: Buffer): string
}

export interface SecretSettingsStore {
  get<K extends keyof SettingsSchema>(key: K): SettingsSchema[K]
  set<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): void
  reset<K extends keyof SettingsSchema>(key: K): void
}

function electronCrypto(): SecretCrypto {
  // Lazy require keeps this module importable in vitest when a mock is injected.
  // `electron` is an external runtime module, so this survives the asar bundle
  // (unlike a relative require of a source file, which does not — see secretsHost).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { safeStorage } = require('electron') as typeof import('electron')
  return {
    isAvailable: () => {
      try {
        return safeStorage.isEncryptionAvailable()
      } catch {
        return false
      }
    },
    encrypt: (plaintext) => safeStorage.encryptString(plaintext),
    decrypt: (ciphertext) => safeStorage.decryptString(ciphertext)
  }
}

export class SecretsService {
  private readonly crypto: SecretCrypto
  private readonly settings: SecretSettingsStore

  constructor(opts: { crypto?: SecretCrypto; settings: SecretSettingsStore }) {
    this.crypto = opts.crypto ?? electronCrypto()
    this.settings = opts.settings
  }

  isEncryptionAvailable(): boolean {
    return this.crypto.isAvailable()
  }

  status(): SecretsStatus {
    const encryptionAvailable = this.isEncryptionAvailable()
    const plaintextFallbackAllowed = this.settings.get('secrets.allowPlaintextFallback')
    return {
      encryptionAvailable,
      plaintextFallbackAllowed,
      usingPlaintextFallback: !encryptionAvailable && plaintextFallbackAllowed,
      configured: Object.fromEntries(
        SECRET_SETTING_KEYS.map((key) => [key, this.isConfigured(key)])
      ) as Record<SecretSettingKey, boolean>
    }
  }

  isConfigured(key: SecretSettingKey): boolean {
    return this.stored(key).length > 0
  }

  /**
   * Decrypt a stored secret for main-process consumers (HTTP adapters).
   * Returns '' when unset. Never logs the value.
   */
  get(key: SecretSettingKey): string {
    const stored = this.stored(key)
    if (!stored) return ''
    try {
      return this.decode(stored)
    } catch (err) {
      console.warn(`[SecretsService] failed to decode ${key}: ${errorMessage(err)}`)
      return ''
    }
  }

  /**
   * Encrypt and persist. Empty / whitespace-only values clear the key.
   * Throws if OS encryption is unavailable and plaintext fallback is off.
   */
  set(key: SecretSettingKey, plaintext: string): void {
    const value = plaintext.trim()
    if (!value) {
      this.clear(key)
      return
    }
    const encoded = this.encode(value)
    this.settings.set(key, encoded)
    console.log(`[SecretsService] set ${key} (${this.storageKind(encoded)})`)
  }

  /**
   * Re-encrypt secrets saved as plaintext while OS encryption was unavailable.
   * Run at startup; a no-op until a keyring is reachable. Returns the keys moved.
   */
  encryptPlaintextSecrets(): SecretSettingKey[] {
    if (!this.isEncryptionAvailable()) return []
    const moved: SecretSettingKey[] = []
    for (const key of SECRET_SETTING_KEYS) {
      const stored = this.stored(key)
      if (!stored || stored.startsWith(SECRET_ENC_PREFIX)) continue
      try {
        this.set(key, this.decode(stored))
        moved.push(key)
      } catch (err) {
        console.warn(`[SecretsService] failed to encrypt ${key}: ${errorMessage(err)}`)
      }
    }
    return moved
  }

  clear(key: SecretSettingKey): void {
    this.settings.reset(key)
    console.log(`[SecretsService] cleared ${key}`)
  }

  private stored(key: SecretSettingKey): string {
    const raw = this.settings.get(key)
    return typeof raw === 'string' ? raw : ''
  }

  private encode(plaintext: string): string {
    if (this.isEncryptionAvailable()) {
      const buf = this.crypto.encrypt(plaintext)
      return SECRET_ENC_PREFIX + buf.toString('base64')
    }
    if (!this.settings.get('secrets.allowPlaintextFallback')) {
      throw new Error(
        'OS encryption is unavailable and plaintext fallback is disabled. Enable the fallback in Settings or set up a system keyring.'
      )
    }
    return SECRET_PLAIN_PREFIX + plaintext
  }

  private decode(stored: string): string {
    if (stored.startsWith(SECRET_ENC_PREFIX)) {
      const b64 = stored.slice(SECRET_ENC_PREFIX.length)
      return this.crypto.decrypt(Buffer.from(b64, 'base64'))
    }
    if (stored.startsWith(SECRET_PLAIN_PREFIX)) {
      return stored.slice(SECRET_PLAIN_PREFIX.length)
    }
    // Legacy / hand-edited settings.json: treat as plaintext.
    return stored
  }

  private storageKind(stored: string): 'encrypted' | 'plaintext' {
    return stored.startsWith(SECRET_ENC_PREFIX) ? 'encrypted' : 'plaintext'
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function assertSecretKey(key: string): SecretSettingKey {
  if (!isSecretSettingKey(key)) {
    throw new Error(`not a secret settings key: ${key}`)
  }
  return key
}
