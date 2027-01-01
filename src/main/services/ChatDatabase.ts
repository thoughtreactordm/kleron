import { app } from 'electron'
import { createRequire } from 'module'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type Database from 'better-sqlite3'
import { runMigrations } from './migrations/MigrationRunner'
import { cachedStatement } from '../util/sqlStatements'
import {
  CHAT_GROUP_COLORS,
  CHAT_MESSAGES_PAGE_SIZE,
  CHAT_SPIN_OFF_ELEMENT_KINDS
} from '../../shared/chatDb'
import { parsePlacement } from '../../shared/chatPlacement'
import { STOP_MARKER_LIKE, STOP_MARKER_PREFIX } from '../../shared/chatStopMarker'
import { remapLegacyLucideIcon } from '../../shared/legacyLucideIcons'
import type { DelegateChecks } from '../../shared/delegate/steering'
import type {
  AnswerVersions,
  ChatGroup,
  ChatGroupIconKind,
  ChatMessagesPage,
  ChatMessagesPageOptions,
  ChatSpinOffElementKind,
  ChatSpinOffSource,
  CompactionCheckpoint,
  Conversation,
  ConversationOrigin,
  ConversationSummary,
  ChatSearchResult,
  KeptAnswer,
  SearchMessagesOptions,
  CreateChatGroupInput,
  CreateCompactionCheckpointInput,
  CreateConversationInput,
  UpdateChatGroupInput,
  UpdateCompactionCheckpointInput,
  UpdateConversationInput,
  CreateMessageInput,
  PersistedChatMessage,
  PersistedComposerSelection,
  ShownAnswer,
  UpsertAgentRunInput,
  PersistedAgentRun,
  UpsertSubagentRunInput,
  PersistedSubagentRun,
  SubagentRunCounts
} from '../../shared/chatDb'
import type { ChatMessagePart } from '../../shared/chat'
import type { RewindPoint, UsageSource } from '../../shared/streamEvents'

const nodeRequire = createRequire(__filename)

export function hashProjectPath(projectPath: string): string {
  return crypto.createHash('sha256').update(projectPath).digest('hex').slice(0, 16)
}

/** `chat/<hash>/`, the folder holding one project's chat.db and its WAL files. */
export function chatDbDir(hash: string): string {
  return path.join(app.getPath('userData'), 'chat', hash)
}

function dbPathForProject(projectPath: string): string {
  return path.join(chatDbDir(hashProjectPath(projectPath)), 'chat.db')
}

const openDatabases = new Map<string, Database.Database>()

/** The connection this process holds on `chat/<hash>/chat.db`, if it is open. */
export function openChatDbByHash(hash: string): Database.Database | undefined {
  return openDatabases.get(path.join(chatDbDir(hash), 'chat.db'))
}

/** Hashes of every chat db this process holds open. */
export function openChatDbHashes(): Set<string> {
  return new Set([...openDatabases.keys()].map((p) => path.basename(path.dirname(p))))
}

/**
 * Open a chat db nobody holds, for a one-off job (sizing or VACUUM), without
 * running migrations: an orphaned db may be on any schema version.
 */
export function openDetachedChatDb(hash: string, readonly: boolean): Database.Database {
  const BetterSqlite3 = nodeRequire('better-sqlite3') as typeof import('better-sqlite3')
  return new BetterSqlite3(path.join(chatDbDir(hash), 'chat.db'), {
    readonly,
    fileMustExist: true
  })
}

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

/** A cached statement for static SQL; dynamic SQL stays a plain `prepare`. */
const stmt = (db: Database.Database, sql: string): Database.Statement =>
  cachedStatement<Database.Statement>(db, sql)

/**
 * Every table holding a conversation's rows, parent first, with the filter selecting them (`?` is
 * a JSON array of ids). message_parts drops its AUTOINCREMENT `id` to avoid collisions.
 * task_worktrees is not moved: bindings need a project, so scratch has none.
 */
const CONVERSATION_TABLES: Array<{ table: string; where: string; omit?: string[] }> = [
  // Drop per-project group_id and handoff_from_id on cross-DB move so target FKs never fail.
  {
    table: 'conversations',
    where: 'id IN (SELECT value FROM json_each(?))',
    omit: ['group_id', 'handoff_from_id']
  },
  { table: 'messages', where: 'conversationId IN (SELECT value FROM json_each(?))' },
  {
    table: 'message_parts',
    where:
      'messageId IN (SELECT id FROM src.messages WHERE conversationId IN (SELECT value FROM json_each(?)))',
    omit: ['id']
  },
  {
    table: 'answer_versions',
    where: 'conversation_id IN (SELECT value FROM json_each(?))',
    omit: ['id']
  },
  { table: 'agent_runs', where: 'conversation_id IN (SELECT value FROM json_each(?))' },
  { table: 'subagent_runs', where: 'conversationId IN (SELECT value FROM json_each(?))' },
  {
    table: 'chat_compaction_checkpoints',
    where: 'conversation_id IN (SELECT value FROM json_each(?))'
  }
]

/** The narrow surface the move needs, shared by better-sqlite3 and node:sqlite. */
interface SqlConnection {
  exec(sql: string): unknown
  prepare(sql: string): {
    run(...params: unknown[]): unknown
    all(...params: unknown[]): unknown[]
  }
}

function columnsOf(db: SqlConnection, schema: string, table: string): string[] {
  return (db.prepare(`PRAGMA ${schema}.table_info(${table})`).all() as { name: string }[]).map(
    (c) => c.name
  )
}

/**
 * Move conversations (row, messages, parts, runs) from the db file at `sourceFile` into `target`
 * in one transaction, so all move or none do. Ids missing from the source or already in the target
 * are skipped. Returns the ids moved.
 */
export function moveConversationRows(
  target: SqlConnection,
  sourceFile: string,
  ids: string[]
): string[] {
  if (ids.length === 0) return []
  target.prepare('ATTACH DATABASE ? AS src').run(sourceFile)
  try {
    const movable = (
      target
        .prepare(
          `SELECT id FROM src.conversations
           WHERE id IN (SELECT value FROM json_each(?))
             AND id NOT IN (SELECT id FROM main.conversations)`
        )
        .all(JSON.stringify(ids)) as { id: string }[]
    ).map((r) => r.id)
    if (movable.length === 0) return []
    const selected = JSON.stringify(movable)

    target.exec('BEGIN')
    try {
      for (const { table, where, omit } of CONVERSATION_TABLES) {
        const omitSet = omit ? new Set(omit) : null
        const sourceColumns = new Set(columnsOf(target, 'src', table))
        const columns = columnsOf(target, 'main', table)
          .filter((c) => !omitSet?.has(c) && sourceColumns.has(c))
          .map((c) => `"${c}"`)
          .join(', ')
        target
          .prepare(
            `INSERT INTO main.${table} (${columns}) SELECT ${columns} FROM src.${table} WHERE ${where}`
          )
          .run(selected)
      }
      // ON DELETE CASCADE clears the source's messages, parts and runs.
      target
        .prepare('DELETE FROM src.conversations WHERE id IN (SELECT value FROM json_each(?))')
        .run(selected)
      target.exec('COMMIT')
    } catch (err) {
      target.exec('ROLLBACK')
      throw err
    }
    return movable
  } finally {
    target.exec('DETACH DATABASE src')
  }
}

/**
 * Move conversations from one project's chat.db into another's. Nothing calls it now; it is kept
 * for the explicit "Move to space" action.
 */
export function adoptConversations(
  fromProject: string,
  toProject: string,
  ids: string[]
): string[] {
  if (fromProject === toProject) return []
  const sourceFile = dbPathForProject(fromProject)
  if (!fs.existsSync(sourceFile)) return []
  // Make sure the source is migrated (and so has every table) before attaching.
  getChatDatabase(fromProject)
  return moveConversationRows(getChatDatabase(toProject), sourceFile, ids)
}

interface ConversationRow {
  id: string
  title: string
  pinned: number
  agentIcon: string
  createdAt: number
  updatedAt: number
  sessionIds: string | null
  titleManuallySet: number
  composerSelection: string | null
  cwd: string | null
  origin: string | null
  // Denormalized summary fields (012) — maintained by createMessage/deleteMessage.
  lastMessagePreview: string | null
  messageCount: number
  group_id: string | null
  handoff_from_id: string | null
  spin_off_source: string | null
  compaction_count?: number
  placement?: string | null
}

const VALID_SPIN_OFF_ELEMENT_KINDS = new Set<string>(CHAT_SPIN_OFF_ELEMENT_KINDS)

