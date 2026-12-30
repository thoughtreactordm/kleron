import { describe, expect, it, vi } from 'vitest'
import {
  SECRET_ENC_PREFIX,
  SECRET_PLAIN_PREFIX,
  SECRET_SETTING_KEYS,
  isSecretSettingKey,
  redactSecrets,
  restoreRedactedSecrets
} from '../../../shared/settings/secrets'
import { SETTINGS_DEFAULTS, SETTINGS_METADATA } from '../../../shared/settings/schema'
import type { SettingsSchema } from '../../../shared/settings/types'
import { SecretsService, type SecretCrypto, type SecretSettingsStore } from '../SecretsService'

const diag = vi.hoisted(() => ({ records: [] as Array<{ tag: string; data?: unknown }> }))
vi.mock('../../diagnostics/record', () => ({
  recordDiagnostic: (r: { tag: string; data?: unknown }) => {
    diag.records.push(r)
    return true
  }
}))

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

function mockCrypto(available = true, opts: { reEncrypt?: boolean } = {}): SecretCrypto {
  return {
    isAvailable: async () => available,
    encrypt: async (plaintext) => Buffer.from(`ENC:${plaintext}`, 'utf8'),
    decrypt: async (ciphertext) => {
      const raw = ciphertext.toString('utf8')
      if (!raw.startsWith('ENC:')) throw new Error('bad ciphertext')
      return { plaintext: raw.slice(4), shouldReEncrypt: opts.reEncrypt ?? false }
    }
  }
}

function encrypted(plaintext: string): string {
  return SECRET_ENC_PREFIX + Buffer.from(`ENC:${plaintext}`, 'utf8').toString('base64')
}

async function service(
  settings: SecretSettingsStore,
  crypto: SecretCrypto = mockCrypto(true)
): Promise<SecretsService> {
  const secrets = new SecretsService({ crypto, settings, strict: true })
  await secrets.init()
  return secrets
}

