// SecretsService — encrypt provider API keys at rest via Electron safeStorage.
// Ciphertext (or a prefixed plaintext fallback) lives in settings.json under
// the schema keys; the renderer never sees plaintext. See [[kra-runtime-design]] Q7.
//
// Electron-free — settings (and crypto, in tests) are injected. Production
// wiring lives in `secretsHost.ts`; a lazy `require('./SettingsService')` is
// NOT an option, since relative requires do not survive the bundle into
// `out/main/index.js`.

import { isLinux } from '@shared/platform'
import {
  SECRET_ENC_PREFIX,
  SECRET_PLAIN_PREFIX,
  SECRET_SETTING_KEYS,
  isSecretSettingKey,
  plainSecretValue,
  type SecretSettingKey,
  type SecretsStatus
} from '../../shared/settings/secrets'
import type { SettingsSchema } from '../../shared/settings/types'

/** Injected so unit tests don't load Electron. Mirrors safeStorage's async API. */
export interface SecretCrypto {
  isAvailable(): Promise<boolean>
  encrypt(plaintext: string): Promise<Buffer>
  /** `shouldReEncrypt`: the OS key rotated; persist a fresh ciphertext. */
  decrypt(ciphertext: Buffer): Promise<{ plaintext: string; shouldReEncrypt: boolean }>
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
    isAvailable: async () => {
      try {
        if (!(await safeStorage.isAsyncEncryptionAvailable())) return false
        if (!isLinux()) return true
        // With no reachable keyring the async API still reports available but
        // encrypts under Chromium's hardcoded Linux key (`v10`), where the sync
        // API reported unavailable. Only `v11` is keyring-backed; treat anything
        // else as unavailable so the plaintext-fallback status stays honest.
        // getSelectedStorageBackend() can't tell: it reflects the sync backend.
        const probe = await safeStorage.encryptStringAsync('kleron-probe')
        return probe.subarray(0, 3).toString('latin1') === 'v11'
      } catch {
        // keyring probe threw: report encryption unavailable so the plaintext fallback applies
        return false
      }
    },
    encrypt: (plaintext) => safeStorage.encryptStringAsync(plaintext),
    decrypt: async (ciphertext) => {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(ciphertext)
      return { plaintext: result, shouldReEncrypt }
    }
  }
}

interface CachedSecret {
  /** The settings.json value this plaintext was decrypted from. */
  stored: string
  plaintext: string
}

/**
 * Secrets at rest go through safeStorage's async API (Electron 46 drops the
 * sync one), but reads stay synchronous: `init()` decrypts every stored secret
 * once at boot into an in-memory cache, and `get()` serves from it.
 *
 * Trade-off: the cache holds plaintext in main-process memory for the app's
 * lifetime. That matches practice before the cache — every consumer decrypted
 * on demand and kept the key in its own clients and closures — and the renderer
 * still never receives plaintext.
 *
 * Each cache entry remembers the ciphertext it came from, so a hand edit to
 * settings.json can't serve a stale key: a mismatch is a miss, and `refresh()`
 * (run by secretsHost on every settings change) decrypts the new value.
 */
export class SecretsService {
  private readonly crypto: SecretCrypto
  private readonly settings: SecretSettingsStore
  private readonly strict: boolean
  private readonly cache = new Map<SecretSettingKey, CachedSecret>()
  private available = false
  private initialized = false
  private loading: Promise<void> = Promise.resolve()

  /**
   * `strict`: throw when a secret is read before `init()` resolves (dev).
   * Otherwise the misuse is logged, which the main console tee records.
   */
  constructor(opts: { crypto?: SecretCrypto; settings: SecretSettingsStore; strict?: boolean }) {
    this.crypto = opts.crypto ?? electronCrypto()
    this.settings = opts.settings
    this.strict = opts.strict ?? false
  }

  /** Check OS encryption and decrypt every stored secret. Await before any `get()`. */
  async init(): Promise<void> {
    await this.refresh()
    this.initialized = true
  }

  /**
   * Re-check OS encryption and decrypt any stored secret the cache doesn't
   * match. Serialised, so overlapping calls never race each other.
   */
  refresh(): Promise<void> {
    this.loading = this.loading.then(() => this.load())
    return this.loading
  }