function normalizeSpinOffSource(raw: unknown): ChatSpinOffSource | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (
    typeof obj.sourceConversationId !== 'string' ||
    !obj.sourceConversationId.trim() ||
    typeof obj.sourceMessageId !== 'string' ||
    !obj.sourceMessageId.trim() ||
    typeof obj.elementKind !== 'string' ||
    !VALID_SPIN_OFF_ELEMENT_KINDS.has(obj.elementKind) ||
    typeof obj.excerpt !== 'string'
  ) {
    return null
  }
  const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined
  return {
    sourceConversationId: obj.sourceConversationId.trim(),
    sourceMessageId: obj.sourceMessageId.trim(),
    elementKind: obj.elementKind as ChatSpinOffElementKind,
    excerpt: obj.excerpt,
    ...(label ? { label } : {})
  }
}

function parseSpinOffSource(raw: string | null): ChatSpinOffSource | null {
  if (!raw) return null
  try {
    return normalizeSpinOffSource(JSON.parse(raw))
  } catch {
    // unparseable stored spin-off metadata: treat as absent (per-row, so not logged)
    return null
  }
}

function validateSpinOffSource(
  source: ChatSpinOffSource | null | undefined
): ChatSpinOffSource | null {
  if (source === undefined || source === null) return null
  const normalized = normalizeSpinOffSource(source)
  if (!normalized) throw new Error('Invalid chat spin-off source metadata')
  return normalized
}

function parseComposerSelection(raw: string | null): PersistedComposerSelection | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedComposerSelection>
    return {
      agentId: parsed.agentId ?? null,
      effort: parsed.effort ?? null,
      ...(typeof parsed.autoContinue === 'boolean' && { autoContinue: parsed.autoContinue })
    }
  } catch {
    // unparseable stored selection JSON: treat as no saved selection (per-row, so not logged)
    return null
  }
}

function parseOrigin(raw: string | null): ConversationOrigin | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (parsed.kind === 'hub' && typeof parsed.conversationId === 'string') {
      return {
        kind: 'hub',
        conversationId: parsed.conversationId,
        ...(typeof parsed.missionId === 'string' ? { missionId: parsed.missionId } : {}),
        ...(typeof parsed.milestoneId === 'string' ? { milestoneId: parsed.milestoneId } : {})
      }
    }
    if (
      parsed.kind === 'squad-job' &&
      typeof parsed.familiar === 'string' &&
      typeof parsed.jobId === 'string'
    ) {
      return { kind: 'squad-job', familiar: parsed.familiar, jobId: parsed.jobId }
    }
    if (parsed.kind === 'squad' && typeof parsed.familiar === 'string') {
      return { kind: 'squad', familiar: parsed.familiar }
    }
    if (parsed.kind === 'bug-report' && typeof parsed.repo === 'string') {
      return {
        kind: 'bug-report',
        repo: parsed.repo,
        ...(typeof parsed.bundleId === 'string' ? { bundleId: parsed.bundleId } : {})
      }
    }
    if (
      parsed.kind === 'bug-diagnosis' &&
      typeof parsed.repo === 'string' &&
      typeof parsed.issueNumber === 'number' &&
      Number.isInteger(parsed.issueNumber) &&
      parsed.issueNumber > 0 &&
      typeof parsed.workspacePath === 'string' &&
      typeof parsed.branch === 'string' &&
      (parsed.source === 'local-worktree' || parsed.source === 'fork-clone') &&
      typeof parsed.pushRemote === 'string'
    ) {
      return {
        kind: 'bug-diagnosis',
        repo: parsed.repo,
        issueNumber: parsed.issueNumber,
        workspacePath: parsed.workspacePath,
        branch: parsed.branch,
        source: parsed.source,
        pushRemote: parsed.pushRemote,
        ...(typeof parsed.localRepoPath === 'string'
          ? { localRepoPath: parsed.localRepoPath }
          : {}),
        ...(typeof parsed.forkOwner === 'string' ? { forkOwner: parsed.forkOwner } : {})
      }
    }
    return null
  } catch {
    // unparseable stored origin JSON: treat as no origin (per-row, so not logged)
    return null
  }
}

function rowToConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    title: row.title,
    pinned: row.pinned === 1,
    agentIcon: row.agentIcon,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sessionIds: row.sessionIds ? JSON.parse(row.sessionIds) : null,
    titleManuallySet: row.titleManuallySet === 1,
    composerSelection: parseComposerSelection(row.composerSelection),
    cwd: row.cwd ?? null,
    origin: parseOrigin(row.origin),
    groupId: row.group_id ?? null,
    handoffFromId: row.handoff_from_id ?? null,
    spinOffSource: parseSpinOffSource(row.spin_off_source),
    compactionCount: row.compaction_count ?? 0,
    placement: parsePlacement(row.placement)
  }
}

export function createConversation(
  projectPath: string,
  input: CreateConversationInput
): Conversation {
  const db = getChatDatabase(projectPath)
  const now = Date.now()
  const spinOffSource = validateSpinOffSource(input.spinOffSource)
  // Link a spin-off to its parent through handoff_from_id when the parent row
  // exists in this DB; if the parent was already deleted or absent, keep spinOffSource
  // without tripping the FK constraint.
  let handoffFromId: string | null
  if (input.handoffFromId !== undefined) {
    handoffFromId = input.handoffFromId ?? null
  } else if (spinOffSource) {
    const parentRow = stmt(db, 'SELECT 1 AS ok FROM conversations WHERE id = ?').get(
      spinOffSource.sourceConversationId
    ) as { ok: number } | undefined
    handoffFromId = parentRow ? spinOffSource.sourceConversationId : null
  } else {
    handoffFromId = null
  }

  stmt(
    db,
    `INSERT INTO conversations (
       id, title, pinned, agentIcon, createdAt, updatedAt, sessionIds, titleManuallySet,
       composerSelection, cwd, origin, group_id, handoff_from_id, spin_off_source
     )
     VALUES (
       @id, @title, @pinned, @agentIcon, @createdAt, @updatedAt, @sessionIds, @titleManuallySet,
       @composerSelection, @cwd, @origin, @groupId, @handoffFromId, @spinOffSource
     )`
  ).run({
    id: input.id,
    title: input.title,
    pinned: input.pinned ? 1 : 0,
    agentIcon: input.agentIcon ?? '',
    createdAt: now,
    updatedAt: now,
    sessionIds: input.sessionIds ? JSON.stringify(input.sessionIds) : null,
    titleManuallySet: input.titleManuallySet ? 1 : 0,
    composerSelection: input.composerSelection ? JSON.stringify(input.composerSelection) : null,
    cwd: input.cwd ?? null,
    origin: input.origin ? JSON.stringify(input.origin) : null,
    groupId: input.groupId ?? null,
    handoffFromId,
    spinOffSource: spinOffSource ? JSON.stringify(spinOffSource) : null
  })

  return {
    id: input.id,
    title: input.title,
    pinned: input.pinned ?? false,
    agentIcon: input.agentIcon ?? '',
    createdAt: now,
    updatedAt: now,
    sessionIds: input.sessionIds ?? null,
    titleManuallySet: input.titleManuallySet ?? false,
    composerSelection: input.composerSelection ?? null,
    cwd: input.cwd ?? null,
    origin: input.origin ?? null,
    groupId: input.groupId ?? null,
    handoffFromId,
    spinOffSource
  }
}

export function getConversation(projectPath: string, id: string): Conversation | null {
  const db = getChatDatabase(projectPath)
  const row = stmt(db, 'SELECT * FROM conversations WHERE id = ?').get(id) as
    ConversationRow | undefined

  return row ? rowToConversation(row) : null
}

export function getAllConversations(projectPath: string): Conversation[] {
  const db = getChatDatabase(projectPath)
  const rows = stmt(
    db,
    'SELECT * FROM conversations ORDER BY pinned DESC, updatedAt DESC'
  ).all() as ConversationRow[]

  return rows.map(rowToConversation)
}

