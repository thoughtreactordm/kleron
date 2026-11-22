/**
 * Kleron tool call → rich chat widget spec. Pure, so every widget family plugs
 * into one seam: `ChatToolCard` asks for a spec, `KleronToolWidget.vue` renders
 * it, and the raw result stays behind a toggle. Widgets read live store data;
 * the spec only says which object, plus the payload as a fallback snapshot.
 */

import type { SquadRouteOutcome } from '@shared/familiar/squadThread'
import { kleronOp } from './toolPartUi'

/** The slim card summary single-card tools echo back (see `kanbanCardSummary`). */
export interface CardSnapshot {
  title?: string
  status?: string
  priority?: string
  labels?: string[]
  order?: number
  /** Workstream tag; list reads carry it, single-card summaries don't. */
  workstream?: string
}

/** One row of a list widget; clipped rows have only the taskId. */
export interface CardRow {
  taskId: string
  snapshot?: CardSnapshot
}

/** The doc fields `wiki_read` / `wiki_create` / `wiki_update` echo back. */
export interface DocSnapshot {
  title?: string
  /** Absent when the result was clipped; the widget reads the doc instead. */
  body?: string
  /** Obsidian-style `tags` frontmatter (kept in `extra`). */
  tags?: string[]
}

/** One `wiki_search` hit; clipped hits have only the name. */
export interface DocHit {
  name: string
  title?: string
  excerpt?: string
}

/** One workstream row; clipped rows have only the tag. */
export interface WorkstreamRow {
  tag: string
  /** Payload fields, rendered when the registry no longer has the stream. */
  snapshot?: { name?: string; color?: string }
}

export type ConsoleLevel = 'debug' | 'info' | 'log' | 'warn' | 'error'

/** One preview console line (`PreviewConsoleEntry`). */
export interface ConsoleRow {
  level: ConsoleLevel
  text: string
  source?: string
  line?: number
}

/** One preview network request (`PreviewNetworkEntry`, headers dropped). */
export interface NetworkRow {
  method: string
  url: string
  status?: number
  failed: boolean
  failureText?: string
  durationMs?: number
}

/** One `chat_search` hit (`ChatSearchResult`). */
export interface ChatHit {
  conversationId: string
  messageId: string
  title?: string
  /** FTS snippet; matches are wrapped in `<mark>`. */
  snippet?: string
  role?: string
  timestamp?: string
}

/** One `workspace_info` folder. */
export interface WorkspaceFolder {
  name: string
  path: string
  available: boolean
  isPmRoot: boolean
  isActiveRepo: boolean
  /** Absent when the folder isn't a git repo. */
  branch?: string
  dirty?: boolean
  worktrees: number
}

export type WidgetSpec =
  | {
      kind: 'card'
      taskId: string
      /** Payload fields, rendered while the board loads or when it can't. */
      snapshot?: CardSnapshot
      /** Column the card left (`move_card`'s `previousStatus`). */
      from?: string
    }
  | {
      kind: 'card-list'
      /** In result order (column, then position). */
      rows: CardRow[]
      /** The result was cut off, so later cards are missing. */
      clipped: boolean
    }
  | {
      kind: 'doc'
      /** Vault-relative doc name. */
      name: string
      snapshot?: DocSnapshot
    }
  | {
      kind: 'doc-hits'
      /** Best match first. */
      hits: DocHit[]
      /** The result was cut off, so later hits are missing. */
      clipped: boolean
    }
  | {
      kind: 'workstreams'
      /** Registry order for a list; one row for create/update. */
      rows: WorkstreamRow[]
      /** The result was cut off, so later streams are missing. */
      clipped: boolean
    }
  | {
      kind: 'console'
      /** False when no preview is running; `note` then says so. */
      running: boolean
      note?: string
      /** Problems first (errors, then warnings), each in time order. */
      rows: ConsoleRow[]
      errors: number
      warnings: number
      /** Matching lines in the buffer, before the result cap. */
      total: number
      /** Lines the buffer evicted. */
      dropped: number
      clipped: boolean
    }
  | {
      kind: 'network'
      running: boolean
      note?: string
      /** Failures first, each in time order. */
      rows: NetworkRow[]
      failed: number
      /** Requests in the buffer, before the failed-only filter and cap. */
      total: number
      dropped: number
      clipped: boolean
    }
  | {
      kind: 'chat-hits'
      /** Best match first. */
      hits: ChatHit[]
      clipped: boolean
    }
  | {
      kind: 'workspace'
      name?: string
      /** Set when the active repo is a worktree rather than one of the folders. */
      worktree?: { path: string; branch?: string }
      folders: WorkspaceFolder[]
    }
  | {
      kind: 'progress'
      /** The full note; the header only fits its opening. */
      message: string
    }
  | {
      kind: 'settings'
      changes: { key: string; value: unknown }[]
      note?: string
    }
  | {
      kind: 'familiar-request'
      /** The request's feed card id (`request:<runId>`). */
      requestId: string
      /** What the chat handed over, for while the feed loads (or once the card is gone). */
      ask?: string
    }
  | {
      kind: 'dispatch'
      /** The chat `kleron_space_dispatch` started in the space. */
      chatId: string
      /** Its space; results from before WS35-25 carry only the name. */
      spaceId?: string
      space?: string
      /** The prompt it was sent. */
      prompt?: string
    }
  | {
      kind: 'handoff'
      /** The card `kleron_squad_file_card` filed into Agent To Do (R32). */
      taskId: string
      /** Its workstream id, e.g. `WS9-8`. */
      ref?: string
      title: string
    }
  | {
      kind: 'handback'
      /** The ask `kleron_squad_ask` filed into Needs you (§6.2, R14). */
      askId: string
      askKind: 'post' | 'delete' | 'spend' | 'stuck'
      /** Where it posts, what it deletes, or why it spends: the line's subject. */
      subject?: string
    }
  | {
      kind: 'squad-route'
      /** A message `kleron_squad_message` passed to the squad, and where it went (R12). */
      text: string
      outcome: SquadRouteOutcome
    }

