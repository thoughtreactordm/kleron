import { app } from 'electron'
import { createRequire } from 'module'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type Database from 'better-sqlite3'
import { runMigrations } from './migrations/MigrationRunner'
import type {
  Conversation,
  ConversationSummary,
  CreateConversationInput,
  UpdateConversationInput,
  CreateMessageInput,
  PersistedChatMessage
} from '../../shared/chatDb'
import type { ChatMessagePart } from '../../renderer/src/types/chat'

const nodeRequire = createRequire(__filename)

function hashProjectPath(projectPath: string): string {
  return crypto.createHash('sha256').update(projectPath).digest('hex').slice(0, 16)
}

function dbPathForProject(projectPath: string): string {
  const hash = hashProjectPath(projectPath)
  return path.join(app.getPath('userData'), 'chat', hash, 'chat.db')
}

const openDatabases = new Map<string, Database.Database>()

export function getChatDatabase(projectPath: string): Database.Database {
  const dbPath = dbPathForProject(projectPath)

  const existing = openDatabases.get(dbPath)
  if (existing) return existing

  fs.mkdirSync(path.dirname(dbPath), { recursive: true })

  const BetterSqlite3 = nodeRequire('better-sqlite3') as typeof import('better-sqlite3')
  const db = new BetterSqlite3(dbPath)

  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  runMigrations(db)
  openDatabases.set(dbPath, db)

  return db
}

export function closeChatDatabase(projectPath: string): void {
  const dbPath = dbPathForProject(projectPath)
  const db = openDatabases.get(dbPath)
  if (db) {
    db.close()
    openDatabases.delete(dbPath)
  }
}

export function closeAllChatDatabases(): void {
  for (const [dbPath, db] of openDatabases) {
    db.close()
    openDatabases.delete(dbPath)
  }
}

// --- Conversations CRUD ---

interface ConversationRow {
  id: string
  title: string
  pinned: number
  agentIcon: string
  createdAt: number
  updatedAt: number
  sessionIds: string | null
}

function rowToConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    title: row.title,
    pinned: row.pinned === 1,
    agentIcon: row.agentIcon,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sessionIds: row.sessionIds ? JSON.parse(row.sessionIds) : null
  }
}

export function createConversation(
  projectPath: string,
  input: CreateConversationInput
): Conversation {
  const db = getChatDatabase(projectPath)
  const now = Date.now()

  db.prepare(
    `INSERT INTO conversations (id, title, pinned, agentIcon, createdAt, updatedAt, sessionIds)
     VALUES (@id, @title, @pinned, @agentIcon, @createdAt, @updatedAt, @sessionIds)`
  ).run({
    id: input.id,
    title: input.title,
    pinned: input.pinned ? 1 : 0,
    agentIcon: input.agentIcon ?? '',
    createdAt: now,
    updatedAt: now,
    sessionIds: input.sessionIds ? JSON.stringify(input.sessionIds) : null
  })

  return {
    id: input.id,
    title: input.title,
    pinned: input.pinned ?? false,
    agentIcon: input.agentIcon ?? '',
    createdAt: now,
    updatedAt: now,
    sessionIds: input.sessionIds ?? null
  }
}

export function getConversation(projectPath: string, id: string): Conversation | null {
  const db = getChatDatabase(projectPath)
  const row = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as
    | ConversationRow
    | undefined

  return row ? rowToConversation(row) : null
}

export function getAllConversations(projectPath: string): Conversation[] {
  const db = getChatDatabase(projectPath)
  const rows = db
    .prepare('SELECT * FROM conversations ORDER BY pinned DESC, updatedAt DESC')
    .all() as ConversationRow[]

  return rows.map(rowToConversation)
}