export function getConversationSummaries(projectPath: string): ConversationSummary[] {
  const db = getChatDatabase(projectPath)
  // Flat scan: messageCount and lastMessagePreview are denormalized columns maintained by
  // createMessage/deleteMessage, so there is no per-conversation aggregate.
  const rows = stmt(
    db,
    'SELECT * FROM conversations ORDER BY pinned DESC, updatedAt DESC'
  ).all() as ConversationRow[]

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    pinned: row.pinned === 1,
    agentIcon: row.agentIcon,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    messageCount: row.messageCount,
    lastMessagePreview: row.lastMessagePreview,
    titleManuallySet: row.titleManuallySet === 1,
    origin: parseOrigin(row.origin),
    groupId: row.group_id ?? null,
    handoffFromId: row.handoff_from_id ?? null,
    spinOffSource: parseSpinOffSource(row.spin_off_source)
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
    sets.push(
      input.onlyIfNotManual && input.titleManuallySet === undefined
        ? 'title = CASE WHEN titleManuallySet = 1 THEN title ELSE @title END'
        : 'title = @title'
    )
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
  if (input.titleManuallySet !== undefined) {
    sets.push('titleManuallySet = @titleManuallySet')
    params.titleManuallySet = input.titleManuallySet ? 1 : 0
  }
  if (input.composerSelection !== undefined) {
    sets.push('composerSelection = @composerSelection')
    params.composerSelection = input.composerSelection
      ? JSON.stringify(input.composerSelection)
      : null
  }
  if (input.cwd !== undefined) {
    sets.push('cwd = @cwd')
    params.cwd = input.cwd
  }
  if (input.placement !== undefined) {
    sets.push('placement = @placement')
    params.placement = JSON.stringify(input.placement)
  }

  if (sets.length === 0) return

  sets.push('updatedAt = @updatedAt')
  params.updatedAt = Date.now()

  db.prepare(`UPDATE conversations SET ${sets.join(', ')} WHERE id = @id`).run(params)
}

export function deleteConversation(projectPath: string, id: string): void {
  const db = getChatDatabase(projectPath)
  stmt(db, 'DELETE FROM conversations WHERE id = ?').run(id)
}

export function pruneConversations(projectPath: string, maxCount: number): number {
  const db = getChatDatabase(projectPath)
  // Pinned and grouped chats are explicitly kept by the user and evade auto-pruning.
  const result = stmt(
    db,
    `DELETE FROM conversations WHERE pinned = 0 AND group_id IS NULL AND id IN (
         SELECT id FROM conversations WHERE pinned = 0 AND group_id IS NULL
         ORDER BY updatedAt DESC
         LIMIT -1 OFFSET ?
       )`
  ).run(maxCount)
  return result.changes
}

interface ChatGroupRow {
  id: string
  name: string
  icon_kind: string
  icon_value: string
  color: string | null
  sort_order: number
  collapsed: number
  created_at: number
  updated_at: number
}

const VALID_GROUP_COLORS = new Set<string>(CHAT_GROUP_COLORS)
const DEFAULT_GROUP_ICON_KIND: ChatGroupIconKind = 'tabler'
const DEFAULT_GROUP_ICON_VALUE = 'i-tabler-folder'

function validateGroupName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Chat group name cannot be empty')
  return trimmed
}

function validateGroupIconKind(kind: ChatGroupIconKind | undefined): ChatGroupIconKind {
  if (kind === undefined) return DEFAULT_GROUP_ICON_KIND
  if (kind !== 'tabler' && kind !== 'emoji') {
    throw new Error(`Invalid chat group iconKind: ${String(kind)}`)
  }
  return kind
}

function validateGroupColor(color: string | null | undefined): string | null {
  if (color === undefined || color === null || color === '') return null
  if (!VALID_GROUP_COLORS.has(color)) {
    throw new Error(`Invalid chat group color: ${color}`)
  }
  return color
}

function normalizeGroupIconValue(
  iconKind: ChatGroupIconKind,
  iconValue: string | undefined
): string {
  const trimmed = iconValue?.trim()
  if (!trimmed) return DEFAULT_GROUP_ICON_VALUE
  return iconKind === 'emoji' ? trimmed : remapLegacyLucideIcon(trimmed, DEFAULT_GROUP_ICON_VALUE)
}

function rowToChatGroup(row: ChatGroupRow): ChatGroup {
  const iconKind: ChatGroupIconKind = row.icon_kind === 'emoji' ? 'emoji' : 'tabler'
  return {
    id: row.id,
    name: row.name,
    iconKind,
    iconValue: normalizeGroupIconValue(iconKind, row.icon_value),
    color: row.color ?? null,
    sortOrder: row.sort_order,
    collapsed: row.collapsed === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function listGroups(projectPath: string): ChatGroup[] {
  const db = getChatDatabase(projectPath)
  const rows = stmt(
    db,
    'SELECT * FROM chat_groups ORDER BY sort_order ASC, created_at ASC'
  ).all() as ChatGroupRow[]
  return rows.map(rowToChatGroup)
}

export function getGroup(projectPath: string, id: string): ChatGroup | null {
  const db = getChatDatabase(projectPath)
  const row = stmt(db, 'SELECT * FROM chat_groups WHERE id = ?').get(id) as ChatGroupRow | undefined
  return row ? rowToChatGroup(row) : null
}

/** Case-insensitive lookup by name, used by MCP self-grouping reuse. */
export function findGroupByName(projectPath: string, name: string): ChatGroup | null {
  const trimmed = name.trim()
  if (!trimmed) return null
  const db = getChatDatabase(projectPath)
  const row = stmt(db, 'SELECT * FROM chat_groups WHERE LOWER(name) = LOWER(?) LIMIT 1').get(
    trimmed
  ) as ChatGroupRow | undefined
  return row ? rowToChatGroup(row) : null
}

/** Per-group conversation counts, used by the MCP list tool. */
export function countGroupConversations(projectPath: string): Record<string, number> {
  const db = getChatDatabase(projectPath)
  const rows = stmt(
    db,
    'SELECT group_id, COUNT(*) AS count FROM conversations WHERE group_id IS NOT NULL GROUP BY group_id'
  ).all() as Array<{ group_id: string; count: number }>
  const counts: Record<string, number> = {}
  for (const row of rows) counts[row.group_id] = row.count
  return counts
}

export function createGroup(projectPath: string, input: CreateChatGroupInput): ChatGroup {
  const db = getChatDatabase(projectPath)
  const name = validateGroupName(input.name)
  const iconKind = validateGroupIconKind(input.iconKind)
  const iconValue = normalizeGroupIconValue(iconKind, input.iconValue)
  const color = validateGroupColor(input.color)
  const now = Date.now()
  const id = crypto.randomUUID()

  const maxRow = stmt(
    db,
    'SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM chat_groups'
  ).get() as { maxOrder: number }
  const sortOrder = maxRow.maxOrder + 1

  stmt(
    db,
    `INSERT INTO chat_groups (id, name, icon_kind, icon_value, color, sort_order, collapsed, created_at, updated_at)
     VALUES (@id, @name, @iconKind, @iconValue, @color, @sortOrder, 0, @createdAt, @updatedAt)`
  ).run({
    id,
    name,
    iconKind,
    iconValue,
    color,
    sortOrder,
    createdAt: now,
    updatedAt: now
  })

  return {
    id,
    name,
    iconKind,
    iconValue,
    color,
    sortOrder,
    collapsed: false,
    createdAt: now,
    updatedAt: now
  }
}

export function updateGroup(
  projectPath: string,
  id: string,
  input: UpdateChatGroupInput
): ChatGroup {
  const db = getChatDatabase(projectPath)
  const existing = getGroup(projectPath, id)
  if (!existing) throw new Error(`Chat group not found: ${id}`)

  const sets: string[] = []
  const params: Record<string, unknown> = { id }

  if (input.name !== undefined) {
    sets.push('name = @name')
    params.name = validateGroupName(input.name)
  }
  const effectiveKind =
    input.iconKind !== undefined ? validateGroupIconKind(input.iconKind) : existing.iconKind
  if (input.iconKind !== undefined) {
    sets.push('icon_kind = @iconKind')
    params.iconKind = effectiveKind
  }
  if (input.iconValue !== undefined) {
    sets.push('icon_value = @iconValue')
    params.iconValue = normalizeGroupIconValue(effectiveKind, input.iconValue)
  }
  if (input.color !== undefined) {
    sets.push('color = @color')
    params.color = validateGroupColor(input.color)
  }
  if (input.collapsed !== undefined) {
    sets.push('collapsed = @collapsed')
    params.collapsed = input.collapsed ? 1 : 0
  }

  if (sets.length === 0) return existing

  sets.push('updated_at = @updatedAt')
  params.updatedAt = Date.now()

  db.prepare(`UPDATE chat_groups SET ${sets.join(', ')} WHERE id = @id`).run(params)
  return getGroup(projectPath, id)!
}

export function reorderGroups(projectPath: string, orderedIds: string[]): void {
  const db = getChatDatabase(projectPath)
  const now = Date.now()
  const updateStmt = stmt(db, 'UPDATE chat_groups SET sort_order = ?, updated_at = ? WHERE id = ?')
  const run = db.transaction(() => {
    for (let i = 0; i < orderedIds.length; i++) {
      updateStmt.run(i, now, orderedIds[i])
    }
  })
  run()
}

export function deleteGroup(projectPath: string, id: string): void {
  const db = getChatDatabase(projectPath)
  stmt(db, 'DELETE FROM chat_groups WHERE id = ?').run(id)
}

export function setConversationGroup(
  projectPath: string,
  conversationId: string,
  groupId: string | null
): void {
  const db = getChatDatabase(projectPath)
  stmt(db, 'UPDATE conversations SET group_id = ? WHERE id = ?').run(groupId, conversationId)
}

/**
 * How a conversation relates to the one peeking at it: `parent` is the chat it was spun off from,
 * `spin-off` a chat spun off from it, `group` another chat in the same Chat Group.
 */
export type PeekRelation = 'parent' | 'spin-off' | 'group'

/** One conversation `kleron_chat_peek` may read, from `listPeekableConversations`. */
export interface PeekableConversationSummary {
  id: string
  title: string
  relation: PeekRelation
  createdAt: number
  updatedAt: number
  firstUserPromptPreview: string | null
  messageCount: number
  status: string
  spinOffSource: ChatSpinOffSource | null
}

interface PeekableRow extends ConversationRow {
  firstUserPrompt: string | null
  runStatus: string | null
}

const PEEK_PREVIEW_MAX_CHARS = 200

function formatPeekPreview(raw: string | null): string | null {
  if (!raw) return null
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (!normalized) return null
  if (normalized.length <= PEEK_PREVIEW_MAX_CHARS) return normalized
  return `${normalized.slice(0, PEEK_PREVIEW_MAX_CHARS - 1).trimEnd()}…`
}

/** Conversations `kleron_chat_peek` may read from `self`: same group, its parent, or its spin-offs. */
const PEEKABLE_WHERE = `c.id != @selfId AND (
       (@groupId IS NOT NULL AND c.group_id = @groupId)
       OR c.id = @parentId
       OR c.handoff_from_id = @selfId
     )`

/**
 * List the conversations `conversationId` may peek at, excluding itself,
 * newest-updated first. Single-DB query, so cross-space reads are impossible.
 */
export function listPeekableConversations(
  projectPath: string,
  conversationId: string,
  limit = 20
): { conversations: PeekableConversationSummary[]; total: number; truncated: boolean } {
  const db = getChatDatabase(projectPath)
  const self = stmt(db, 'SELECT group_id, handoff_from_id FROM conversations WHERE id = ?').get(
    conversationId
  ) as Pick<ConversationRow, 'group_id' | 'handoff_from_id'> | undefined
  if (!self) return { conversations: [], total: 0, truncated: false }

  const boundedLimit = Math.max(1, Math.min(50, Math.floor(limit)))
  const scope = {
    selfId: conversationId,
    groupId: self.group_id,
    parentId: self.handoff_from_id
  }

  const countRow = stmt(
    db,
    `SELECT COUNT(*) AS total FROM conversations c WHERE ${PEEKABLE_WHERE}`
  ).get(scope) as { total: number }

  const rows = stmt(
    db,
    `SELECT
       c.*,
       (
         SELECT COALESCE(NULLIF(m.displayContent, ''), m.content)
         FROM messages m
         WHERE m.conversationId = c.id
           AND m.role = 'user'
           AND m.content NOT LIKE @marker
         ORDER BY m.sortOrder ASC
         LIMIT 1
       ) AS firstUserPrompt,
       (
         SELECT ar.status
         FROM agent_runs ar
         WHERE ar.conversation_id = c.id
         ORDER BY COALESCE(ar.updated_at, ar.started_at, '') DESC
         LIMIT 1
       ) AS runStatus
     FROM conversations c
     WHERE ${PEEKABLE_WHERE}
     ORDER BY c.updatedAt DESC, c.createdAt DESC
     LIMIT @limit`
  ).all({ ...scope, marker: STOP_MARKER_LIKE, limit: boundedLimit }) as PeekableRow[]

  const conversations: PeekableConversationSummary[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    relation:
      row.id === self.handoff_from_id
        ? 'parent'
        : row.handoff_from_id === conversationId
          ? 'spin-off'
          : 'group',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    firstUserPromptPreview: formatPeekPreview(row.firstUserPrompt),
    messageCount: row.messageCount,
    status: row.runStatus ?? 'idle',
    spinOffSource: parseSpinOffSource(row.spin_off_source)
  }))

  return { conversations, total: countRow.total, truncated: countRow.total > conversations.length }
}