/** Ops whose result is (or names) one kanban card. */
const SINGLE_CARD_OPS = new Set([
  'kanban_create_card',
  'kanban_update_card',
  'kanban_move_card',
  'kanban_get_card',
  'kanban_assign_to_me',
  'kanban_unassign',
  'task_status',
  'task_in_review',
  'task_blocked',
  'open_card'
])

/** Ops whose result lists kanban cards. */
const LIST_OPS = new Set(['kanban_list_cards', 'kanban_get_board'])

/** Ops whose result is one wiki doc (`WikiDoc`). */
const DOC_OPS = new Set(['wiki_read', 'wiki_create', 'wiki_update'])

/** Ops whose result is the workstream registry snapshot or one `Workstream`. */
const WORKSTREAM_OPS = new Set(['workstream_list', 'workstream_create', 'workstream_update'])

/**
 * Lifecycle/preview nudges ride after the payload as their own text blocks,
 * which the adapters join with newlines (see `nudgeBlocks`).
 */
const NUDGE = /\n+\[Kleron [a-z]+\] /

const TASK_ID = /"taskId"\s*:\s*"([^"]+)"/g

const TAG = /"tag"\s*:\s*"([^"]+)"/g

/** A doc or hit object opens on its `name` (`WikiDoc` and `WikiSearchResult` both lead with it). */
const DOC_NAME = /\{"name":("(?:[^"\\]|\\.)*")/g

