// SecretsService — encrypt provider API keys at rest via Electron safeStorage.
import { isLinux } from '@shared/platform'
import { createRepeatCollapser } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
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

export interface SecretCrypto {
  isAvailable(): Promise<boolean>
  encrypt(plaintext: string): Promise<Buffer>

  decrypt(ciphertext: Buffer): Promise<{ plaintext: string; shouldReEncrypt: boolean }>
}

export interface SecretSettingsStore {
  get<K extends keyof SettingsSchema>(key: K): SettingsSchema[K]
  set<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): void
  reset<K extends keyof SettingsSchema>(key: K): void
}

function electronCrypto(): SecretCrypto {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { safeStorage } = require('electron') as typeof import('electron')
  return {
    isAvailable: async () => {
      try {
        if (!(await safeStorage.isAsyncEncryptionAvailable())) return false
        if (!isLinux()) return true

        // With no reachable keyring the async API still reports available but encrypts under Chromium's
        // hardcoded Linux key (`v10`). Only `v11` is keyring-backed. getSelectedStorageBackend() can't
        // tell: it reflects the sync backend.
        const probe = await safeStorage.encryptStringAsync('kleron-probe')
        return probe.subarray(0, 3).toString('latin1') === 'v11'
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'secrets:keyring',
          msg: 'OS keyring probe failed; treating encryption as unavailable',
          data: { error: errorMessage(err) }
        })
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
  stored: string
  plaintext: string
}

/**
 * `init()` decrypts every secret once at boot, because safeStorage is async-only from Electron 46
 * and reads must stay synchronous. Each entry keeps its ciphertext, so a hand edit to
 * settings.json is a miss, never a stale key.
 */
export class SecretsService {
  private readonly crypto: SecretCrypto
  private readonly settings: SecretSettingsStore
  private readonly strict: boolean
  private readonly cache = new Map<SecretSettingKey, CachedSecret>()
  private available = false

  private recordedAvailable: boolean | null = null
  private readonly staleReads = createRepeatCollapser(60_000)
  private readonly earlyReads = createRepeatCollapser(60_000)
  private initialized = false
  private loading: Promise<void> = Promise.resolve()

  constructor(opts: { crypto?: SecretCrypto; settings: SecretSettingsStore; strict?: boolean }) {
    this.crypto = opts.crypto ?? electronCrypto()
    this.settings = opts.settings
    this.strict = opts.strict ?? false
  }

  async init(): Promise<void> {
    await this.refresh()
    this.initialized = true
  }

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

  get(key: SecretSettingKey): string {
    if (!this.initialized) {
      const message = `[SecretsService] get(${key}) before init() resolved`
      if (this.strict) throw new Error(message)
      const { report, repeats } = this.earlyReads(key, Date.now())
      if (report) {
        recordDiagnostic({
          level: 'error',
          tag: 'secrets:read-before-init',
          msg: 'secret read before stored secrets were decrypted',
          data: { key, ...(repeats ? { repeats } : {}) }
        })
      }
    }
    const stored = this.stored(key)
    if (!stored) return ''
    if (!stored.startsWith(SECRET_ENC_PREFIX)) return plainSecretValue(stored)
    const cached = this.cache.get(key)
    if (cached?.stored === stored) return cached.plaintext

    const { report, repeats } = this.staleReads(key, Date.now())
    if (report) {
      recordDiagnostic({
        level: 'warn',
        tag: 'secrets:stale-read',
        msg: 'secret changed on disk and is not decrypted yet; refreshing',
        data: { key, ...(repeats ? { repeats } : {}) }
      })
    }
    void this.refresh()
    return ''
  }

  async set(key: SecretSettingKey, plaintext: string): Promise<void> {
    const value = plaintext.trim()
    if (!value) {
      this.clear(key)
      return
    }
    const encoded = await this.encodeSecret(value)

    this.cache.set(key, { stored: encoded, plaintext: value })
    this.settings.set(key, encoded)
    recordDiagnostic({
      level: 'info',
      tag: 'secrets:store',
      msg: 'secret saved',
      data: { key, storage: this.storageKind(encoded) }
    })
  }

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
        recordDiagnostic({
          level: 'warn',
          tag: 'secrets:encrypt-failed',
          msg: 'could not re-encrypt a plaintext secret; it stays plaintext',
          data: { key, error: errorMessage(err) }
        })
      }
    }
    return moved
  }

  clear(key: SecretSettingKey): void {
    this.cache.delete(key)
    this.settings.reset(key)
    recordDiagnostic({ level: 'info', tag: 'secrets:store', msg: 'secret cleared', data: { key } })
  }

  private async load(): Promise<void> {
    this.available = await this.crypto.isAvailable()
    if (this.recordedAvailable !== this.available) {
      this.recordedAvailable = this.available
      const fallback = this.settings.get('secrets.allowPlaintextFallback')
      recordDiagnostic({
        level: this.available ? 'info' : 'warn',
        tag: 'secrets:keyring',
        msg: this.available
          ? 'OS encryption available for secrets'
          : 'OS encryption unavailable for secrets',
        data: { available: this.available, plaintextFallbackAllowed: fallback }
      })
    }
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
        recordDiagnostic({
          level: 'warn',
          tag: 'secrets:decode-failed',
          msg: 'stored secret could not be decrypted; it reads as unset',
          data: { key, error: errorMessage(err) }
        })
      }
    }
  }

  private stored(key: SecretSettingKey): string {
    const raw = this.settings.get(key)
    return typeof raw === 'string' ? raw : ''
  }

  canStoreSecret(): boolean {
    return this.isEncryptionAvailable() || this.settings.get('secrets.allowPlaintextFallback')
  }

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