/** True when `conversationId` has anything to peek at: a Chat Group, a parent, or a spin-off. */
export function hasPeekableConversations(projectPath: string, conversationId: string): boolean {
  const db = getChatDatabase(projectPath)
  const row = stmt(
    db,
    `SELECT 1 AS ok FROM conversations c
     WHERE c.id = @id AND (
       c.group_id IS NOT NULL
       OR c.handoff_from_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM conversations k WHERE k.handoff_from_id = c.id)
     )`
  ).get({ id: conversationId }) as { ok: number } | undefined
  return row !== undefined
}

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
  agent_brand: string | null
  agent_model: string | null
  rewind_point: string | null
  sortOrder: number
  unfinished: number
}

/** Where a row stands in its chat. Older databases can hold rows that share a sortOrder. */
interface RowPosition {
  sortOrder: number
  rowId: number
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
    agentBrand: row.agent_brand ?? null,
    agentModel: row.agent_model ?? null,
    ...(row.rewind_point && { rewindPoint: JSON.parse(row.rewind_point) as RewindPoint }),
    sortOrder: row.sortOrder,
    ...(row.unfinished ? { unfinished: true } : {}),
    parts: partRows.map(partRowToPart)
  }
}

/** A chat's preview: its newest finished message. A stop marker is bookkeeping, not a message. */
const PREVIEW_SQL = `(
  SELECT content FROM messages WHERE conversationId = @id
    AND content NOT LIKE @marker AND unfinished = 0
  ORDER BY sortOrder DESC, rowid DESC LIMIT 1
)`

function insertMessageRow(
  db: Database.Database,
  conversationId: string,
  input: CreateMessageInput,
  sortOrder: number,
  unfinished: 0 | 1
): void {
  stmt(
    db,
    `INSERT INTO messages (id, conversationId, role, content, displayContent, timestamp, terminalId, agentLabel, agentIcon, agent_brand, agent_model, rewind_point, sortOrder, unfinished)
     VALUES (@id, @conversationId, @role, @content, @displayContent, @timestamp, @terminalId, @agentLabel, @agentIcon, @agentBrand, @agentModel, @rewindPoint, @sortOrder, @unfinished)`
  ).run({
    id: input.id,
    conversationId,
    role: input.role,
    content: input.content,
    displayContent: input.displayContent ?? null,
    timestamp: input.timestamp,
    terminalId: input.terminalId ?? null,
    agentLabel: input.agentLabel ?? null,
    agentIcon: input.agentIcon ?? null,
    agentBrand: input.agentBrand ?? null,
    agentModel: input.agentModel ?? null,
    rewindPoint: input.rewindPoint ? JSON.stringify(input.rewindPoint) : null,
    sortOrder,
    unfinished
  })
}

function insertParts(
  db: Database.Database,
  messageId: string,
  parts: readonly ChatMessagePart[],
  from = 0
): void {
  const insert = stmt(
    db,
    `INSERT INTO message_parts (messageId, partIndex, type, data)
     VALUES (@messageId, @partIndex, @type, @data)`
  )
  parts.forEach(({ type, ...data }, i) =>
    insert.run({ messageId, partIndex: from + i, type, data: JSON.stringify(data) })
  )
}

/**
 * The place of a new message: in front of the first of `before` that is saved, moving that row and
 * the ones after it down by one, or else at the end. Rows are numbered here because the renderer
 * also holds messages that are not saved yet, so its positions do not match these.
 */
function claimSortOrder(
  db: Database.Database,
  conversationId: string,
  before: readonly string[] = []
): number {
  const next = stmt(
    db,
    `SELECT sortOrder, rowid AS rowId FROM messages
     WHERE conversationId = ? AND id IN (SELECT value FROM json_each(?))
     ORDER BY sortOrder, rowid LIMIT 1`
  ).get(conversationId, JSON.stringify(before)) as RowPosition | undefined
  if (!next) {
    const { last } = stmt(
      db,
      'SELECT MAX(sortOrder) AS last FROM messages WHERE conversationId = ?'
    ).get(conversationId) as { last: number | null }
    return last === null ? 0 : last + 1
  }
  stmt(
    db,
    `UPDATE messages SET sortOrder = sortOrder + 1
     WHERE conversationId = ? AND (sortOrder, rowid) >= (?, ?)`
  ).run(conversationId, next.sortOrder, next.rowId)
  return next.sortOrder
}

