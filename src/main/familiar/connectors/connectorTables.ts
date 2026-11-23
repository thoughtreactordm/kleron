// familiar/connectors/connectorTables.ts — the chat app's rows: the pairing
// (`connector_binding`), the thread map (`connector_refs`) and catch-up floors
// (`connector_cursors`), as familiar 029/030 shaped them. The old FamiliarStore
// keeps them in familiar.db and the squad in squad.db (squad 008), so the old
// engine can go without taking the squad's chat app with it. squad.db also
// keeps each Familiar's channel webhook (`connector_webhooks`, WS37-21).

import type {
  ConnectorBinding,
  ConnectorProvider,
  ConnectorRef,
  ConnectorRefKind,
  ConnectorWebhook
} from './types'

/** The slice of better-sqlite3 it uses (node:sqlite matches it). */
interface Db {
  prepare(sql: string): {
    run(...params: unknown[]): unknown
    get(...params: unknown[]): unknown
    all(...params: unknown[]): unknown[]
  }
}

type Row = Record<string, unknown>

const str = (v: unknown): string | null => (v == null ? null : String(v))

function toConnectorRef(r: Row): ConnectorRef {
  return {
    provider: String(r.provider) as ConnectorProvider,
    kind: String(r.kind) as ConnectorRefKind,
    itemId: String(r.item_id),
    channelId: String(r.channel_id),
    messageId: String(r.message_id),
    threadId: str(r.thread_id),
    createdAt: Number(r.created_at)
  }
}

export interface ConnectorTables {
  getConnectorBinding(provider: ConnectorProvider): ConnectorBinding | null
  saveConnectorBinding(b: ConnectorBinding): void
  deleteConnectorBinding(provider: ConnectorProvider): void
  addConnectorRef(ref: ConnectorRef): void
  latestConnectorRef(
    provider: ConnectorProvider,
    kind: ConnectorRefKind,
    itemId: string
  ): ConnectorRef | null
  listConnectorRefs(
    provider: ConnectorProvider,
    kind: ConnectorRefKind,
    itemId: string
  ): ConnectorRef[]
  findConnectorRef(
    provider: ConnectorProvider,
    by: { threadId: string } | { messageId: string }
  ): ConnectorRef | null
  getConnectorCursor(provider: ConnectorProvider, channelId: string): string | null
  clearConnectorCursors(provider: ConnectorProvider): void
  setConnectorCursor(
    provider: ConnectorProvider,
    channelId: string,
    messageId: string,
    now?: number
  ): void
}

export interface ConnectorWebhookTable {
  getConnectorWebhook(
    provider: ConnectorProvider,
    channelId: string,
    familiar: string
  ): ConnectorWebhook | null
  saveConnectorWebhook(hook: ConnectorWebhook): void
  deleteConnectorWebhook(provider: ConnectorProvider, channelId: string, familiar: string): void
}

