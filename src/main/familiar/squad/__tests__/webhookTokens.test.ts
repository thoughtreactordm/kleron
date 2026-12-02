// The Familiars' Discord webhook tokens at rest in squad.db (WS38-1): kept as
// SecretsService `enc:v1:` blobs, read back decrypted, and plaintext rows from
// before encrypted in place on the first launch with a keyring.

import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SECRET_ENC_PREFIX, SECRET_PLAIN_PREFIX } from '../../../../shared/settings/secrets'
import { SETTINGS_DEFAULTS } from '../../../../shared/settings/schema'
import type { SettingsSchema } from '../../../../shared/settings/types'
import { applyMigrations } from '../../../services/migrations/MigrationRunner'
import {
  SecretsService,
  type SecretCrypto,
  type SecretSettingsStore
} from '../../../services/SecretsService'
import type { ConnectorWebhook } from '../../connectors/types'
import type { FamiliarDb } from '../SquadStore'
import { SquadStore } from '../SquadStore'

const squadSql = import.meta.glob('../sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

function openDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => fn()
  }
  applyMigrations(shim as unknown as Database.Database, squadSql)
  return db
}

function settings(over: Partial<SettingsSchema> = {}): SecretSettingsStore {
  const data: Partial<SettingsSchema> = { ...over }
  return {
    get: (key) => (key in data ? data[key] : SETTINGS_DEFAULTS[key]) as SettingsSchema[typeof key],
    set: (key, value) => void (data[key] = value),
    reset: (key) => void delete data[key]
  }
}