export function createMessage(
  projectPath: string,
  conversationId: string,
  input: CreateMessageInput
): PersistedChatMessage {
  const db = getChatDatabase(projectPath)

  let sortOrder = 0
  const run = db.transaction(() => {
    // A finished reply takes the place of the rows saved while it was being written.
    const unfinished = stmt(
      db,
      'DELETE FROM messages WHERE id = ? AND unfinished = 1 RETURNING sortOrder'
    ).get(input.id) as { sortOrder: number } | undefined
    sortOrder = unfinished?.sortOrder ?? claimSortOrder(db, conversationId, input.before)
    insertMessageRow(db, conversationId, input, sortOrder, 0)
    insertParts(db, input.id, input.parts ?? [])

    // Maintain the denormalized summary columns (012) in the same transaction.
    // The preview re-derives from the highest-sortOrder message (an O(1) seek on
    // idx_messages_conversation) so an out-of-order insert can't corrupt it.
    stmt(
      db,
      `UPDATE conversations SET
         updatedAt = CASE WHEN @counted THEN @now ELSE updatedAt END,
         messageCount = messageCount + @counted,
         lastMessagePreview = ${PREVIEW_SQL}
       WHERE id = @id`
    ).run({
      now: Date.now(),
      id: conversationId,
      // A stop marker is bookkeeping, not a message: it neither counts nor previews, and one added
      // when an old chat is opened does not move the chat up the list.
      counted: input.content.startsWith(STOP_MARKER_PREFIX) ? 0 : 1,
      marker: STOP_MARKER_LIKE
    })
  })

  try {
    run()
  } catch (err) {
    // Synthetic sessions (executor `exec-*` keys) have no conversations row.
    // Match upsertAgentRun: FK miss is non-fatal so executor turns don't spam IPC.
    const code = (err as { code?: string } | null)?.code
    const message = err instanceof Error ? err.message : String(err)
    if (code === 'SQLITE_CONSTRAINT_FOREIGNKEY' || message.includes('FOREIGN KEY')) {
      // Warn so it reaches diagnostics.jsonl: the renderer never persists
      // executor sessions, so a miss here means a message was lost.
      console.warn('[chat-db] createMessage skipped — conversation missing:', conversationId)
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
        agentBrand: input.agentBrand ?? null,
        agentModel: input.agentModel ?? null,
        sortOrder,
        parts: input.parts ?? []
      }
    }
    throw err
  }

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
    agentBrand: input.agentBrand ?? null,
    agentModel: input.agentModel ?? null,
    sortOrder,
    parts: input.parts ?? []
  }
}

/**
 * Save a reply that is still being written: its row, marked unfinished, and `input.parts` from
 * index `fromPart` on. `createMessage` replaces it with the finished reply. False when the parts
 * before `fromPart` are not there, so the caller has to save the whole reply again.
 */
export function saveUnfinishedMessage(
  projectPath: string,
  conversationId: string,
  input: CreateMessageInput,
  fromPart: number
): boolean {
  const db = getChatDatabase(projectPath)
  let saved = true
  db.transaction(() => {
    const row = stmt(db, 'SELECT unfinished FROM messages WHERE id = ?').get(input.id) as
      { unfinished: number } | undefined
    if (row && !row.unfinished) return
    if (!row) {
      if (fromPart > 0) {
        saved = false
        return
      }
      insertMessageRow(
        db,
        conversationId,
        input,
        claimSortOrder(db, conversationId, input.before),
        1
      )
    }
    stmt(db, 'DELETE FROM message_parts WHERE messageId = ? AND partIndex >= ?').run(
      input.id,
      fromPart
    )
    insertParts(db, input.id, input.parts ?? [], fromPart)
  })()
  return saved
}

/**
 * Update an existing message's flat content and structured parts in place
 * (e.g. a late background tool result landing after turn end). Leaves
 * `messageCount` untouched while refreshing `updatedAt` and preview.
 */
export function updateMessage(
  projectPath: string,
  conversationId: string,
  input: { id: string; content: string; parts?: CreateMessageInput['parts'] }
): boolean {
  const db = getChatDatabase(projectPath)
  const updateMsg = stmt(
    db,
    `UPDATE messages SET content = @content WHERE id = @id AND conversationId = @conversationId`
  )
  const deleteParts = stmt(db, 'DELETE FROM message_parts WHERE messageId = ?')
  const run = db.transaction(() => {
    const info = updateMsg.run({
      id: input.id,
      conversationId,
      content: input.content
    })
    if (info.changes === 0) return false
    if (input.parts) {
      deleteParts.run(input.id)
      insertParts(db, input.id, input.parts)
    }
    stmt(
      db,
      `UPDATE conversations SET
         updatedAt = @now,
         lastMessagePreview = ${PREVIEW_SQL}
       WHERE id = @id`
    ).run({
      now: Date.now(),
      id: conversationId,
      marker: STOP_MARKER_LIKE
    })
    return true
  })

  return run()
}

export function countConversationMessages(projectPath: string, conversationId: string): number {
  const db = getChatDatabase(projectPath)
  const row = stmt(
    db,
    'SELECT COUNT(*) AS count FROM messages WHERE conversationId = ? AND content NOT LIKE ? AND unfinished = 0'
  ).get(conversationId, STOP_MARKER_LIKE) as { count: number }
  return row.count
}

export function getMessagesByConversation(
  projectPath: string,
  conversationId: string
): PersistedChatMessage[]
export function getMessagesByConversation(
  projectPath: string,
  conversationId: string,
  options: ChatMessagesPageOptions
): ChatMessagesPage
export function getMessagesByConversation(
  projectPath: string,
  conversationId: string,
  options?: ChatMessagesPageOptions
): PersistedChatMessage[] | ChatMessagesPage {
  const db = getChatDatabase(projectPath)

  if (options) {
    return getMessagesPage(db, conversationId, options)
  }

  const messageRows = stmt(
    db,
    'SELECT * FROM messages WHERE conversationId = ? AND unfinished = 0 ORDER BY sortOrder, rowid'
  ).all(conversationId) as MessageRow[]

  if (messageRows.length === 0) return []

  const partRows = stmt(
    db,
    'SELECT * FROM message_parts WHERE messageId IN (SELECT id FROM messages WHERE conversationId = ?) ORDER BY messageId, partIndex ASC'
  ).all(conversationId) as MessagePartRow[]

  const partsByMessage = new Map<string, MessagePartRow[]>()
  for (const row of partRows) {
    const arr = partsByMessage.get(row.messageId)
    if (arr) {
      arr.push(row)
    } else {
      partsByMessage.set(row.messageId, [row])
    }
  }

  return withAnswers(
    db,
    messageRows.map((msg) => rowToMessage(msg, partsByMessage.get(msg.id) ?? []))
  )
}

/**
 * Cursor-paged read: walks `(sortOrder, rowid)` descending from the newest, with the cursor as an
 * EXCLUSIVE upper bound, then reverses to ascending. Fetches limit+1 rows so `hasMore` needs no
 * second query, and bounds the parts load to the page's message ids.
 */
function getMessagesPage(
  db: Database.Database,
  conversationId: string,
  options: ChatMessagesPageOptions
): ChatMessagesPage {
  const limit = Math.max(1, Math.floor(options.limit ?? CHAT_MESSAGES_PAGE_SIZE))
  // Row ids start at 1, so 0 leaves out every row at that position.
  const { beforeSortOrder, beforeRowId = 0 } = options
  const unfinished = options.unfinished ? 1 : 0

  const probeRows = (
    beforeSortOrder !== undefined
      ? stmt(
          db,
          `SELECT rowid AS rowId, * FROM messages
           WHERE conversationId = ? AND unfinished <= ? AND (sortOrder, rowid) < (?, ?)
           ORDER BY sortOrder DESC, rowid DESC LIMIT ?`
        ).all(conversationId, unfinished, beforeSortOrder, beforeRowId, limit + 1)
      : stmt(
          db,
          `SELECT rowid AS rowId, * FROM messages WHERE conversationId = ? AND unfinished <= ?
           ORDER BY sortOrder DESC, rowid DESC LIMIT ?`
        ).all(conversationId, unfinished, limit + 1)
  ) as (MessageRow & RowPosition)[]

  const hasMore = probeRows.length > limit
  // Descending → the first `limit` rows are the page; reverse to ascending.
  const messageRows = probeRows.slice(0, limit).reverse()

  if (messageRows.length === 0) {
    return { messages: [], hasMore: false, nextBeforeSortOrder: null, nextBeforeRowId: null }
  }

  const partRows = stmt(
    db,
    'SELECT * FROM message_parts WHERE messageId IN (SELECT value FROM json_each(?)) ORDER BY messageId, partIndex ASC'
  ).all(JSON.stringify(messageRows.map((msg) => msg.id))) as MessagePartRow[]

  const partsByMessage = new Map<string, MessagePartRow[]>()
  for (const row of partRows) {
    const arr = partsByMessage.get(row.messageId)
    if (arr) {
      arr.push(row)
    } else {
      partsByMessage.set(row.messageId, [row])
    }
  }

  return {
    messages: withAnswers(
      db,
      messageRows.map((msg) => rowToMessage(msg, partsByMessage.get(msg.id) ?? []))
    ),
    hasMore,
    nextBeforeSortOrder: messageRows[0].sortOrder,
    nextBeforeRowId: messageRows[0].rowId
  }
}