  isEncryptionAvailable(): boolean {
    return this.available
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
   * A stored secret's plaintext for main-process consumers (HTTP adapters).
   * Returns '' when unset or not yet decrypted. Never logs the value.
   */
  get(key: SecretSettingKey): string {
    if (!this.initialized) {
      const message = `[SecretsService] get(${key}) before init() resolved`
      if (this.strict) throw new Error(message)
      console.error(message)
    }
    const stored = this.stored(key)
    if (!stored) return ''
    if (!stored.startsWith(SECRET_ENC_PREFIX)) return plainSecretValue(stored)
    const cached = this.cache.get(key)
    if (cached?.stored === stored) return cached.plaintext
    // Changed underneath us (hand edit) and refresh() hasn't caught up yet.
    console.warn(`[SecretsService] ${key} is not decrypted yet; refreshing`)
    void this.refresh()
    return ''
  }

  /**
   * Encrypt and persist. Empty / whitespace-only values clear the key.
   * Rejects if OS encryption is unavailable and plaintext fallback is off.
   */
  async set(key: SecretSettingKey, plaintext: string): Promise<void> {
    const value = plaintext.trim()
    if (!value) {
      this.clear(key)
      return
    }
    const encoded = await this.encodeSecret(value)
    // Cache first: settings.set emits `changed`, whose refresh() should hit.
    this.cache.set(key, { stored: encoded, plaintext: value })
    this.settings.set(key, encoded)
    console.log(`[SecretsService] set ${key} (${this.storageKind(encoded)})`)
  }

  /**
   * Re-encrypt secrets saved as plaintext while OS encryption was unavailable.
   * Run at startup after `init()`; a no-op until a keyring is reachable.
   * Resolves with the keys moved.
   */
  async encryptPlaintextSecrets(): Promise<SecretSettingKey[]> {
    if (!this.isEncryptionAvailable()) return []
    const moved: SecretSettingKey[] = []
    for (const key of SECRET_SETTING_KEYS) {
      const stored = this.stored(key)
      if (!stored || stored.startsWith(SECRET_ENC_PREFIX)) continue
      try {
        await this.set(key, plainSecretValue(stored))
        moved.push(key)
      } catch (err) {
        console.warn(`[SecretsService] failed to encrypt ${key}: ${errorMessage(err)}`)
      }
    }
    return moved
  }

  clear(key: SecretSettingKey): void {
    this.cache.delete(key)
    this.settings.reset(key)
    console.log(`[SecretsService] cleared ${key}`)
  }

  private async load(): Promise<void> {
    this.available = await this.crypto.isAvailable()
    for (const key of SECRET_SETTING_KEYS) {
      const stored = this.stored(key)
      if (!stored.startsWith(SECRET_ENC_PREFIX)) {
        this.cache.delete(key)
        continue
      }
      if (this.cache.get(key)?.stored === stored) continue
      try {
        const { plaintext, shouldReEncrypt } = await this.decodeSecret(stored)
        // A set() that landed while we awaited wins; don't clobber it.
        if (this.stored(key) !== stored) continue
        this.cache.set(key, { stored, plaintext })
        if (shouldReEncrypt && this.available) await this.set(key, plaintext)
      } catch (err) {
        this.cache.delete(key)
        console.warn(`[SecretsService] failed to decode ${key}: ${errorMessage(err)}`)
      }
    }
  }

  private stored(key: SecretSettingKey): string {
    const raw = this.settings.get(key)
    return typeof raw === 'string' ? raw : ''
  }

  /** Whether a secret can be kept at all: OS encryption, or the plaintext fallback allowed. */
  canStoreSecret(): boolean {
    return this.isEncryptionAvailable() || this.settings.get('secrets.allowPlaintextFallback')
  }

  /**
   * Encode a value for storage: `enc:v1:` ciphertext, or the `plain:v1:`
   * fallback when allowed. Also used for secrets kept outside settings.json
   * (squad.db's webhook tokens). Rejects when neither is possible.
   */
  async encodeSecret(plaintext: string): Promise<string> {
    if (this.isEncryptionAvailable()) {
      const buf = await this.crypto.encrypt(plaintext)
      return SECRET_ENC_PREFIX + buf.toString('base64')
    }
    if (!this.settings.get('secrets.allowPlaintextFallback')) {
      throw new Error(
        'Not saved: no system keyring is reachable to encrypt it, and plaintext fallback is off. Install or unlock a Secret Service keyring (GNOME Keyring, KWallet, KeePassXC) and try again, or turn on Allow Plaintext Fallback in Settings → Providers.'
      )
    }
    return SECRET_PLAIN_PREFIX + plaintext
  }

  /** Decode what `encodeSecret` wrote, or a legacy bare value. Rejects when ciphertext won't decrypt. */
  async decodeSecret(stored: string): Promise<{ plaintext: string; shouldReEncrypt: boolean }> {
    if (!stored.startsWith(SECRET_ENC_PREFIX)) {
      return { plaintext: plainSecretValue(stored), shouldReEncrypt: false }
    }
    const b64 = stored.slice(SECRET_ENC_PREFIX.length)
    return this.crypto.decrypt(Buffer.from(b64, 'base64'))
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