function crypto(available: boolean, opts: { reEncrypt?: boolean } = {}): SecretCrypto {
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

async function secrets(
  available: boolean,
  over: { fallback?: boolean; reEncrypt?: boolean } = {}
): Promise<SecretsService> {
  const s = new SecretsService({
    crypto: crypto(available, over),
    settings: settings({ 'secrets.allowPlaintextFallback': over.fallback ?? false }),
    strict: true
  })
  await s.init()
  return s
}

const HOOK: ConnectorWebhook = {
  provider: 'discord',
  channelId: '100000000000000001',
  familiar: 'vivi',
  webhookId: '700000000000000001',
  token: 'webhook-secret-token',
  avatarKey: 'k1',
  avatarUrl: 'https://cdn.discordapp.com/avatars/700000000000000001/abc.png'
}

/** What's in the `token` column, as another process reading squad.db sees it. */
function storedToken(db: DatabaseSync): string {
  const r = db.prepare('SELECT token FROM connector_webhooks').get() as { token: string }
  return r.token
}

function insertPlaintext(db: DatabaseSync, token: string): void {
  db.prepare(
    `INSERT INTO connector_webhooks
       (provider, channel_id, familiar, webhook_id, token, avatar_key, avatar_url)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    HOOK.provider,
    HOOK.channelId,
    HOOK.familiar,
    HOOK.webhookId,
    token,
    HOOK.avatarKey,
    HOOK.avatarUrl
  )
}

const get = (store: SquadStore): ConnectorWebhook | null =>
  store.connector.getConnectorWebhook(HOOK.provider, HOOK.channelId, HOOK.familiar)

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('webhook tokens in squad.db', () => {
  it('round-trips: saved as an enc:v1 blob, read back decrypted', async () => {
    const db = openDb()
    const store = new SquadStore(db as unknown as FamiliarDb, await secrets(true))
    await store.connector.saveConnectorWebhook(HOOK)
    const stored = storedToken(db)
    expect(stored.startsWith(SECRET_ENC_PREFIX)).toBe(true)
    expect(stored).not.toContain(HOOK.token)
    expect(get(store)).toEqual(HOOK)
  })

  it('decrypts saved tokens on the next launch', async () => {
    const db = openDb()
    await new SquadStore(
      db as unknown as FamiliarDb,
      await secrets(true)
    ).connector.saveConnectorWebhook(HOOK)
    const next = new SquadStore(db as unknown as FamiliarDb, await secrets(true))
    // Not decrypted yet: a miss, never the blob as a token.
    expect(get(next)).toBeNull()
    expect(await next.connector.loadConnectorWebhooks()).toBe(0)
    expect(get(next)).toEqual(HOOK)
  })

  it('encrypts a plaintext token in place on a launch with a keyring', async () => {
    const db = openDb()
    insertPlaintext(db, HOOK.token)
    const store = new SquadStore(db as unknown as FamiliarDb, await secrets(true))
    expect(await store.connector.loadConnectorWebhooks()).toBe(1)
    const stored = storedToken(db)
    expect(stored.startsWith(SECRET_ENC_PREFIX)).toBe(true)
    expect(stored).not.toContain(HOOK.token)
    expect(get(store)).toEqual(HOOK)
    // Idempotent: nothing left to move.
    expect(await store.connector.loadConnectorWebhooks()).toBe(0)
  })

  it('encrypts a plain:v1 fallback token once a keyring is reachable', async () => {
    const db = openDb()
    insertPlaintext(db, SECRET_PLAIN_PREFIX + HOOK.token)
    const store = new SquadStore(db as unknown as FamiliarDb, await secrets(true))
    expect(await store.connector.loadConnectorWebhooks()).toBe(1)
    expect(storedToken(db).startsWith(SECRET_ENC_PREFIX)).toBe(true)
    expect(get(store)?.token).toBe(HOOK.token)
  })

  it('re-encrypts when the OS key rotated', async () => {
    const db = openDb()
    await new SquadStore(
      db as unknown as FamiliarDb,
      await secrets(true)
    ).connector.saveConnectorWebhook(HOOK)
    const store = new SquadStore(
      db as unknown as FamiliarDb,
      await secrets(true, { reEncrypt: true })
    )
    expect(await store.connector.loadConnectorWebhooks()).toBe(1)
    expect(storedToken(db).startsWith(SECRET_ENC_PREFIX)).toBe(true)
    expect(get(store)?.token).toBe(HOOK.token)
  })

  it("reads a token that won't decrypt as no webhook, so a new one is made", async () => {
    const db = openDb()
    insertPlaintext(db, SECRET_ENC_PREFIX + Buffer.from('garbage').toString('base64'))
    const store = new SquadStore(db as unknown as FamiliarDb, await secrets(true))
    expect(await store.connector.loadConnectorWebhooks()).toBe(0)
    expect(get(store)).toBeNull()
  })

  it('without a keyring leaves plaintext rows as they are, still usable', async () => {
    const db = openDb()
    insertPlaintext(db, HOOK.token)
    const store = new SquadStore(db as unknown as FamiliarDb, await secrets(false))
    expect(await store.connector.loadConnectorWebhooks()).toBe(0)
    expect(storedToken(db)).toBe(HOOK.token)
    expect(get(store)?.token).toBe(HOOK.token)
  })

  it('without a keyring and the fallback off, refuses to keep a new token', async () => {
    const db = openDb()
    const store = new SquadStore(db as unknown as FamiliarDb, await secrets(false))
    expect(store.connector.canSaveConnectorWebhook()).toBe(false)
    await expect(store.connector.saveConnectorWebhook(HOOK)).rejects.toThrow(/plaintext fallback/)
    expect(
      (db.prepare('SELECT COUNT(*) AS n FROM connector_webhooks').get() as { n: number }).n
    ).toBe(0)
  })

  it('without a keyring but the fallback on, keeps it as plain:v1', async () => {
    const db = openDb()
    const store = new SquadStore(
      db as unknown as FamiliarDb,
      await secrets(false, { fallback: true })
    )
    expect(store.connector.canSaveConnectorWebhook()).toBe(true)
    await store.connector.saveConnectorWebhook(HOOK)
    expect(storedToken(db)).toBe(SECRET_PLAIN_PREFIX + HOOK.token)
    expect(get(store)).toEqual(HOOK)
  })

  it('forgets a deleted webhook', async () => {
    const db = openDb()
    const store = new SquadStore(db as unknown as FamiliarDb, await secrets(true))
    await store.connector.saveConnectorWebhook(HOOK)
    store.connector.deleteConnectorWebhook(HOOK.provider, HOOK.channelId, HOOK.familiar)
    expect(get(store)).toBeNull()
  })
})