export function deleteMessage(projectPath: string, messageId: string): void {
  const db = getChatDatabase(projectPath)
  const owner = stmt(
    db,
    'SELECT conversationId, content, unfinished FROM messages WHERE id = ?'
  ).get(messageId) as { conversationId: string; content: string; unfinished: number } | undefined
  if (!owner) return

  // Delete + summary-column maintenance (012) in one transaction. The preview
  // is recomputed unconditionally — it's an O(1) indexed seek, and that covers
  // the "deleted message was the latest" case without a comparison.
  db.transaction(() => {
    stmt(db, 'DELETE FROM messages WHERE id = ?').run(messageId)
    stmt(
      db,
      `UPDATE conversations SET
         messageCount = MAX(messageCount - @counted, 0),
         lastMessagePreview = ${PREVIEW_SQL}
       WHERE id = @id`
    ).run({
      id: owner.conversationId,
      // A stop marker or an unfinished reply was never counted, so it takes nothing off.
      counted: owner.unfinished || owner.content.startsWith(STOP_MARKER_PREFIX) ? 0 : 1,
      marker: STOP_MARKER_LIKE
    })
  })()
}

export function setRewindPoint(projectPath: string, messageId: string, point: RewindPoint): void {
  stmt(getChatDatabase(projectPath), 'UPDATE messages SET rewind_point = ? WHERE id = ?').run(
    JSON.stringify(point),
    messageId
  )
}

/**
 * Delete several messages and save the session ids that go with the rest. `keep` puts them away as
 * an earlier answer first. One transaction: a crash leaves the whole turn and its old session, or
 * neither.
 */
export function deleteMessages(
  projectPath: string,
  conversationId: string,
  messageIds: readonly string[],
  sessionIds?: Record<string, string>,
  keep?: KeptAnswer
): void {
  const db = getChatDatabase(projectPath)
  db.transaction(() => {
    if (keep) keepAnswer(db, conversationId, messageIds, keep)
    for (const id of messageIds) deleteMessage(projectPath, id)
    updateConversation(projectPath, conversationId, { sessionIds })
  })()
}

type KeptMessages = Pick<ShownAnswer, 'before' | 'after'>

function keepAnswer(
  db: Database.Database,
  conversationId: string,
  messageIds: readonly string[],
  { questionId, sessionIds, placement, changedFiles }: KeptAnswer
): void {
  const rows = stmt(
    db,
    'SELECT * FROM messages WHERE id IN (SELECT value FROM json_each(?)) ORDER BY sortOrder'
  ).all(JSON.stringify(messageIds)) as MessageRow[]
  const parts = stmt(db, 'SELECT * FROM message_parts WHERE messageId = ? ORDER BY partIndex')
  const { sortOrder } = stmt(db, 'SELECT sortOrder FROM messages WHERE id = ?').get(
    questionId
  ) as Pick<MessageRow, 'sortOrder'>
  const saved = rows.map((row) => rowToMessage(row, parts.all(row.id) as MessagePartRow[]))
  const messages: KeptMessages = {
    before: saved.filter((m) => m.sortOrder < sortOrder),
    after: saved.filter((m) => m.sortOrder > sortOrder)
  }
  stmt(
    db,
    `INSERT INTO answer_versions
       (conversation_id, question_id, position, messages, session_ids, placement, changed_files)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    conversationId,
    questionId,
    shownPosition(answerRows(db, [questionId])),
    JSON.stringify(messages),
    JSON.stringify(sessionIds),
    placement && JSON.stringify(placement),
    JSON.stringify(changedFiles)
  )
}

interface AnswerRow {
  id: number
  question_id: string
  position: number
  changed_files: string
}

function answerRows(db: Database.Database, questionIds: readonly string[]): AnswerRow[] {
  return stmt(
    db,
    `SELECT id, question_id, position, changed_files FROM answer_versions
     WHERE question_id IN (SELECT value FROM json_each(?)) ORDER BY position`
  ).all(JSON.stringify(questionIds)) as AnswerRow[]
}

function shownPosition(kept: readonly AnswerRow[]): number {
  const gap = kept.findIndex((row, i) => row.position !== i + 1)
  return (gap === -1 ? kept.length : gap) + 1
}

function answersOf(kept: readonly AnswerRow[]): AnswerVersions | undefined {
  if (!kept.length) return undefined
  const files = kept.flatMap((row) => JSON.parse(row.changed_files) as string[])
  return {
    shown: shownPosition(kept),
    total: kept.length + 1,
    ...(files.length && { otherFiles: [...new Set(files)] })
  }
}

function withAnswers(
  db: Database.Database,
  messages: PersistedChatMessage[]
): PersistedChatMessage[] {
  const questions = messages.filter((m) => m.role === 'user')
  const rows = answerRows(
    db,
    questions.map((m) => m.id)
  )
  if (!rows.length) return messages
  for (const question of questions) {
    const answers = answersOf(rows.filter((row) => row.question_id === question.id))
    if (answers) question.answers = answers
  }
  return messages
}

/** Null, with nothing changed, when that answer isn't one that was put away. */
export function showAnswer(
  projectPath: string,
  conversationId: string,
  questionId: string,
  version: number,
  messageIds: readonly string[],
  keep?: KeptAnswer
): ShownAnswer | null {
  const db = getChatDatabase(projectPath)
  const kept = answerRows(db, [questionId])
  const next = kept.find((row) => row.position === version)
  if (!next) return null
  const { messages, session_ids, placement } = stmt(
    db,
    'SELECT messages, session_ids, placement FROM answer_versions WHERE id = ?'
  ).get(next.id) as { messages: string; session_ids: string; placement: string | null }
  const { before, after } = JSON.parse(messages) as KeptMessages
  const sessionIds = JSON.parse(session_ids) as Record<string, string>
  const place = parsePlacement(placement)

  db.transaction(() => {
    if (keep) keepAnswer(db, conversationId, messageIds, keep)
    else {
      stmt(
        db,
        'UPDATE answer_versions SET position = position - 1 WHERE question_id = ? AND position > ?'
      ).run(questionId, shownPosition(kept))
    }
    stmt(db, 'DELETE FROM answer_versions WHERE id = ?').run(next.id)
    for (const id of messageIds) deleteMessage(projectPath, id)
    for (const m of before) createMessage(projectPath, conversationId, asInput(m, [questionId]))
    for (const m of after) createMessage(projectPath, conversationId, asInput(m))
    updateConversation(projectPath, conversationId, {
      sessionIds,
      ...(place && { placement: place })
    })
  })()
  const answers = answersOf(answerRows(db, [questionId]))
  return { before, after, sessionIds, placement: place, ...(answers && { answers }) }
}

function asInput(m: PersistedChatMessage, before?: readonly string[]): CreateMessageInput {
  return {
    ...m,
    displayContent: m.displayContent ?? undefined,
    terminalId: m.terminalId ?? undefined,
    agentLabel: m.agentLabel ?? undefined,
    agentIcon: m.agentIcon ?? undefined,
    agentBrand: m.agentBrand ?? undefined,
    agentModel: m.agentModel ?? undefined,
    before
  }
}

/**
 * Fold a conversation's older messages into one summary, which takes the first folded message's
 * place. One transaction: a crash part-way leaves the thread as it was, never with messages folded
 * and no summary, and the writes commit once.
 */
export function compactConversationMessages(
  projectPath: string,
  conversationId: string,
  foldIds: readonly string[],
  summary: Omit<CreateMessageInput, 'before'>
): void {
  const db = getChatDatabase(projectPath)
  const has = stmt(db, 'SELECT 1 FROM messages WHERE id = ? AND conversationId = ?')
  db.transaction(() => {
    if (!foldIds.some((id) => has.get(id, conversationId))) return
    // createMessage / deleteMessage nest their own transactions as savepoints.
    createMessage(projectPath, conversationId, { ...summary, before: foldIds })
    for (const id of foldIds) deleteMessage(projectPath, id)
  })()
}

// Non-destructive, unlike compactConversationMessages: a checkpoint points at the last message it
// stands in for, and every message stays.

interface CompactionCheckpointRow {
  id: string
  conversation_id: string
  up_to_message_id: string
  summary: string
  trigger: string
  pre_tokens: number | null
  post_tokens: number | null
  model: string | null
  created_at: number
  updated_at: number
}

function rowToCheckpoint(row: CompactionCheckpointRow): CompactionCheckpoint {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    upToMessageId: row.up_to_message_id,
    summary: row.summary,
    trigger: row.trigger === 'manual' || row.trigger === 'detected' ? row.trigger : 'auto',
    preTokens: row.pre_tokens,
    postTokens: row.post_tokens,
    model: row.model,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getCompactionCheckpoint(db: Database.Database, id: string): CompactionCheckpoint | null {
  const row = stmt(db, 'SELECT * FROM chat_compaction_checkpoints WHERE id = ?').get(id) as
    CompactionCheckpointRow | undefined
  return row ? rowToCheckpoint(row) : null
}

/** One checkpoint by id, or null when it is gone. */
export function getCompactionCheckpointById(
  projectPath: string,
  id: string
): CompactionCheckpoint | null {
  return getCompactionCheckpoint(getChatDatabase(projectPath), id)
}

export function insertCompactionCheckpoint(
  projectPath: string,
  input: CreateCompactionCheckpointInput
): CompactionCheckpoint {
  const db = getChatDatabase(projectPath)
  const now = Date.now()
  const checkpoint: CompactionCheckpoint = {
    id: crypto.randomUUID(),
    conversationId: input.conversationId,
    upToMessageId: input.upToMessageId,
    summary: input.summary,
    trigger: input.trigger ?? 'auto',
    preTokens: input.preTokens ?? null,
    postTokens: input.postTokens ?? null,
    model: input.model ?? null,
    createdAt: now,
    updatedAt: now
  }
  stmt(
    db,
    `INSERT INTO chat_compaction_checkpoints
       (id, conversation_id, up_to_message_id, summary, trigger, pre_tokens, post_tokens, model, created_at, updated_at)
     VALUES
       (@id, @conversationId, @upToMessageId, @summary, @trigger, @preTokens, @postTokens, @model, @createdAt, @updatedAt)`
  ).run(checkpoint)
  return checkpoint
}

/** The conversation's newest checkpoint, the one a replay starts from. */
export function getLatestCompactionCheckpoint(
  projectPath: string,
  conversationId: string
): CompactionCheckpoint | null {
  const db = getChatDatabase(projectPath)
  const row = stmt(
    db,
    `SELECT * FROM chat_compaction_checkpoints WHERE conversation_id = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`
  ).get(conversationId) as CompactionCheckpointRow | undefined
  return row ? rowToCheckpoint(row) : null
}

/** Edit a checkpoint (the user corrected its summary). Null when it is gone. */
export function updateCompactionCheckpoint(
  projectPath: string,
  id: string,
  updates: UpdateCompactionCheckpointInput
): CompactionCheckpoint | null {
  const db = getChatDatabase(projectPath)
  const sets = ['updated_at = @updatedAt']
  const params: Record<string, unknown> = { id, updatedAt: Date.now() }
  if (updates.summary !== undefined) {
    sets.push('summary = @summary')
    params.summary = updates.summary
  }
  if (updates.postTokens !== undefined) {
    sets.push('post_tokens = @postTokens')
    params.postTokens = updates.postTokens
  }
  db.prepare(`UPDATE chat_compaction_checkpoints SET ${sets.join(', ')} WHERE id = @id`).run(params)
  return getCompactionCheckpoint(db, id)
}

/** Count one more compaction on the conversation; returns the new count (0 when it is gone). */
export function incrementCompactionCount(projectPath: string, conversationId: string): number {
  const db = getChatDatabase(projectPath)
  stmt(db, 'UPDATE conversations SET compaction_count = compaction_count + 1 WHERE id = ?').run(
    conversationId
  )
  const row = stmt(db, 'SELECT compaction_count FROM conversations WHERE id = ?').get(
    conversationId
  ) as { compaction_count: number } | undefined
  return row?.compaction_count ?? 0
}

/**
 * Turn raw text into a valid FTS5 MATCH expression: `-`, `:` and quotes are FTS syntax, so
 * everyday queries raise `fts5: syntax error`. Quoting each whitespace-separated token as a phrase
 * keeps characters literal and the implicit AND between tokens.
 */
function toFtsMatchQuery(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => `"${token.replace(/"/g, '""')}"`)
    .join(' ')
}