function parseJson(content: string): unknown {
  try {
    return JSON.parse(content)
  } catch {
    return undefined
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined
}

function snapshotOf(payload: Record<string, unknown>): CardSnapshot {
  return {
    title: str(payload.title),
    status: str(payload.status),
    priority: str(payload.priority),
    labels: Array.isArray(payload.labels)
      ? payload.labels.filter((l): l is string => typeof l === 'string')
      : undefined,
    order: typeof payload.order === 'number' ? payload.order : undefined,
    workstream: str(payload.workstream)
  }
}

/** Every distinct `"taskId"` (or `pattern` capture) in a clipped payload, in order. */
function clippedIds(text: string, pattern = TASK_ID): string[] {
  return [...new Set(Array.from(text.matchAll(pattern), (m) => m[1]))]
}

function resolveList(payload: unknown, text: string, truncated: boolean): WidgetSpec | null {
  // list_cards returns the array; get_board wraps it ({ board, cards }) or is null.
  const cards = Array.isArray(payload) ? payload : isObject(payload) ? payload.cards : undefined
  if (Array.isArray(cards)) {
    const rows = cards.filter(isObject).flatMap((c): CardRow[] => {
      const taskId = str(c.taskId)
      return taskId ? [{ taskId, snapshot: snapshotOf(c) }] : []
    })
    return rows.length ? { kind: 'card-list', rows, clipped: false } : null
  }
  // A clipped list isn't JSON; the store hydrates the rows from their ids.
  if (payload !== undefined || !truncated) return null
  const rows = clippedIds(text).map((taskId) => ({ taskId }))
  return rows.length ? { kind: 'card-list', rows, clipped: true } : null
}

/** Every distinct doc `name` in a clipped payload, in order. */
function clippedDocNames(text: string): string[] {
  const names = Array.from(text.matchAll(DOC_NAME), (m) => str(parseJson(m[1])))
  return [...new Set(names.filter((n): n is string => !!n))]
}

/** `tags` frontmatter as a list, from either YAML form (`[a, b]` or `a b`). */
function tagsOf(extra: unknown): string[] | undefined {
  const tags = isObject(extra) ? extra.tags : undefined
  const list = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(/[,\s]+/) : []
  const out = list.filter((t): t is string => typeof t === 'string' && !!t)
  return out.length ? out : undefined
}

/** A `WikiDoc` (from the result or a later read) as a widget snapshot. */
export function docSnapshotOf(doc: {
  title?: unknown
  body?: unknown
  extra?: unknown
}): DocSnapshot {
  return {
    title: str(doc.title),
    body: typeof doc.body === 'string' ? doc.body : undefined,
    tags: tagsOf(doc.extra)
  }
}

function resolveDoc(
  payload: unknown,
  toolInput: Record<string, unknown> | undefined,
  text: string,
  truncated: boolean
): WidgetSpec | null {
  if (isObject(payload)) {
    const name = str(payload.name)
    return name ? { kind: 'doc', name, snapshot: docSnapshotOf(payload) } : null
  }
  // `null` is wiki_read's "not found"; only a clipped doc still names one.
  if (payload !== undefined || !truncated) return null
  const name = str(toolInput?.name) ?? clippedDocNames(text)[0]
  return name ? { kind: 'doc', name } : null
}

function resolveHits(payload: unknown, text: string, truncated: boolean): WidgetSpec | null {
  if (Array.isArray(payload)) {
    const hits = payload.filter(isObject).flatMap((h): DocHit[] => {
      const name = str(h.name)
      return name ? [{ name, title: str(h.title), excerpt: str(h.excerpt) }] : []
    })
    return hits.length ? { kind: 'doc-hits', hits, clipped: false } : null
  }
  if (payload !== undefined || !truncated) return null
  const hits = clippedDocNames(text).map((name) => ({ name }))
  return hits.length ? { kind: 'doc-hits', hits, clipped: true } : null
}

function resolveWorkstreams(payload: unknown, text: string, truncated: boolean): WidgetSpec | null {
  // list returns the snapshot ({ config, workstreams }); create/update one stream.
  const list = isObject(payload)
    ? Array.isArray(payload.workstreams)
      ? payload.workstreams
      : [payload]
    : undefined
  if (list) {
    const rows = list.filter(isObject).flatMap((w): WorkstreamRow[] => {
      const tag = str(w.tag)
      return tag ? [{ tag, snapshot: { name: str(w.name), color: str(w.color) } }] : []
    })
    return rows.length ? { kind: 'workstreams', rows, clipped: false } : null
  }
  if (payload !== undefined || !truncated) return null
  const rows = clippedIds(text, TAG).map((tag) => ({ tag }))
  return rows.length ? { kind: 'workstreams', rows, clipped: true } : null
}

/**
 * Every complete object in the array under `"key":[` (or the first `[`) of a
 * clipped payload, in order. The object cut off at the clip is dropped.
 */
function salvageObjects(text: string, key?: string): Record<string, unknown>[] {
  const at = key ? text.indexOf(`"${key}":[`) : text.indexOf('[')
  if (at < 0) return []
  const out: Record<string, unknown>[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = text.indexOf('[', at) + 1; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === '"') inString = false
    } else if (c === '"') {
      inString = true
    } else if (c === '{') {
      if (depth++ === 0) start = i
    } else if (c === '}') {
      if (--depth === 0) {
        const obj = parseJson(text.slice(start, i + 1))
        if (isObject(obj)) out.push(obj)
      }
    } else if (c === ']' && depth === 0) {
      break
    }
  }
  return out
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

/** A top-level count from a payload, or from its intact head when clipped. */
function countOf(payload: Record<string, unknown> | null, text: string, key: string): number {
  if (payload) return num(payload[key]) ?? 0
  const m = new RegExp(`"${key}":(\\d+)`).exec(text)
  return m ? Number(m[1]) : 0
}