describe('SecretsService', () => {
  it('round-trips through safeStorage-shaped encryption', async () => {
    const settings = memorySettings()
    const secrets = await service(settings)
    await secrets.set('openrouter.apiKey', 'sk-or-test')
    const stored = settings.data['openrouter.apiKey'] as string
    expect(stored.startsWith(SECRET_ENC_PREFIX)).toBe(true)
    expect(stored.includes('sk-or-test')).toBe(false)
    expect(secrets.get('openrouter.apiKey')).toBe('sk-or-test')
    expect(secrets.isConfigured('openrouter.apiKey')).toBe(true)
    expect(secrets.status().configured['openrouter.apiKey']).toBe(true)
  })

  it('decrypts secrets already on disk during init()', async () => {
    const settings = memorySettings({ 'anthropic.apiKey': encrypted('sk-ant-test') })
    const secrets = await service(settings)
    expect(secrets.get('anthropic.apiKey')).toBe('sk-ant-test')
    expect(secrets.status().encryptionAvailable).toBe(true)
  })

  it('throws on a read before init() in strict mode', () => {
    const secrets = new SecretsService({
      crypto: mockCrypto(true),
      settings: memorySettings(),
      strict: true
    })
    expect(() => secrets.get('openrouter.apiKey')).toThrow(/before init/)
  })

  it('records reads before init() once per key', () => {
    const secrets = new SecretsService({
      crypto: mockCrypto(true),
      settings: memorySettings(),
      strict: false
    })
    diag.records.length = 0
    for (let i = 0; i < 3; i++) secrets.get('openrouter.apiKey')
    secrets.get('typesafe.apiKey')
    const early = diag.records.filter((r) => r.tag === 'secrets:read-before-init')
    expect(early.map((r) => r.data)).toEqual([
      { key: 'openrouter.apiKey' },
      { key: 'typesafe.apiKey' }
    ])
  })

  it('picks up a hand-edited ciphertext on refresh(), never serving the stale key', async () => {
    const settings = memorySettings({ 'typesafe.apiKey': encrypted('old-key') })
    const secrets = await service(settings)
    settings.data['typesafe.apiKey'] = encrypted('new-key')
    diag.records.length = 0
    expect(secrets.get('typesafe.apiKey')).toBe('')
    expect(secrets.get('typesafe.apiKey')).toBe('')
    // One record per key per minute, key name only.
    expect(diag.records.filter((r) => r.tag === 'secrets:stale-read')).toEqual([
      expect.objectContaining({ data: { key: 'typesafe.apiKey' } })
    ])
    await secrets.refresh()
    expect(secrets.get('typesafe.apiKey')).toBe('new-key')
  })

  it('records keyring state and store events with key names, never values', async () => {
    diag.records.length = 0
    const settings = memorySettings({ 'secrets.allowPlaintextFallback': true })
    const secrets = await service(settings, mockCrypto(false))
    await secrets.set('openrouter.apiKey', 'sk-super-secret')
    secrets.clear('openrouter.apiKey')
    expect(diag.records.map((r) => r.tag)).toEqual([
      'secrets:keyring',
      'secrets:store',
      'secrets:store'
    ])
    expect(JSON.stringify(diag.records)).not.toContain('sk-super-secret')
    await secrets.refresh()
    expect(diag.records.filter((r) => r.tag === 'secrets:keyring')).toHaveLength(1)
  })

  it('re-encrypts when the OS key rotated', async () => {
    const settings = memorySettings({ 'antigravity.geminiApiKey': encrypted('rotate-me') })
    const crypto = mockCrypto(true, { reEncrypt: true })
    const encrypt = vi.spyOn(crypto, 'encrypt')
    const secrets = await service(settings, crypto)
    expect(encrypt).toHaveBeenCalledWith('rotate-me')
    expect(secrets.get('antigravity.geminiApiKey')).toBe('rotate-me')
  })

  it('a set() during an in-flight refresh() wins', async () => {
    const settings = memorySettings({ 'openrouter.apiKey': encrypted('old') })
    const secrets = await service(settings)
    settings.data['openrouter.apiKey'] = encrypted('edited')
    const refreshing = secrets.refresh()
    await secrets.set('openrouter.apiKey', 'typed-in')
    await refreshing
    expect(secrets.get('openrouter.apiKey')).toBe('typed-in')
  })

  it('reports each provider key independently in status()', async () => {
    const settings = memorySettings()
    const secrets = await service(settings)
    await secrets.set('vercelGateway.apiKey', 'vck-test')
    expect(secrets.get('vercelGateway.apiKey')).toBe('vck-test')
    expect(secrets.status().configured).toMatchObject({
      'openrouter.apiKey': false,
      'vercelGateway.apiKey': true,
      'typesafe.apiKey': false,
      'antigravity.geminiApiKey': false
    })
  })

  it('falls back to prefixed plaintext when encryption is unavailable', async () => {
    const settings = memorySettings({ 'secrets.allowPlaintextFallback': true })
    const secrets = await service(settings, mockCrypto(false))
    await secrets.set('antigravity.geminiApiKey', 'gemini-key')
    expect(settings.data['antigravity.geminiApiKey']).toBe(`${SECRET_PLAIN_PREFIX}gemini-key`)
    expect(secrets.get('antigravity.geminiApiKey')).toBe('gemini-key')
    expect(secrets.status().usingPlaintextFallback).toBe(true)
  })

  it('refuses to persist when encryption is unavailable and fallback is off', async () => {
    const settings = memorySettings({ 'secrets.allowPlaintextFallback': false })
    const secrets = await service(settings, mockCrypto(false))
    await expect(secrets.set('openrouter.apiKey', 'sk-or-test')).rejects.toThrow(
      /plaintext fallback/
    )
    expect(settings.data['openrouter.apiKey']).toBeUndefined()
  })

  it('refuses on a fresh install with no keyring, and says how to fix it', async () => {
    const settings = memorySettings()
    const secrets = await service(settings, mockCrypto(false))
    await expect(secrets.set('openrouter.apiKey', 'sk-or-test')).rejects.toThrow(
      /keyring.*Allow Plaintext Fallback/
    )
    expect(settings.data['openrouter.apiKey']).toBeUndefined()
    expect(secrets.status().usingPlaintextFallback).toBe(false)
  })

  it('clears on empty set and reset', async () => {
    const settings = memorySettings()
    const secrets = await service(settings)
    await secrets.set('openrouter.apiKey', 'sk-or-test')
    await secrets.set('openrouter.apiKey', '   ')
    expect(secrets.isConfigured('openrouter.apiKey')).toBe(false)
    expect(secrets.get('openrouter.apiKey')).toBe('')
  })

  it('reads legacy unprefixed plaintext from settings.json', async () => {
    const settings = memorySettings({ 'openrouter.apiKey': 'pasted-in-the-file' })
    const secrets = await service(settings)
    expect(secrets.get('openrouter.apiKey')).toBe('pasted-in-the-file')
  })

  it('encrypts plaintext and legacy secrets once a keyring is reachable', async () => {
    const settings = memorySettings({
      'antigravity.geminiApiKey': `${SECRET_PLAIN_PREFIX}gemini-key`,
      'openrouter.apiKey': 'pasted-in-the-file'
    })
    const secrets = await service(settings)
    await secrets.set('typesafe.apiKey', 'already-encrypted')
    const encryptedKey = settings.data['typesafe.apiKey']

    expect(await secrets.encryptPlaintextSecrets()).toEqual([
      'openrouter.apiKey',
      'antigravity.geminiApiKey'
    ])
    for (const key of ['antigravity.geminiApiKey', 'openrouter.apiKey'] as const) {
      expect((settings.data[key] as string).startsWith(SECRET_ENC_PREFIX)).toBe(true)
    }
    expect(secrets.get('antigravity.geminiApiKey')).toBe('gemini-key')
    expect(secrets.get('openrouter.apiKey')).toBe('pasted-in-the-file')
    expect(settings.data['typesafe.apiKey']).toBe(encryptedKey)
    expect(await secrets.encryptPlaintextSecrets()).toEqual([])
  })

  it('leaves plaintext secrets alone while encryption is unavailable', async () => {
    const stored = `${SECRET_PLAIN_PREFIX}gemini-key`
    const settings = memorySettings({ 'antigravity.geminiApiKey': stored })
    const secrets = await service(settings, mockCrypto(false))
    expect(await secrets.encryptPlaintextSecrets()).toEqual([])
    expect(settings.data['antigravity.geminiApiKey']).toBe(stored)
  })
})