export function searchMessages(
  projectPath: string,
  query: string,
  opts: SearchMessagesOptions = {}
): ChatSearchResult[] {
  const match = toFtsMatchQuery(query)
  // An all-whitespace query has no tokens to match; MATCH '' is a syntax error.
  if (!match) return []

  const db = getChatDatabase(projectPath)

  const params: unknown[] = [match]
  // Stop markers are rows in the index too; they are not text anyone wrote.
  let where = 'messages_fts MATCH ? AND m.content NOT LIKE ?'
  params.push(STOP_MARKER_LIKE)
  if (opts.conversationId) {
    where += ' AND m.conversationId = ?'
    params.push(opts.conversationId)
  }
  if (opts.role) {
    where += ' AND m.role = ?'
    params.push(opts.role)
  }

  let limit = ''
  if (opts.limit !== undefined) {
    limit = ' LIMIT ?'
    params.push(opts.limit)
  }

  const rows = db
    .prepare(
      `SELECT m.id AS messageId, m.conversationId, c.title AS conversationTitle,
              snippet(messages_fts, 0, '<mark>', '</mark>', '…', 48) AS snippet,
              m.timestamp, m.role${opts.includeContent ? ', m.content' : ''}
       FROM messages_fts fts
       JOIN messages m ON m.rowid = fts.rowid
       JOIN conversations c ON c.id = m.conversationId
       WHERE ${where}
       ORDER BY fts.rank${limit}`
    )
    .all(...params) as ChatSearchResult[]

  return rows
}

interface AgentRunRow {
  conversation_id: string
  model: string
  agent_label: string
  agent_icon: string | null
  worktree_id: string | null
  branch: string
  status: string
  cost_usd: number
  turn_count: number
  files_changed: number
  input_tokens: number | null
  output_tokens: number | null
  cache_read_tokens: number | null
  cache_create_tokens: number | null
  usage_source: string | null
  credits_used: number | null
  credit_unit: string | null
  tool_calls: number | null
  tool_errors: number | null
  busy_ms: number | null
  waiting_ms: number | null
  diff_files: number | null
  lines_added: number | null
  lines_removed: number | null
  started_at: string | null
  updated_at: string | null
}

function rowToAgentRun(row: AgentRunRow): PersistedAgentRun {
  return {
    conversationId: row.conversation_id,
    model: row.model,
    agentLabel: row.agent_label,
    agentIcon: row.agent_icon,
    worktreeId: row.worktree_id,
    branch: row.branch,
    status: row.status,
    costUsd: row.cost_usd,
    turnCount: row.turn_count,
    filesChanged: row.files_changed,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cacheReadTokens: row.cache_read_tokens,
    cacheCreateTokens: row.cache_create_tokens,
    usageSource: row.usage_source as UsageSource | null,
    creditsUsed: row.credits_used,
    creditUnit: row.credit_unit,
    toolCalls: row.tool_calls,
    toolErrors: row.tool_errors,
    busyMs: row.busy_ms,
    waitingMs: row.waiting_ms,
    diffFiles: row.diff_files,
    linesAdded: row.lines_added,
    linesRemoved: row.lines_removed,
    startedAt: row.started_at,
    updatedAt: row.updated_at
  }
}

/**
 * Insert or update a run aggregate keyed by (conversation_id, model), so a model switch upserts a
 * distinct run rather than overwriting the previous model's.
 */