export function getConversationSummaries(projectPath: string): ConversationSummary[] {
  const db = getChatDatabase(projectPath)
  const rows = db
    .prepare(
      `SELECT c.*, COUNT(m.id) AS messageCount,
              (SELECT content FROM messages WHERE conversationId = c.id ORDER BY sortOrder DESC LIMIT 1) AS lastMessagePreview
       FROM conversations c
       LEFT JOIN messages m ON m.conversationId = c.id
       GROUP BY c.id
       ORDER BY c.pinned DESC, c.updatedAt DESC`
    )
    .all() as (ConversationRow & { messageCount: number; lastMessagePreview: string | null })[]

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    pinned: row.pinned === 1,
    agentIcon: row.agentIcon,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    messageCount: row.messageCount,
    lastMessagePreview: row.lastMessagePreview
  }))
}

export function updateConversation(
  projectPath: string,
  id: string,
  input: UpdateConversationInput
): void {
  const db = getChatDatabase(projectPath)
  const sets: string[] = []
  const params: Record<string, unknown> = { id }

  if (input.title !== undefined) {
    sets.push('title = @title')
    params.title = input.title
  }
  if (input.pinned !== undefined) {
    sets.push('pinned = @pinned')
    params.pinned = input.pinned ? 1 : 0
  }
  if (input.agentIcon !== undefined) {
    sets.push('agentIcon = @agentIcon')
    params.agentIcon = input.agentIcon
  }
  if (input.sessionIds !== undefined) {
    sets.push('sessionIds = @sessionIds')
    params.sessionIds = JSON.stringify(input.sessionIds)
  }

  if (sets.length === 0) return

  sets.push('updatedAt = @updatedAt')
  params.updatedAt = Date.now()

  db.prepare(`UPDATE conversations SET ${sets.join(', ')} WHERE id = @id`).run(params)
}

export function deleteConversation(projectPath: string, id: string): void {
  const db = getChatDatabase(projectPath)
  db.prepare('DELETE FROM conversations WHERE id = ?').run(id)
}

export function pruneConversations(projectPath: string, olderThanMs: number): number {
  const db = getChatDatabase(projectPath)
  const cutoff = Date.now() - olderThanMs
  const result = db
    .prepare(
      `DELETE FROM conversations WHERE pinned = 0 AND updatedAt < ? AND id NOT IN (SELECT DISTINCT conversationId FROM messages)`
    )
    .run(cutoff)
  return result.changes
}

// --- Messages CRUD ---

interface MessageRow {
  id: string
  conversationId: string
  role: string
  content: string
  displayContent: string | null
  timestamp: string
  terminalId: string | null
  agentLabel: string | null
  agentIcon: string | null
  gagGif: string | null
  sortOrder: number
}

interface MessagePartRow {
  messageId: string
  partIndex: number
  type: string
  data: string
}

function partRowToPart(row: MessagePartRow): ChatMessagePart {
  const parsed = JSON.parse(row.data)
  return { type: row.type, ...parsed } as ChatMessagePart
}

function rowToMessage(row: MessageRow, partRows: MessagePartRow[]): PersistedChatMessage {
  return {
    id: row.id,
    conversationId: row.conversationId,
    role: row.role as PersistedChatMessage['role'],
    content: row.content,
    displayContent: row.displayContent,
    timestamp: row.timestamp,
    terminalId: row.terminalId,
    agentLabel: row.agentLabel,
    agentIcon: row.agentIcon,
    gagGif: row.gagGif ? JSON.parse(row.gagGif) : null,
    sortOrder: row.sortOrder,
    parts: partRows.map(partRowToPart)
  }
}