export function connectorTables(db: Db): ConnectorTables {
  return {
    /** The pairing for a provider, or null while it's unpaired. */
    getConnectorBinding(provider: ConnectorProvider): ConnectorBinding | null {
      const r = db
        .prepare(
          'SELECT provider, guild_id, channel_id, owner_user_id, paired_at FROM connector_binding WHERE provider = ?'
        )
        .get(provider) as Row | undefined
      if (!r) return null
      const guildId = str(r.guild_id)
      return {
        provider: String(r.provider) as ConnectorProvider,
        ...(guildId && { guildId }),
        channelId: String(r.channel_id),
        ownerUserId: String(r.owner_user_id),
        pairedAt: Number(r.paired_at)
      }
    },

    /** Pair a provider, replacing its old pairing. */
    saveConnectorBinding(b: ConnectorBinding): void {
      db.prepare(
        `INSERT INTO connector_binding (provider, guild_id, channel_id, owner_user_id, paired_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (provider) DO UPDATE SET guild_id = excluded.guild_id,
           channel_id = excluded.channel_id, owner_user_id = excluded.owner_user_id,
           paired_at = excluded.paired_at`
      ).run(b.provider, b.guildId ?? null, b.channelId, b.ownerUserId, b.pairedAt)
    },

    /** Unpair a provider. Its thread map stays, so pairing the same channel again picks it up. */
    deleteConnectorBinding(provider: ConnectorProvider): void {
      db.prepare('DELETE FROM connector_binding WHERE provider = ?').run(provider)
    },

    /** Record a sent message in the thread map. */
    addConnectorRef(ref: ConnectorRef): void {
      db.prepare(
        `INSERT INTO connector_refs (provider, kind, item_id, channel_id, message_id, thread_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        ref.provider,
        ref.kind,
        ref.itemId,
        ref.channelId,
        ref.messageId,
        ref.threadId,
        ref.createdAt
      )
    },

    /** The newest message sent for an item: the one to edit, or the thread to post in. */
    latestConnectorRef(
      provider: ConnectorProvider,
      kind: ConnectorRefKind,
      itemId: string
    ): ConnectorRef | null {
      const r = db
        .prepare(
          `SELECT * FROM connector_refs WHERE provider = ? AND kind = ? AND item_id = ?
           ORDER BY created_at DESC, id DESC LIMIT 1`
        )
        .get(provider, kind, itemId) as Row | undefined
      return r ? toConnectorRef(r) : null
    },

    /** Every message sent for an item, oldest first: what a decision edits (C12). */
    listConnectorRefs(
      provider: ConnectorProvider,
      kind: ConnectorRefKind,
      itemId: string
    ): ConnectorRef[] {
      const rows = db
        .prepare(
          `SELECT * FROM connector_refs WHERE provider = ? AND kind = ? AND item_id = ?
           ORDER BY created_at, id`
        )
        .all(provider, kind, itemId) as Row[]
      return rows.map(toConnectorRef)
    },

    /** The row a thread, or a message's button, belongs to: what an inbound reply or action is about. */
    findConnectorRef(
      provider: ConnectorProvider,
      by: { threadId: string } | { messageId: string }
    ): ConnectorRef | null {
      // Only a request opens a thread; an approval posted in it shares its thread id.
      const [where, value] =
        'threadId' in by
          ? ["thread_id = ? AND kind = 'request'", by.threadId]
          : ['message_id = ?', by.messageId]
      const r = db
        .prepare(
          `SELECT * FROM connector_refs WHERE provider = ? AND ${where}
           ORDER BY created_at DESC, id DESC LIMIT 1`
        )
        .get(provider, value) as Row | undefined
      return r ? toConnectorRef(r) : null
    },

    /** Catch-up's floor in a channel or thread: the newest message id seen there. */
    getConnectorCursor(provider: ConnectorProvider, channelId: string): string | null {
      const r = db
        .prepare('SELECT last_seen_id FROM connector_cursors WHERE provider = ? AND channel_id = ?')
        .get(provider, channelId) as Row | undefined
      return r ? String(r.last_seen_id) : null
    },

    /** Drop a provider's floors, with its pairing: a new pairing doesn't replay what came before it. */
    clearConnectorCursors(provider: ConnectorProvider): void {
      db.prepare('DELETE FROM connector_cursors WHERE provider = ?').run(provider)
    },

    /** Move a floor. The adapter only ever moves it forward; the store writes what it's given. */
    setConnectorCursor(
      provider: ConnectorProvider,
      channelId: string,
      messageId: string,
      now = Date.now()
    ): void {
      db.prepare(
        `INSERT INTO connector_cursors (provider, channel_id, last_seen_id, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (provider, channel_id) DO UPDATE SET
           last_seen_id = excluded.last_seen_id, updated_at = excluded.updated_at`
      ).run(provider, channelId, messageId, now)
    }
  }
}

function toWebhook(r: Row): ConnectorWebhook {
  return {
    provider: String(r.provider) as ConnectorProvider,
    channelId: String(r.channel_id),
    familiar: String(r.familiar),
    webhookId: String(r.webhook_id),
    token: String(r.token),
    avatarKey: str(r.avatar_key),
    avatarUrl: str(r.avatar_url)
  }
}

/** Each Familiar's channel webhook (squad 008, U30). squad.db only. */
export function connectorWebhookTable(db: Db): ConnectorWebhookTable {
  return {
    getConnectorWebhook(
      provider: ConnectorProvider,
      channelId: string,
      familiar: string
    ): ConnectorWebhook | null {
      const r = db
        .prepare(
          'SELECT * FROM connector_webhooks WHERE provider = ? AND channel_id = ? AND familiar = ?'
        )
        .get(provider, channelId, familiar) as Row | undefined
      return r ? toWebhook(r) : null
    },

    saveConnectorWebhook(hook: ConnectorWebhook): void {
      db.prepare(
        `INSERT INTO connector_webhooks
           (provider, channel_id, familiar, webhook_id, token, avatar_key, avatar_url)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (provider, channel_id, familiar) DO UPDATE SET
           webhook_id = excluded.webhook_id, token = excluded.token,
           avatar_key = excluded.avatar_key, avatar_url = excluded.avatar_url`
      ).run(
        hook.provider,
        hook.channelId,
        hook.familiar,
        hook.webhookId,
        hook.token,
        hook.avatarKey,
        hook.avatarUrl
      )
    },

    deleteConnectorWebhook(provider: ConnectorProvider, channelId: string, familiar: string): void {
      db.prepare(
        'DELETE FROM connector_webhooks WHERE provider = ? AND channel_id = ? AND familiar = ?'
      ).run(provider, channelId, familiar)
    }
  }
}