export function upsertAgentRun(projectPath: string, input: UpsertAgentRunInput): void {
  const db = getChatDatabase(projectPath)
  try {
    stmt(
      db,
      `INSERT INTO agent_runs (
         conversation_id, model, agent_label, agent_icon, worktree_id, branch, status,
         cost_usd, turn_count, files_changed, input_tokens, output_tokens,
         cache_read_tokens, cache_create_tokens, usage_source, credits_used, credit_unit,
         tool_calls, tool_errors, busy_ms, waiting_ms, diff_files, lines_added,
         lines_removed, started_at, updated_at
       ) VALUES (
         @conversationId, @model, @agentLabel, @agentIcon, @worktreeId, @branch, @status,
         @costUsd, @turnCount, @filesChanged, @inputTokens, @outputTokens,
         @cacheReadTokens, @cacheCreateTokens, @usageSource, @creditsUsed, @creditUnit,
         @toolCalls, @toolErrors, @busyMs, @waitingMs, @diffFiles, @linesAdded,
         @linesRemoved, @startedAt, @updatedAt
       )
       ON CONFLICT(conversation_id, model) DO UPDATE SET
         agent_label   = excluded.agent_label,
         agent_icon    = excluded.agent_icon,
         worktree_id   = excluded.worktree_id,
         branch        = excluded.branch,
         status        = excluded.status,
         cost_usd      = excluded.cost_usd,
         turn_count    = excluded.turn_count,
         files_changed = excluded.files_changed,
         input_tokens        = excluded.input_tokens,
         output_tokens       = excluded.output_tokens,
         cache_read_tokens   = excluded.cache_read_tokens,
         cache_create_tokens = excluded.cache_create_tokens,
         usage_source        = excluded.usage_source,
         credits_used        = excluded.credits_used,
         credit_unit         = excluded.credit_unit,
         tool_calls          = excluded.tool_calls,
         tool_errors         = excluded.tool_errors,
         busy_ms             = excluded.busy_ms,
         waiting_ms          = excluded.waiting_ms,
         diff_files          = excluded.diff_files,
         lines_added         = excluded.lines_added,
         lines_removed       = excluded.lines_removed,
         started_at    = excluded.started_at,
         updated_at    = excluded.updated_at`
    ).run({
      conversationId: input.conversationId,
      model: input.model,
      agentLabel: input.agentLabel,
      agentIcon: input.agentIcon ?? null,
      worktreeId: input.worktreeId ?? null,
      branch: input.branch,
      status: input.status,
      costUsd: input.costUsd,
      turnCount: input.turnCount,
      filesChanged: input.filesChanged,
      inputTokens: input.inputTokens ?? null,
      outputTokens: input.outputTokens ?? null,
      cacheReadTokens: input.cacheReadTokens ?? null,
      cacheCreateTokens: input.cacheCreateTokens ?? null,
      usageSource: input.usageSource ?? null,
      creditsUsed: input.creditsUsed ?? null,
      creditUnit: input.creditUnit ?? null,
      toolCalls: input.toolCalls ?? null,
      toolErrors: input.toolErrors ?? null,
      busyMs: input.busyMs ?? null,
      waitingMs: input.waitingMs ?? null,
      diffFiles: input.diffFiles ?? null,
      linesAdded: input.linesAdded ?? null,
      linesRemoved: input.linesRemoved ?? null,
      startedAt: input.startedAt ?? null,
      updatedAt: input.updatedAt ?? null
    })
  } catch (err) {
    // A FK miss (conversation not yet persisted) is non-fatal — the run will be
    // re-upserted on its next metric change once the conversation row exists.
    if (!(err instanceof Error) || !err.message.includes('FOREIGN KEY')) throw err
  }
}

/**
 * Delete a single run aggregate, identified by its (conversation, model) key.
 * Removes only the run record — the conversation and its messages are untouched.
 */
export function deleteAgentRun(projectPath: string, conversationId: string, model: string): void {
  const db = getChatDatabase(projectPath)
  stmt(db, 'DELETE FROM agent_runs WHERE conversation_id = ? AND model = ?').run(
    conversationId,
    model
  )
}

/** What a conversation has cost so far, across every model it ran on (USD). */
export function getConversationCostUsd(projectPath: string, conversationId: string): number {
  const db = getChatDatabase(projectPath)
  const row = stmt(
    db,
    'SELECT COALESCE(SUM(cost_usd), 0) AS cost FROM agent_runs WHERE conversation_id = ?'
  ).get(conversationId) as { cost: number } | undefined
  return row?.cost ?? 0
}

/** All persisted run aggregates for the project, newest activity first. */
export function getAllAgentRuns(projectPath: string): PersistedAgentRun[] {
  const db = getChatDatabase(projectPath)
  const rows = stmt(db, 'SELECT * FROM agent_runs ORDER BY updated_at DESC').all() as AgentRunRow[]
  return rows.map(rowToAgentRun)
}

interface SubagentRunRow {
  conversationId: string
  taskId: string
  data: string
  updatedAt: number
}

/**
 * Parses `data` back into `{ task, steps }`, or returns null on corrupt JSON. That should never
 * happen, since only `upsertSubagentRun` writes `data`; a bad row is dropped rather than thrown,
 * as `parseComposerSelection` does in this file.
 */
function rowToSubagentRun(row: SubagentRunRow): PersistedSubagentRun | null {
  try {
    const parsed = JSON.parse(row.data) as {
      task: PersistedSubagentRun['task']
      steps: PersistedSubagentRun['steps']
    }
    return {
      conversationId: row.conversationId,
      taskId: row.taskId,
      task: parsed.task,
      steps: parsed.steps ?? [],
      updatedAt: row.updatedAt
    }
  } catch {
    // corrupt snapshot JSON in one row; dropped per-row (flood risk if logged per row)
    return null
  }
}

/**
 * Put a delegate's check verdict on its saved card. Main writes it because the
 * verdict can arrive with the chat closed; a missing row is a no-op.
 */
export function setSubagentRunChecks(
  projectPath: string,
  conversationId: string,
  taskId: string,
  checks: DelegateChecks
): void {
  stmt(
    getChatDatabase(projectPath),
    `UPDATE subagent_runs SET data = json_set(data, '$.task.checks', json(@checks))
     WHERE conversationId = @conversationId AND taskId = @taskId AND json_valid(data)`
  ).run({ conversationId, taskId, checks: JSON.stringify(checks) })
}

/**
 * Upserts a subagent `{ task, steps }` snapshot. Swallows FK misses (like upsertAgentRun)
 * because live parser events can fire before a conversation row exists (e.g. `exec-*` runs).
 */
export function upsertSubagentRun(projectPath: string, input: UpsertSubagentRunInput): void {
  const db = getChatDatabase(projectPath)
  try {
    stmt(
      db,
      `INSERT INTO subagent_runs (conversationId, taskId, data, status, updatedAt)
       VALUES (@conversationId, @taskId, @data, @status, @updatedAt)
       ON CONFLICT(conversationId, taskId) DO UPDATE SET
         data      = excluded.data,
         status    = excluded.status,
         updatedAt = excluded.updatedAt`
    ).run({
      conversationId: input.conversationId,
      taskId: input.taskId,
      data: JSON.stringify({ task: input.task, steps: input.steps }),
      // Kept beside the JSON so countSubagentRuns reads an index (021).
      status: input.task.status ?? '',
      updatedAt: Date.now()
    })
  } catch (err) {
    // A FK miss (conversation not yet persisted, or never will be — e.g. an
    // executor turn) is non-fatal, matching upsertAgentRun.
    if (!(err instanceof Error) || !err.message.includes('FOREIGN KEY')) throw err
  }
}

/**
 * Every conversation's persisted subagent counts, keyed by conversation id.
 * Corrupt rows are left out, as getSubagentRuns drops them; conversations with
 * none are absent.
 */
export function countSubagentRuns(projectPath: string): Record<string, SubagentRunCounts> {
  const db = getChatDatabase(projectPath)
  const rows = stmt(
    db,
    `SELECT conversationId,
              COUNT(*) AS total,
              SUM(status = 'failed') AS failed,
              SUM(status IN ('queued', 'running', 'abandoned')) AS interrupted
       FROM subagent_runs
       WHERE status IS NOT NULL
       GROUP BY conversationId`
  ).all() as ({ conversationId: string } & SubagentRunCounts)[]
  return Object.fromEntries(
    rows.map(({ conversationId, total, failed, interrupted }) => [
      conversationId,
      { total, failed, interrupted }
    ])
  )
}

/** What the chat's saved `kleron_delegate` call asked for, found by the job id in its result. */
export function savedDelegateInput(
  projectPath: string,
  conversationId: string,
  jobId: string
): unknown {
  const row = stmt(
    getChatDatabase(projectPath),
    `SELECT json_extract(ask.data, '$.toolInput') AS input
       FROM messages m
       JOIN message_parts reply ON reply.messageId = m.id AND reply.type = 'tool-result'
       JOIN message_parts ask ON ask.messageId = m.id AND ask.type = 'tool-use'
        AND json_extract(ask.data, '$.callId') = json_extract(reply.data, '$.callId')
      WHERE m.conversationId = @conversationId
        AND instr(reply.data, @jobId) > 0
        AND json_extract(ask.data, '$.toolName') LIKE '%kleron_delegate'
      LIMIT 1`
  ).get({ conversationId, jobId: `\\"${jobId}\\"` }) as { input: string | null } | undefined
  return row?.input ? JSON.parse(row.input) : null
}

/** All persisted subagent runs for one conversation. Corrupt rows are dropped. */
export function getSubagentRuns(
  projectPath: string,
  conversationId: string
): PersistedSubagentRun[] {
  const db = getChatDatabase(projectPath)
  const rows = stmt(db, 'SELECT * FROM subagent_runs WHERE conversationId = ?').all(
    conversationId
  ) as SubagentRunRow[]

  const result: PersistedSubagentRun[] = []
  for (const row of rows) {
    const parsed = rowToSubagentRun(row)
    if (parsed) result.push(parsed)
  }
  return result
}