const LEVEL_RANK: Record<ConsoleLevel, number> = { debug: 0, info: 1, log: 1, warn: 2, error: 3 }

function isLevel(v: unknown): v is ConsoleLevel {
  return typeof v === 'string' && v in LEVEL_RANK
}

/** Problems first (errors, then warnings); stable, so each group keeps its time order. */
function problemsFirst<T>(rows: T[], rank: (row: T) => number): T[] {
  return [...rows].sort((a, b) => rank(b) - rank(a))
}

/** Shared envelope of both readbacks: `{ running:false, note }` or counts + `entries`. */
function readbackOf(
  payload: unknown,
  text: string,
  truncated: boolean
): { head: Record<string, unknown> | null; entries: Record<string, unknown>[] } | null {
  if (isObject(payload)) {
    const entries = Array.isArray(payload.entries) ? payload.entries.filter(isObject) : []
    return { head: payload, entries }
  }
  if (payload !== undefined || !truncated || !text.includes('"entries":[')) return null
  return { head: null, entries: salvageObjects(text, 'entries') }
}

function resolveConsole(payload: unknown, text: string, truncated: boolean): WidgetSpec | null {
  const read = readbackOf(payload, text, truncated)
  if (!read) return null
  const { head, entries } = read
  const rows = entries.flatMap((e): ConsoleRow[] =>
    isLevel(e.level) && typeof e.text === 'string'
      ? [{ level: e.level, text: e.text, source: str(e.source), line: num(e.line) }]
      : []
  )
  return {
    kind: 'console',
    running: head?.running !== false,
    note: head ? str(head.note) : undefined,
    rows: problemsFirst(rows, (r) =>
      r.level === 'error' || r.level === 'warn' ? LEVEL_RANK[r.level] : 0
    ),
    errors: countOf(head, text, 'errorCount'),
    warnings: countOf(head, text, 'warningCount'),
    total: countOf(head, text, 'totalCount'),
    dropped: countOf(head, text, 'droppedCount'),
    clipped: !head
  }
}

/** Mirrors the readback's own `isFailure`: a transport failure or a 4xx/5xx. */
export function isFailedRequest(row: NetworkRow): boolean {
  return row.failed || (row.status ?? 0) >= 400
}

function resolveNetwork(payload: unknown, text: string, truncated: boolean): WidgetSpec | null {
  const read = readbackOf(payload, text, truncated)
  if (!read) return null
  const { head, entries } = read
  const rows = entries.flatMap((e): NetworkRow[] =>
    typeof e.url === 'string'
      ? [
          {
            method: str(e.method) ?? 'GET',
            url: e.url,
            status: num(e.status),
            failed: e.failed === true,
            failureText: str(e.failureText),
            durationMs: num(e.durationMs)
          }
        ]
      : []
  )
  return {
    kind: 'network',
    running: head?.running !== false,
    note: head ? str(head.note) : undefined,
    rows: problemsFirst(rows, (r) => (isFailedRequest(r) ? 1 : 0)),
    failed: countOf(head, text, 'failedCount'),
    total: countOf(head, text, 'totalCount'),
    dropped: countOf(head, text, 'droppedCount'),
    clipped: !head
  }
}

function resolveChatHits(payload: unknown, text: string, truncated: boolean): WidgetSpec | null {
  // "No chat messages match …" is plain text, so it keeps the raw result.
  const list = Array.isArray(payload)
    ? payload.filter(isObject)
    : payload === undefined && truncated
      ? salvageObjects(text)
      : null
  if (!list) return null
  const hits = list.flatMap((h): ChatHit[] => {
    const conversationId = str(h.conversationId)
    const messageId = str(h.messageId)
    return conversationId && messageId
      ? [
          {
            conversationId,
            messageId,
            title: str(h.conversationTitle),
            snippet: str(h.snippet),
            role: str(h.role),
            timestamp: str(h.timestamp)
          }
        ]
      : []
  })
  return hits.length ? { kind: 'chat-hits', hits, clipped: !Array.isArray(payload) } : null
}

