import { describe, expect, it } from 'vitest'
import {
  SECRET_ENC_PREFIX,
  SECRET_PLAIN_PREFIX,
  SECRET_SETTING_KEYS,
  isSecretSettingKey,
  redactSecrets
} from '../../../shared/settings/secrets'
import { SETTINGS_DEFAULTS, SETTINGS_METADATA } from '../../../shared/settings/schema'
import type { SettingsSchema } from '../../../shared/settings/types'
import { SecretsService, type SecretCrypto, type SecretSettingsStore } from '../SecretsService'

function memorySettings(
  initial: Partial<SettingsSchema> = {}
): SecretSettingsStore & { data: Partial<SettingsSchema> } {
  const data: Partial<SettingsSchema> = { ...initial }
  return {
    data,
    get: (key) => (key in data ? data[key] : SETTINGS_DEFAULTS[key]) as SettingsSchema[typeof key],
    set: (key, value) => {
      data[key] = value
    },
    reset: (key) => {
      delete data[key]
    }
  }
}

function mockCrypto(available = true): SecretCrypto {
  return {
    isAvailable: () => available,
    encrypt: (plaintext) => Buffer.from(`ENC:${plaintext}`, 'utf8'),
    decrypt: (ciphertext) => {
      const raw = ciphertext.toString('utf8')
      if (!raw.startsWith('ENC:')) throw new Error('bad ciphertext')
      return raw.slice(4)
    }
  }
}

describe('SecretsService', () => {
  it('round-trips through safeStorage-shaped encryption', () => {
    const settings = memorySettings()
    const secrets = new SecretsService({ crypto: mockCrypto(true), settings })
    secrets.set('openrouter.apiKey', 'sk-or-test')
    const stored = settings.data['openrouter.apiKey'] as string
    expect(stored.startsWith(SECRET_ENC_PREFIX)).toBe(true)
    expect(stored.includes('sk-or-test')).toBe(false)
    expect(secrets.get('openrouter.apiKey')).toBe('sk-or-test')
    expect(secrets.isConfigured('openrouter.apiKey')).toBe(true)
    expect(secrets.status().configured['openrouter.apiKey']).toBe(true)
  })

  it('reports each provider key independently in status()', () => {
    const settings = memorySettings()
    const secrets = new SecretsService({ crypto: mockCrypto(true), settings })
    secrets.set('vercelGateway.apiKey', 'vck-test')
    expect(secrets.get('vercelGateway.apiKey')).toBe('vck-test')
    expect(secrets.status().configured).toMatchObject({
      'openrouter.apiKey': false,
      'vercelGateway.apiKey': true,
      'typesafe.apiKey': false,
      'kimi.apiKey': false
    })
  })

  it('falls back to prefixed plaintext when encryption is unavailable', () => {
    const settings = memorySettings({ 'secrets.allowPlaintextFallback': true })
    const secrets = new SecretsService({ crypto: mockCrypto(false), settings })
    secrets.set('kimi.apiKey', 'moonshot-key')
    expect(settings.data['kimi.apiKey']).toBe(`${SECRET_PLAIN_PREFIX}moonshot-key`)
    expect(secrets.get('kimi.apiKey')).toBe('moonshot-key')
    expect(secrets.status().usingPlaintextFallback).toBe(true)
  })

  it('refuses to persist when encryption is unavailable and fallback is off', () => {
    const settings = memorySettings({ 'secrets.allowPlaintextFallback': false })
    const secrets = new SecretsService({ crypto: mockCrypto(false), settings })
    expect(() => secrets.set('openrouter.apiKey', 'sk-or-test')).toThrow(/plaintext fallback/)
    expect(settings.data['openrouter.apiKey']).toBeUndefined()
  })

  it('clears on empty set and reset', () => {
    const settings = memorySettings()
    const secrets = new SecretsService({ crypto: mockCrypto(true), settings })
    secrets.set('openrouter.apiKey', 'sk-or-test')
    secrets.set('openrouter.apiKey', '   ')
    expect(secrets.isConfigured('openrouter.apiKey')).toBe(false)
    expect(secrets.get('openrouter.apiKey')).toBe('')
  })

  it('reads legacy unprefixed plaintext from settings.json', () => {
    const settings = memorySettings({ 'openrouter.apiKey': 'pasted-in-the-file' })
    const secrets = new SecretsService({ crypto: mockCrypto(true), settings })
    expect(secrets.get('openrouter.apiKey')).toBe('pasted-in-the-file')
  })
})

describe('secret settings helpers', () => {
  it('redacts every secret key', () => {
    const redacted = redactSecrets({
      'openrouter.apiKey': 'enc:v1:abc',
      'kimi.apiKey': 'plain:v1:xyz',
      'vercelGateway.apiKey': 'enc:v1:def',
      'ollama.baseUrl': 'http://localhost:11434'
    })
    expect(redacted['openrouter.apiKey']).toBe('')
    expect(redacted['kimi.apiKey']).toBe('')
    expect(redacted['vercelGateway.apiKey']).toBe('')
    expect(redacted['ollama.baseUrl']).toBe('http://localhost:11434')
  })

  it('keeps metadata.secret in lockstep with SECRET_SETTING_KEYS', () => {
    const marked = SETTINGS_METADATA.filter((m) => m.secret).map((m) => m.key as string)
    expect(marked.sort()).toEqual([...SECRET_SETTING_KEYS].sort())
    for (const key of SECRET_SETTING_KEYS) {
      expect(isSecretSettingKey(key)).toBe(true)
      expect(SETTINGS_DEFAULTS[key]).toBe('')
    }
  })
})