export function createMessage(
  projectPath: string,
  conversationId: string,
  input: CreateMessageInput
): PersistedChatMessage {
  const db = getChatDatabase(projectPath)

  const insertMsg = db.prepare(
    `INSERT INTO messages (id, conversationId, role, content, displayContent, timestamp, terminalId, agentLabel, agentIcon, gagGif, sortOrder)
     VALUES (@id, @conversationId, @role, @content, @displayContent, @timestamp, @terminalId, @agentLabel, @agentIcon, @gagGif, @sortOrder)`
  )

  const insertPart = db.prepare(
    `INSERT INTO message_parts (messageId, partIndex, type, data)
     VALUES (@messageId, @partIndex, @type, @data)`
  )

  const run = db.transaction(() => {
    insertMsg.run({
      id: input.id,
      conversationId,
      role: input.role,
      content: input.content,
      displayContent: input.displayContent ?? null,
      timestamp: input.timestamp,
      terminalId: input.terminalId ?? null,
      agentLabel: input.agentLabel ?? null,
      agentIcon: input.agentIcon ?? null,
      gagGif: input.gagGif ? JSON.stringify(input.gagGif) : null,
      sortOrder: input.sortOrder
    })

    if (input.parts) {
      for (let i = 0; i < input.parts.length; i++) {
        const part = input.parts[i]
        const { type, ...data } = part
        insertPart.run({
          messageId: input.id,
          partIndex: i,
          type,
          data: JSON.stringify(data)
        })
      }
    }
  })

  run()

  // Touch conversation updatedAt
  db.prepare('UPDATE conversations SET updatedAt = @now WHERE id = @id').run({
    now: Date.now(),
    id: conversationId
  })

  return {
    id: input.id,
    conversationId,
    role: input.role,
    content: input.content,
    displayContent: input.displayContent ?? null,
    timestamp: input.timestamp,
    terminalId: input.terminalId ?? null,
    agentLabel: input.agentLabel ?? null,
    agentIcon: input.agentIcon ?? null,
    gagGif: input.gagGif ?? null,
    sortOrder: input.sortOrder,
    parts: input.parts ?? []
  }
}

export function getMessagesByConversation(
  projectPath: string,
  conversationId: string
): PersistedChatMessage[] {
  const db = getChatDatabase(projectPath)

  const messageRows = db
    .prepare('SELECT * FROM messages WHERE conversationId = ? ORDER BY sortOrder ASC')
    .all(conversationId) as MessageRow[]

  if (messageRows.length === 0) return []

  const partRows = db
    .prepare(
      'SELECT * FROM message_parts WHERE messageId IN (SELECT id FROM messages WHERE conversationId = ?) ORDER BY messageId, partIndex ASC'
    )
    .all(conversationId) as MessagePartRow[]

  const partsByMessage = new Map<string, MessagePartRow[]>()
  for (const row of partRows) {
    const arr = partsByMessage.get(row.messageId)
    if (arr) {
      arr.push(row)
    } else {
      partsByMessage.set(row.messageId, [row])
    }
  }

  return messageRows.map((msg) => rowToMessage(msg, partsByMessage.get(msg.id) ?? []))
}

export function deleteMessage(projectPath: string, messageId: string): void {
  const db = getChatDatabase(projectPath)
  db.prepare('DELETE FROM messages WHERE id = ?').run(messageId)
}

// --- Full-text search ---

export function searchMessages(projectPath: string, query: string): PersistedChatMessage[] {
  const db = getChatDatabase(projectPath)

  const messageRows = db
    .prepare(
      `SELECT m.* FROM messages m
       JOIN messages_fts fts ON m.rowid = fts.rowid
       WHERE messages_fts MATCH ?
       ORDER BY rank`
    )
    .all(query) as MessageRow[]

  if (messageRows.length === 0) return []

  const messageIds = messageRows.map((r) => r.id)
  const placeholders = messageIds.map(() => '?').join(',')

  const partRows = db
    .prepare(
      `SELECT * FROM message_parts WHERE messageId IN (${placeholders}) ORDER BY messageId, partIndex ASC`
    )
    .all(...messageIds) as MessagePartRow[]

  const partsByMessage = new Map<string, MessagePartRow[]>()
  for (const row of partRows) {
    const arr = partsByMessage.get(row.messageId)
    if (arr) {
      arr.push(row)
    } else {
      partsByMessage.set(row.messageId, [row])
    }
  }

  return messageRows.map((msg) => rowToMessage(msg, partsByMessage.get(msg.id) ?? []))
}