function resolveWorkspace(payload: unknown): WidgetSpec | null {
  if (!isObject(payload) || !Array.isArray(payload.folders)) return null
  const folders = payload.folders.filter(isObject).flatMap((f): WorkspaceFolder[] => {
    const path = str(f.path)
    if (!path) return []
    const git = isObject(f.git) ? f.git : null
    return [
      {
        name: str(f.name) ?? path,
        path,
        available: f.available !== false,
        isPmRoot: f.isPmRoot === true,
        isActiveRepo: f.isActiveRepo === true,
        branch: git ? str(git.branch) : undefined,
        dirty: git ? git.dirty === true : undefined,
        worktrees: Array.isArray(f.worktrees) ? f.worktrees.length : 0
      }
    ]
  })
  if (!folders.length) return null
  const active = isObject(payload.activeRepo) ? payload.activeRepo : null
  const worktreePath = active?.kind === 'worktree' ? str(active.path) : undefined
  return {
    kind: 'workspace',
    name: str(payload.workspace),
    ...(worktreePath ? { worktree: { path: worktreePath, branch: str(active?.branch) } } : {}),
    folders
  }
}

/** `formatKleronTool` cuts the `report_progress` header summary at this length. */
const PROGRESS_SUMMARY_CHARS = 80

function resolveProgress(toolInput: Record<string, unknown> | undefined): WidgetSpec | null {
  // A note that fits the header would only repeat it.
  const message = str(toolInput?.message)?.trim()
  return message && message.length > PROGRESS_SUMMARY_CHARS ? { kind: 'progress', message } : null
}

/** `familiar_handoff` / `familiar_result`: the request, which the widget reads live from the feed. */
function resolveFamiliarRequest(
  payload: unknown,
  toolInput: Record<string, unknown> | undefined
): WidgetSpec | null {
  const requestId = (isObject(payload) && str(payload.requestId)) || str(toolInput?.requestId)
  if (!requestId) return null
  const ask = str(toolInput?.text)
  return { kind: 'familiar-request', requestId, ...(ask ? { ask } : {}) }
}

/** `space_dispatch`: the chat it started, whose state the widget reads live. */
function resolveDispatch(
  payload: unknown,
  toolInput: Record<string, unknown> | undefined
): WidgetSpec | null {
  const chatId = isObject(payload) ? str(payload.chatId) : undefined
  if (!isObject(payload) || !chatId) return null
  const spaceId = str(payload.spaceId)
  const space = str(payload.space) ?? str(toolInput?.space)
  const prompt = str(toolInput?.prompt)
  return {
    kind: 'dispatch',
    chatId,
    ...(spaceId ? { spaceId } : {}),
    ...(space ? { space } : {}),
    ...(prompt ? { prompt } : {})
  }
}

/** `squad_file_card`: the card it filed, whose route the widget reads live. Not when it became an ask. */
function resolveHandoff(payload: unknown): WidgetSpec | null {
  if (!isObject(payload)) return null
  const taskId = str(payload.taskId)
  const title = str(payload.title)
  if (!taskId || !title) return null
  const ref = str(payload.ref)
  return { kind: 'handoff', taskId, title, ...(ref ? { ref } : {}) }
}

const ASK_FILED = /^Filed for the owner \(ask ([^)\s]+)\)/
const HANDBACK_KINDS = new Set(['post', 'delete', 'spend', 'stuck'])

/** `squad_ask`: the hand-back it filed, which the line follows into Needs you (WS37-13). */
function resolveHandback(
  text: string,
  toolInput: Record<string, unknown> | undefined
): WidgetSpec | null {
  const askId = ASK_FILED.exec(text.trim())?.[1]
  const askKind = str(toolInput?.kind)
  if (!askId || !askKind || !HANDBACK_KINDS.has(askKind)) return null
  const subject =
    askKind === 'post'
      ? str(toolInput?.target)
      : askKind === 'delete'
        ? (str(toolInput?.what) ?? str(toolInput?.target))
        : askKind === 'spend'
          ? str(toolInput?.why)
          : str(toolInput?.note)
  return {
    kind: 'handback',
    askId,
    askKind: askKind as 'post' | 'delete' | 'spend' | 'stuck',
    ...(subject ? { subject } : {})
  }
}

function resolveSquadRoute(payload: unknown): WidgetSpec | null {
  if (!isObject(payload) || !isObject(payload.outcome)) return null
  const text = str(payload.text)
  const o = payload.outcome
  if (!text) return null
  if (Array.isArray(o.options) && o.options.length === 2) {
    return {
      kind: 'squad-route',
      text,
      outcome: { options: [String(o.options[0]), String(o.options[1])] }
    }
  }
  const familiar = str(o.familiar)
  const threadId = str(o.threadId)
  const messageId = str(o.messageId)
  if (!familiar || !threadId || !messageId) return null
  return { kind: 'squad-route', text, outcome: o as unknown as SquadRouteOutcome }
}