describe('secret settings helpers', () => {
  it('redacts every secret key', () => {
    const redacted = redactSecrets({
      'openrouter.apiKey': 'enc:v1:abc',
      'antigravity.geminiApiKey': 'plain:v1:xyz',
      'vercelGateway.apiKey': 'enc:v1:def',
      'ollama.baseUrl': 'http://localhost:11434'
    })
    expect(redacted['openrouter.apiKey']).toBe('')
    expect(redacted['antigravity.geminiApiKey']).toBe('')
    expect(redacted['vercelGateway.apiKey']).toBe('')
    expect(redacted['ollama.baseUrl']).toBe('http://localhost:11434')
  })

  it('restores blanked secrets from the stored file', () => {
    const current = {
      'openrouter.apiKey': 'plain:v1:sk-or',
      'future.apiKey': 'enc:v1:QUJD',
      'chat.fontSize': 14
    }
    const { settings, restored } = restoreRedactedSecrets(
      { ...redactSecrets(current), 'chat.fontSize': 16 },
      current
    )
    expect(settings).toEqual({ ...current, 'chat.fontSize': 16 })
    expect(restored.sort()).toEqual(['future.apiKey', 'openrouter.apiKey'])
  })

  it('refuses edits that set, change or remove a secret', () => {
    const current = {
      'openrouter.apiKey': 'plain:v1:sk-or',
      'antigravity.geminiApiKey': 'enc:v1:QUJD'
    }
    const blanked = redactSecrets(current)
    expect(() =>
      restoreRedactedSecrets({ ...blanked, 'openrouter.apiKey': 'sk-new' }, current)
    ).toThrow(/openrouter\.apiKey.*Settings → Providers/)
    expect(() => restoreRedactedSecrets({ 'antigravity.geminiApiKey': '' }, current)).toThrow(
      /openrouter\.apiKey/
    )
    expect(() =>
      restoreRedactedSecrets({ ...blanked, 'anthropic.apiKey': 'sk-ant' }, current)
    ).toThrow(/anthropic\.apiKey/)
    expect(() =>
      restoreRedactedSecrets({ ...blanked, 'future.token': 'plain:v1:planted' }, current)
    ).toThrow(/future\.token/)
  })

  it('passes files with no secrets through untouched', () => {
    const incoming = { 'chat.fontSize': 16, 'openrouter.apiKey': '' }
    expect(restoreRedactedSecrets(incoming, {})).toEqual({ settings: incoming, restored: [] })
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