function resolveSettings(payload: unknown): WidgetSpec | null {
  if (!isObject(payload) || !isObject(payload.applied)) return null
  const changes = Object.entries(payload.applied).map(([key, value]) => ({ key, value }))
  return changes.length ? { kind: 'settings', changes, note: str(payload.note) } : null
}

/** A `chat_search` snippet split on its `<mark>` tags, matches flagged. */
export function snippetSegments(snippet: string): { text: string; match: boolean }[] {
  return snippet
    .split(/<\/?mark>/)
    .map((text, i) => ({ text, match: i % 2 === 1 }))
    .filter((s) => s.text)
}

/** Rough size of a doc preview; the widget fades out whatever overflows. */
const EXCERPT_CHARS = 600

/**
 * The opening of a doc body for a preview: whole blocks up to about
 * `EXCERPT_CHARS`, minus a leading `# Title` that repeats the widget's title.
 */
export function docExcerpt(body: string, title?: string): string {
  let text = body.trim()
  const h1 = /^#\s+(.+)\n*/.exec(text)
  if (h1 && title && h1[1].trim().toLowerCase() === title.trim().toLowerCase()) {
    text = text.slice(h1[0].length)
  }
  let out = ''
  for (const block of text.split(/\n{2,}/)) {
    if (out && out.length + block.length > EXCERPT_CHARS) break
    out += (out ? '\n\n' : '') + block
  }
  // One huge block (a long fence or list) still only needs its top.
  return out.length > EXCERPT_CHARS * 2 ? out.slice(0, EXCERPT_CHARS * 2) : out
}

/**
 * Resolve a finished, non-error Kleron tool call to a widget, or null when it
 * has none. A clipped result still resolves: `get_card` with a long body from
 * the input's taskId or the first `"taskId"` in the text, a long list from
 * every `"taskId"` in it — the store has the rest.
 */
export function resolveKleronWidget(
  toolName: string,
  toolInput: Record<string, unknown> | undefined,
  resultContent: string,
  truncated = false
): WidgetSpec | null {
  const op = kleronOp(toolName)
  if (op === null) return null
  const text = resultContent.split(NUDGE)[0]
  const parsed = parseJson(text)
  if (LIST_OPS.has(op)) return resolveList(parsed, text, truncated)
  if (DOC_OPS.has(op)) return resolveDoc(parsed, toolInput, text, truncated)
  if (op === 'wiki_search') return resolveHits(parsed, text, truncated)
  if (WORKSTREAM_OPS.has(op)) return resolveWorkstreams(parsed, text, truncated)
  if (op === 'preview_console') return resolveConsole(parsed, text, truncated)
  if (op === 'preview_network') return resolveNetwork(parsed, text, truncated)
  if (op === 'chat_search') return resolveChatHits(parsed, text, truncated)
  if (op === 'workspace_info') return resolveWorkspace(parsed)
  if (op === 'report_progress') return resolveProgress(toolInput)
  if (op === 'change_settings') return resolveSettings(parsed)
  if (op === 'familiar_handoff' || op === 'familiar_result') {
    return resolveFamiliarRequest(parsed, toolInput)
  }
  if (op === 'space_dispatch') return resolveDispatch(parsed, toolInput)
  if (op === 'squad_file_card') return resolveHandoff(parsed)
  if (op === 'squad_message') return resolveSquadRoute(parsed)
  if (op === 'squad_ask') return resolveHandback(text, toolInput)
  if (!SINGLE_CARD_OPS.has(op)) return null

  const payload = isObject(parsed) ? parsed : null
  if (payload) {
    // task_status on an unbound chat, or a released checkout that wasn't held.
    if (payload.bound === false || payload.released === false) return null
    const taskId = str(payload.taskId) ?? str(toolInput?.taskId)
    if (!taskId) return null
    const from = str(payload.previousStatus)
    return { kind: 'card', taskId, snapshot: snapshotOf(payload), ...(from ? { from } : {}) }
  }

  // Unparseable: only a clipped payload is still a card. Anything else is a
  // plain-text message (a decline, "not linked"), which gets no widget.
  if (!truncated) return null
  const taskId = str(toolInput?.taskId) ?? clippedIds(text)[0]
  return taskId ? { kind: 'card', taskId } : null
}
