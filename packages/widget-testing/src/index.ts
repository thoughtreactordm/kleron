// The SDK types are a global script (`kleron` on window), which can't be imported.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../kleron-widget.d.ts" />
// =============================================================================
// @kleron/widget-testing — a mock Kleron host for unit-testing widget logic.
// =============================================================================
// `createMockHost()` builds a `kleron` object with the SDK's members and the
// host's rules (permission checks, error messages, the model's paging, v3
// delegate tier clamping, companion backend RPC/events), backed by in-memory
// records, files, settings, usage snapshots and stub handlers. Tests drive the
// host side (refresh, commands, theme, space, params, model changes, backend
// events/status) and inspect what the widget did (setData, context cards,
// selections, chat drafts, delegate runs, backend calls, calls, logs).
//
// It mirrors kleron-widget.d.ts, which is the SDK's source of truth. Kleron's
// own tests check that the mock and the real SDK have the same members.
// =============================================================================

type Theme = KleronWidget.Theme
type Space = KleronWidget.Space
type Ref = KleronWidget.Ref
type ModelChange = KleronWidget.ModelChange
type ModelRecord = KleronWidget.ModelRecord
type AgentBrand = KleronWidget.AgentBrand
type ProviderUsageSnapshot = KleronWidget.ProviderUsageSnapshot
type ChatDraftRequest = KleronWidget.ChatDraftRequest
type WidgetDelegateMaxTier = KleronWidget.WidgetDelegateMaxTier
type WidgetDelegateTaskClass = KleronWidget.WidgetDelegateTaskClass
type WidgetDelegateRunRequest = KleronWidget.WidgetDelegateRunRequest
type WidgetDelegateResult = KleronWidget.WidgetDelegateResult
type WidgetDelegateStatus = KleronWidget.WidgetDelegateStatus
type BackendStatus = KleronWidget.BackendStatus

/** The manifest's `permissions` block, as Kleron reads it. */
export interface MockPermissions {
  network?: string[]
  'shell.openExternal'?: boolean
  contextCards?: boolean
  'fs.widget'?: boolean
  'settings.read'?: boolean
  'model.read'?: string[]
  'usage.read'?: boolean
  'chat.draft'?: boolean
  'delegate.run'?: {
    maxTier?: WidgetDelegateMaxTier
    readOnly?: true
  }
  'backend.process'?: boolean
}

/**
 * A model type for the mock, usually `kleron.card` or `kleron.doc` (the types
 * Kleron serves). Only `id` is required.
 */
export interface MockModelType {
  id: string
  label?: string
  /** The field holding each fixture record's id. Default `id`. */
  idField?: string
  /** The field shown as each record's title. Default `title`. */
  titleField?: string
  schema?: Record<string, unknown>
  relations?: Record<string, string>
}

export interface MockDelegateRunContext {
  jobId: string
  prompt: string
  taskClass?: WidgetDelegateTaskClass
  /** Effective maxTier after clamping to manifest grant and global cap. */
  maxTier: WidgetDelegateMaxTier
  timeoutSeconds: number
}

export interface MockDelegateOptions {
  /** Simulated global `widgets.delegateMaxTier` cap (default `'cheap'`). */
  globalMaxTier?: WidgetDelegateMaxTier
  /**
   * Custom handler called when the widget invokes `kleron.delegate.run`.
   * Return a string (used as `result`) or a partial `WidgetDelegateResult`.
   * Throwing or rejecting produces a failed `WidgetDelegateResult` (`success: false`).
   */
  handler?: (
    ctx: MockDelegateRunContext
  ) => string | Partial<WidgetDelegateResult> | Promise<string | Partial<WidgetDelegateResult>>
  /** Default result fields used when `handler` is omitted. */
  defaultResult?: Partial<WidgetDelegateResult>
}

export interface MockBackendOptions {
  /**
   * Initial companion status. Defaults to `{ state: 'running' }` when
   * `permissions['backend.process']` is `true`, otherwise `{ state: 'stopped' }`.
   */
  status?: BackendStatus
  /** Per-method JSON-RPC stubs invoked by `kleron.backend.call(method, args)`. */
  handlers?: Record<string, (args: Record<string, unknown>) => unknown | Promise<unknown>>
  /** Fallback JSON-RPC stub for any method not listed in `handlers`. */
  handler?: (method: string, args: Record<string, unknown>) => unknown | Promise<unknown>
}

export interface MockBackendCall {
  method: string
  args: Record<string, unknown>
  timeoutMs?: number
}

export interface MockHostOptions {
  widgetId?: string
  /**
   * Default 3. Version 1 leaves v2/v3 members off `kleron`; version 2 leaves
   * v3 members off `kleron`, matching Kleron's real SDK.
   */
  apiVersion?: 1 | 2 | 3
  permissions?: MockPermissions
  theme?: Theme
  /** Default `{ id: 'space-1', name: 'Test Space' }`. */
  space?: Space | null
  panel?: { id: string | null; params?: Record<string, unknown> }
  model?: {
    types: MockModelType[]
    /** Records by type id. Each needs its id field. */
    records?: Record<string, Record<string, unknown>[]>
  }
  /** Files in the widget's data folder, by relative path. */
  files?: Record<string, string>
  settings?: Partial<Record<KleronWidget.SafeSettingKey, unknown>>
  /** Initial provider usage snapshots keyed by brand (`usage.read`). */
  usage?: Partial<Record<AgentBrand, ProviderUsageSnapshot>>
  /** Stub configuration for bounded read-only `kleron.delegate.*` calls. */
  delegate?: MockDelegateOptions
  /** Stub configuration for companion `kleron.backend.*` calls and status. */
  backend?: MockBackendOptions
  /** Default true: `kleron.log` records into `host.logs`, as in widget dev mode. */
  devMode?: boolean
}

export interface MockCall {
  name: string
  args: Record<string, unknown>
  ok: boolean
  error?: string
}

export interface MockHost {
  /** The SDK the widget sees. `install()` puts it on `globalThis`. */
  kleron: KleronWidget.SdkV3
  /** Set `globalThis.kleron` (and `window.kleron` when there is a window). Returns an undo. */
  install(): () => void

  // ── What the widget did ────────────────────────────────────────────────
  /** Everything merged by `setData`. */
  data: Record<string, unknown>
  contextCards: KleronWidget.ContextCardPayload[]
  /** Records the widget selected, in order. */
  selections: Ref[]
  openedUrls: string[]
  /** Drafts handed to chat via `kleron.chat.draft`, in order. */
  chatDrafts: ChatDraftRequest[]
  /** Bounded delegate jobs started via `kleron.delegate.run`, in order. */
  delegateRuns: MockDelegateRunContext[]
  /** Job ids cancelled via `kleron.delegate.cancel`, in order. */
  delegateCancelled: string[]
  /** Companion JSON-RPC calls made via `kleron.backend.call`, in order. */
  backendCalls: MockBackendCall[]
  /** Every privileged call, in order, with its outcome. */
  calls: MockCall[]
  /** Each `kleron.log(...)` call's arguments. */
  logs: unknown[][]
  /** The data folder after the widget's writes. */
  files: Map<string, string>
  /** Type ids with a live `model.subscribe`. */
  subscriptions: Set<string>
  /** A type's records as they stand now. */
  records(typeId: string): Record<string, unknown>[]

  // ── Driving the host side ──────────────────────────────────────────────
  refresh(): void
  /** Dispatch a command to `kleron.onCommand(command, cb)` listeners. */
  command(command: string): void
  /** Alias for `command(id)` — triggers a manifest palette/menu/action command. */
  triggerCommand(id: string): void
  setTheme(theme: Theme): void
  setSpace(space: Space | null): void
  setParams(params: Record<string, unknown>, panelId?: string | null): void
  /** Send model changes to the widget's subscribers. */
  emitModelChange(changes: ModelChange[]): void
  /** Change a record outside the widget (a file edit) and tell subscribers. */
  putRecord(typeId: string, record: Record<string, unknown>): void
  /** Delete a record outside the widget and tell subscribers. */
  deleteRecord(typeId: string, recordId: string): void
  /** Update or clear a brand's usage snapshot returned by `kleron.usage.*`. */
  setUsage(brand: AgentBrand, snapshot: ProviderUsageSnapshot | null): void
  /** Emit a companion backend JSON-RPC notification to `kleron.backend.onEvent` listeners. */
  emitBackendEvent(event: string, payload?: unknown): void
  /** Update companion backend status and push it to `onStatus` and `onEvent('backend:status')` listeners. */
  setBackendStatus(status: BackendStatus): void
  /** Resolve once every pending call has answered. */
  flush(): Promise<void>
}

const SAFE_SETTINGS: ReadonlySet<string> = new Set([
  'appearance.colorMode',
  'theme.name',
  'theme.darkSurface',
  'editor.fontSize',
  'editor.fontFamily',
  'editor.tabSize',
  'editor.formatOnSave'
])
const AGENT_BRANDS: ReadonlySet<string> = new Set([
  'claude',
  'cursor',
  'ollama',
  'openai',
  'openrouter',
  'vercel-gateway',
  'kimi',
  'antigravity',
  'kiro'
])
const DELEGATE_TIERS: readonly WidgetDelegateMaxTier[] = ['local', 'cheap', 'standard']
const DELEGATE_TASK_CLASSES: ReadonlySet<string> = new Set([
  'read-digest',
  'search',
  'writing',
  'reasoning',
  'review'
])
const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_PROMPT_CHARS = 100_000
const MAX_CHAT_DRAFT_CARDS = 20
const DEFAULT_DELEGATE_TIMEOUT_SECONDS = 60
const MAX_DELEGATE_TIMEOUT_SECONDS = 120
const PAGE_DEFAULT = 50
const PAGE_MAX = 200

class Denied extends Error {}

function fail(message: string): never {
  throw new Denied(message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)
}

/** A data-folder path, or null when it would leave the folder. */
function dataPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (raw.startsWith('/') || raw.includes('\\') || raw.includes('\0')) return null
  const parts: string[] = []
  for (const part of raw.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') return null
    parts.push(part)
  }
  return parts.join('/')
}

function emit<A>(list: ((arg: A) => void)[], arg: A): void {
  for (const cb of list.slice()) {
    try {
      cb(arg)
    } catch (err) {
      console.error('[kleron]', err)
    }
  }
}

function on<A>(list: ((arg: A) => void)[], cb: (arg: A) => void): () => void {
  list.push(cb)
  return () => {
    const i = list.indexOf(cb)
    if (i >= 0) list.splice(i, 1)
  }
}

function clampDelegateTier(
  requested: unknown,
  manifestMaxTier: WidgetDelegateMaxTier | undefined,
  globalMaxTier: WidgetDelegateMaxTier | undefined
): WidgetDelegateMaxTier | null {
  const rank = (tier: unknown): number => {
    const idx =
      typeof tier === 'string' ? DELEGATE_TIERS.indexOf(tier as WidgetDelegateMaxTier) : -1
    return idx >= 0 ? idx : DELEGATE_TIERS.indexOf('cheap')
  }
  const ceiling = Math.min(rank(manifestMaxTier), rank(globalMaxTier))
  if (requested === undefined) return DELEGATE_TIERS[ceiling]
  if (typeof requested !== 'string') return null
  if (requested === 'strong') return DELEGATE_TIERS[ceiling]
  const reqIdx = DELEGATE_TIERS.indexOf(requested as WidgetDelegateMaxTier)
  if (reqIdx < 0) return null
  return DELEGATE_TIERS[Math.min(reqIdx, ceiling)]
}

function validateContextCard(raw: unknown): KleronWidget.ContextCardPayload | null {
  if (!isRecord(raw)) return null
  if (
    typeof raw.title !== 'string' ||
    typeof raw.summary !== 'string' ||
    typeof raw.content !== 'string'
  ) {
    return null
  }
  let metadata: Record<string, unknown> | undefined
  if (raw.metadata !== undefined) {
    if (!isRecord(raw.metadata)) return null
    metadata = {}
    for (const [k, v] of Object.entries(raw.metadata)) {
      if (k !== '__proto__') metadata[k] = v
    }
  }
  return {
    title: raw.title,
    summary: raw.summary,
    content: raw.content,
    ...(metadata ? { metadata } : {})
  }
}

interface MockDelegateJob {
  status: WidgetDelegateStatus
  promise: Promise<WidgetDelegateResult>
  cancelled: boolean
  settleCancelled?: (result: WidgetDelegateResult) => void
}

export function createMockHost(options: MockHostOptions = {}): MockHost {
  const widgetId = options.widgetId ?? 'test-widget'
  const apiVersion = options.apiVersion ?? 3
  const v2 = apiVersion >= 2
  const v3 = apiVersion >= 3
  const perms = options.permissions ?? {}
  const devMode = options.devMode ?? true
  const readTypes = new Set(v2 ? (perms['model.read'] ?? []) : [])
  const contextCardsOn = perms.contextCards !== false

  const types = new Map<string, MockModelType>()
  const store = new Map<string, Map<string, Record<string, unknown>>>()
  for (const type of options.model?.types ?? []) {
    types.set(type.id, type)
    const byId = new Map<string, Record<string, unknown>>()
    for (const r of options.model?.records?.[type.id] ?? []) byId.set(recordIdOf(type, r), clone(r))
    store.set(type.id, byId)
  }

  const usageStore = new Map<AgentBrand, ProviderUsageSnapshot>()
  if (options.usage) {
    for (const [brand, snapshot] of Object.entries(options.usage)) {
      if (snapshot && AGENT_BRANDS.has(brand)) {
        usageStore.set(brand as AgentBrand, clone(snapshot))
      }
    }
  }

  const delegateJobs = new Map<string, MockDelegateJob>()
  let delegateSeq = 0

  let backendStatusState: BackendStatus = clone(
    options.backend?.status ?? { state: perms['backend.process'] ? 'running' : 'stopped' }
  )
  let lastBackendStatus: BackendStatus | null = null

  const listeners = {
    refresh: [] as (() => void)[],
    theme: [] as ((t: Theme) => void)[],
    command: new Map<string, ((c: string) => void)[]>(),
    params: [] as ((p: Record<string, unknown>) => void)[],
    space: [] as ((s: Space | null) => void)[],
    model: new Map<string, ((c: ModelChange[]) => void)[]>(),
    backendEvent: new Map<string, ((payload: unknown) => void)[]>(),
    backendStatus: [] as ((s: BackendStatus) => void)[]
  }
  const pending = new Set<Promise<unknown>>()

  function recordIdOf(type: MockModelType, r: Record<string, unknown>): string {
    const id = r[type.idField ?? 'id']
    if (typeof id !== 'string' && typeof id !== 'number') {
      throw new Error(`A ${type.id} record has no "${type.idField ?? 'id'}" field`)
    }
    return String(id)
  }

  function toRecord(type: MockModelType, data: Record<string, unknown>): ModelRecord {
    const recordId = recordIdOf(type, data)
    const title = data[type.titleField ?? 'title']
    return {
      ref: { typeId: type.id, recordId, spaceId: host.kleron.space?.id ?? 'space-1' },
      title: typeof title === 'string' && title ? title : recordId,
      data: clone(data)
    }
  }

  function typeInfo(type: MockModelType): KleronWidget.ModelType {
    return {
      id: type.id,
      label: type.label ?? type.id,
      titleField: type.titleField ?? 'title',
      schema: type.schema ?? { type: 'object' },
      relations: type.relations ?? {}
    }
  }

  function readable(typeId: unknown): MockModelType {
    if (typeof typeId !== 'string' || !readTypes.has(typeId)) fail('denied')
    const type = types.get(typeId)
    if (!type) fail(`No model type "${typeId}"`)
    return type
  }

  function readRef(value: unknown): Ref {
    if (
      !isRecord(value) ||
      typeof value.typeId !== 'string' ||
      typeof value.recordId !== 'string' ||
      !value.recordId
    ) {
      fail('denied')
    }
    return { typeId: value.typeId, recordId: value.recordId }
  }

  function matches(data: Record<string, unknown>, filter: Record<string, unknown>): boolean {
    for (const [field, want] of Object.entries(filter)) {
      const have = data[field]
      const options = Array.isArray(want) ? want : [want]
      const hit = options.some((w) =>
        Array.isArray(have) ? have.some((h) => h === w) : have === w
      )
      if (!hit) return false
    }
    return true
  }

  function compare(a: unknown, b: unknown): number {
    if (a === b) return 0
    if (a === undefined || a === null) return 1
    if (b === undefined || b === null) return -1
    if (typeof a === 'number' && typeof b === 'number') return a - b
    return String(a).localeCompare(String(b))
  }

  function query(raw: unknown): KleronWidget.ModelPage {
    if (!isRecord(raw)) fail('denied')
    const type = readable(raw.typeId)
    let rows = [...(store.get(type.id)?.values() ?? [])]
    if (isRecord(raw.filter))
      rows = rows.filter((r) => matches(r, raw.filter as Record<string, unknown>))
    if (typeof raw.search === 'string' && raw.search) {
      const needle = raw.search.toLowerCase()
      rows = rows.filter((r) =>
        Object.values(r).some((v) => typeof v === 'string' && v.toLowerCase().includes(needle))
      )
    }
    if (Array.isArray(raw.sort)) {
      const keys = raw.sort.filter(isRecord)
      rows.sort((a, b) => {
        for (const k of keys) {
          const c = compare(a[k.field as string], b[k.field as string])
          if (c !== 0) return k.dir === 'desc' ? -c : c
        }
        return 0
      })
    }
    const limit = Math.min(
      Math.max(1, typeof raw.limit === 'number' ? raw.limit : PAGE_DEFAULT),
      PAGE_MAX
    )
    const start = typeof raw.cursor === 'string' ? Number(raw.cursor) || 0 : 0
    const page = rows.slice(start, start + limit)
    const next = start + limit < rows.length ? String(start + limit) : null
    return { records: page.map((r) => toRecord(type, r)), nextCursor: next, total: rows.length }
  }

  function listFiles(raw: unknown): KleronWidget.FsList {
    const dir = dataPath(raw === undefined || raw === '' ? '.' : raw)
    if (dir === null) fail('denied')
    const prefix = dir ? `${dir}/` : ''
    const seen = new Map<string, boolean>()
    for (const path of host.files.keys()) {
      if (!path.startsWith(prefix)) continue
      const rest = path.slice(prefix.length)
      const slash = rest.indexOf('/')
      seen.set(slash < 0 ? rest : rest.slice(0, slash), slash >= 0)
    }
    if (dir && seen.size === 0) fail('not found')
    return [...seen].map(([name, isDir]) => ({ name, dir: isDir }))
  }

  function startDelegateJob(args: Record<string, unknown>): { jobId: string } {
    const perm = perms['delegate.run']
    if (!perm || (perm as { readOnly?: unknown }).readOnly === false) fail('denied')
    if (typeof args.prompt !== 'string' || args.prompt.trim().length === 0) fail('invalid prompt')
    if (args.prompt.length > MAX_PROMPT_CHARS) fail('too large')

    let taskClass: WidgetDelegateTaskClass | undefined
    if (args.taskClass !== undefined) {
      if (typeof args.taskClass !== 'string' || !DELEGATE_TASK_CLASSES.has(args.taskClass)) {
        fail('invalid taskClass')
      }
      taskClass = args.taskClass as WidgetDelegateTaskClass
    }

    const maxTier = clampDelegateTier(args.maxTier, perm.maxTier, options.delegate?.globalMaxTier)
    if (!maxTier) fail('invalid maxTier')

    let timeoutSeconds = DEFAULT_DELEGATE_TIMEOUT_SECONDS
    if (args.timeoutSeconds !== undefined) {
      if (
        typeof args.timeoutSeconds !== 'number' ||
        !Number.isFinite(args.timeoutSeconds) ||
        args.timeoutSeconds <= 0
      ) {
        fail('invalid timeoutSeconds')
      }
      timeoutSeconds = Math.min(
        Math.max(1, Math.round(args.timeoutSeconds)),
        MAX_DELEGATE_TIMEOUT_SECONDS
      )
    }

    const jobId = `dlg-${++delegateSeq}`
    const startedAt = Date.now()
    const ctx: MockDelegateRunContext = {
      jobId,
      prompt: args.prompt,
      ...(taskClass !== undefined ? { taskClass } : {}),
      maxTier,
      timeoutSeconds
    }
    host.delegateRuns.push(clone(ctx))

    const defaultModel = options.delegate?.defaultResult?.model ?? `mock:${maxTier}`
    const job: MockDelegateJob = {
      cancelled: false,
      status: {
        jobId,
        model: defaultModel,
        status: 'running',
        promptHead: args.prompt.slice(0, 80),
        startedAt
      },
      promise: Promise.resolve({
        jobId,
        success: true,
        result: '',
        model: defaultModel,
        durationMs: 0
      })
    }

    let resolveCancelled!: (res: WidgetDelegateResult) => void
    const cancelRace = new Promise<WidgetDelegateResult>((resolve) => {
      resolveCancelled = resolve
    })
    job.settleCancelled = resolveCancelled

    const runWork = Promise.resolve().then(async (): Promise<WidgetDelegateResult> => {
      try {
        const raw = options.delegate?.handler
          ? await options.delegate.handler(clone(ctx))
          : (options.delegate?.defaultResult ?? { result: '' })
        if (job.cancelled) return cancelRace
        const finishedAt = Date.now()
        const partial: Partial<WidgetDelegateResult> =
          typeof raw === 'string' ? { result: raw } : raw
        const res: WidgetDelegateResult = {
          jobId,
          success: partial.success ?? true,
          result: partial.result ?? '',
          model: partial.model ?? defaultModel,
          durationMs: partial.durationMs ?? Math.max(0, finishedAt - startedAt),
          ...(partial.inputTokens !== undefined ? { inputTokens: partial.inputTokens } : {}),
          ...(partial.outputTokens !== undefined ? { outputTokens: partial.outputTokens } : {}),
          ...(partial.costUsd !== undefined ? { costUsd: partial.costUsd } : {}),
          ...(partial.error !== undefined ? { error: partial.error } : {}),
          ...(partial.stillRunning ? { stillRunning: true } : {}),
          ...(partial.status !== undefined ? { status: partial.status } : {})
        }
        job.status = {
          ...job.status,
          model: res.model,
          status: res.success ? 'done' : 'failed',
          finishedAt,
          durationMs: res.durationMs,
          success: res.success,
          ...(res.error !== undefined ? { error: res.error } : {})
        }
        return res
      } catch (err) {
        if (job.cancelled) return cancelRace
        const finishedAt = Date.now()
        const error = err instanceof Error ? err.message : String(err)
        const durationMs = Math.max(0, finishedAt - startedAt)
        job.status = {
          ...job.status,
          status: 'failed',
          finishedAt,
          durationMs,
          success: false,
          error
        }
        return {
          jobId,
          success: false,
          result: '',
          model: defaultModel,
          durationMs,
          error
        }
      }
    })

    job.promise = Promise.race([runWork, cancelRace])
    delegateJobs.set(jobId, job)
    return { jobId }
  }

  /** The host side of `kleron.request`: what Kleron's dispatcher answers. */
  async function dispatch(name: string, args: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case 'fs.read': {
        if (!perms['fs.widget']) fail('denied')
        const path = dataPath(args.path)
        if (!path) fail('denied')
        const text = host.files.get(path)
        if (text === undefined) fail('not found')
        if (text.length > MAX_FILE_BYTES) fail('too large')
        return text
      }
      case 'fs.write': {
        if (!perms['fs.widget']) fail('denied')
        const path = dataPath(args.path)
        if (!path || typeof args.text !== 'string') fail('denied')
        if (args.text.length > MAX_FILE_BYTES) fail('too large')
        host.files.set(path, args.text)
        return undefined
      }
      case 'fs.list':
        if (!perms['fs.widget']) fail('denied')
        return listFiles(args.path)
      case 'settings.get':
        if (
          !perms['settings.read'] ||
          typeof args.key !== 'string' ||
          !SAFE_SETTINGS.has(args.key)
        ) {
          fail('denied')
        }
        return options.settings?.[args.key as KleronWidget.SafeSettingKey] ?? null
      case 'shell.openExternal': {
        const url = args.url
        if (!perms['shell.openExternal'] || typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
          fail('denied')
        }
        host.openedUrls.push(url)
        return undefined
      }
    }
    if (!v2) fail('denied')
    switch (name) {
      case 'space':
        return host.kleron.space
      case 'model.types':
        if (readTypes.size === 0) fail('denied')
        return { types: [...types.values()].filter((t) => readTypes.has(t.id)).map(typeInfo) }
      case 'model.query':
        return query(args.query)
      case 'model.get': {
        const ref = readRef(args.ref)
        const type = readable(ref.typeId)
        const data = store.get(type.id)?.get(ref.recordId)
        return data ? toRecord(type, data) : null
      }
      case 'model.subscribe':
        readable(args.typeId)
        host.subscriptions.add(args.typeId as string)
        return undefined
      case 'model.unsubscribe':
        readable(args.typeId)
        host.subscriptions.delete(args.typeId as string)
        return undefined
      case 'select': {
        if (!contextCardsOn) fail('denied')
        const ref = readRef(args.ref)
        const type = readable(ref.typeId)
        const data = store.get(type.id)?.get(ref.recordId)
        if (!data) fail('not found')
        host.selections.push(ref)
        return { record: toRecord(type, data), type: { id: type.id, label: type.label ?? type.id } }
      }
    }
    if (!v3) fail('denied')
    switch (name) {
      case 'usage.get': {
        if (!perms['usage.read']) fail('denied')
        if (typeof args.brand !== 'string' || !AGENT_BRANDS.has(args.brand)) fail('invalid brand')
        return usageStore.get(args.brand as AgentBrand) ?? null
      }
      case 'usage.getAll': {
        if (!perms['usage.read']) fail('denied')
        const out: Partial<Record<AgentBrand, ProviderUsageSnapshot>> = {}
        for (const [brand, snap] of usageStore) out[brand] = snap
        return out
      }
      case 'chat.draft': {
        if (!perms['chat.draft']) fail('denied')
        if (typeof args.prompt !== 'string') fail('invalid payload')
        if (args.prompt.length > MAX_PROMPT_CHARS) fail('too large')
        let contextCards: KleronWidget.ContextCardPayload[] | undefined
        if (args.contextCards !== undefined) {
          if (
            !Array.isArray(args.contextCards) ||
            args.contextCards.length > MAX_CHAT_DRAFT_CARDS
          ) {
            fail('invalid contextCards')
          }
          const validated: KleronWidget.ContextCardPayload[] = []
          for (const raw of args.contextCards) {
            const card = validateContextCard(raw)
            if (!card) fail('invalid contextCards')
            validated.push(card)
          }
          contextCards = validated
        }
        host.chatDrafts.push(
          clone({
            prompt: args.prompt,
            ...(contextCards !== undefined ? { contextCards } : {})
          })
        )
        return undefined
      }
      case 'delegate.run':
        return startDelegateJob(args)
      case 'delegate.await': {
        if (!perms['delegate.run']) fail('denied')
        if (typeof args.jobId !== 'string' || args.jobId.length === 0) fail('invalid jobId')
        const job = delegateJobs.get(args.jobId)
        if (!job) fail('not found')
        return await job.promise
      }
      case 'delegate.status': {
        if (!perms['delegate.run']) fail('denied')
        if (
          args.jobId !== undefined &&
          (typeof args.jobId !== 'string' || args.jobId.length === 0)
        ) {
          fail('invalid jobId')
        }
        if (typeof args.jobId === 'string') {
          const job = delegateJobs.get(args.jobId)
          return job ? [clone(job.status)] : []
        }
        return [...delegateJobs.values()].map((j) => clone(j.status))
      }
      case 'delegate.cancel': {
        if (!perms['delegate.run']) fail('denied')
        if (typeof args.jobId !== 'string' || args.jobId.length === 0) fail('invalid jobId')
        const job = delegateJobs.get(args.jobId)
        if (!job) fail('not found')
        host.delegateCancelled.push(args.jobId)
        if (job.status.status === 'queued' || job.status.status === 'running') {
          job.cancelled = true
          const finishedAt = Date.now()
          const durationMs = Math.max(0, finishedAt - job.status.startedAt)
          job.status = {
            ...job.status,
            status: 'failed',
            finishedAt,
            durationMs,
            success: false,
            error: 'cancelled'
          }
          job.settleCancelled?.({
            jobId: args.jobId,
            success: false,
            result: '',
            model: job.status.model,
            durationMs,
            error: 'cancelled'
          })
        }
        return undefined
      }
      case 'backend.call': {
        if (!perms['backend.process']) fail('denied')
        if (typeof args.method !== 'string' || args.method.length === 0) fail('invalid method')
        if (args.args !== undefined && !isRecord(args.args)) fail('invalid args')
        let timeoutMs: number | undefined
        if (args.timeoutMs !== undefined) {
          if (
            typeof args.timeoutMs !== 'number' ||
            !Number.isFinite(args.timeoutMs) ||
            args.timeoutMs <= 0
          ) {
            fail('invalid timeoutMs')
          }
          timeoutMs = args.timeoutMs
        }
        if (backendStatusState.state !== 'running') {
          fail(backendStatusState.error || `backend is ${backendStatusState.state}`)
        }
        const callArgs = isRecord(args.args) ? clone(args.args) : {}
        host.backendCalls.push({
          method: args.method,
          args: callArgs,
          ...(timeoutMs !== undefined ? { timeoutMs } : {})
        })
        const named = options.backend?.handlers?.[args.method]
        const fn = named ?? options.backend?.handler
        if (!fn) fail(`Unknown method: ${args.method}`)
        try {
          return named
            ? await named(callArgs)
            : await options.backend!.handler!(args.method, callArgs)
        } catch (err) {
          fail(err instanceof Error ? err.message : String(err))
        }
        break
      }
      case 'backend.status': {
        if (!perms['backend.process']) fail('denied')
        return { ...backendStatusState }
      }
    }
    fail('unknown')
  }

  function request<T = unknown>(
    name: string,
    args?: Record<string, unknown>,
    timeoutMs?: number
  ): Promise<T> {
    void timeoutMs
    const callArgs = clone(args ?? {})
    const promise = Promise.resolve().then(async () => {
      try {
        const data = await dispatch(name, callArgs)
        host.calls.push({ name, args: callArgs, ok: true })
        return clone(data) as T
      } catch (err) {
        const error = err instanceof Denied ? err.message : 'error'
        host.calls.push({ name, args: callArgs, ok: false, error })
        throw new Error(error)
      }
    })
    const tracked = promise.finally(() => pending.delete(tracked))
    // A rejection is the widget's to handle; this copy only feeds flush().
    tracked.catch(() => {})
    pending.add(tracked)
    return promise
  }

  const plainRef = (ref: Ref): Ref => ({ typeId: ref.typeId, recordId: ref.recordId })

  const kleron = {
    widgetId,
    theme: null as Theme | null,
    setData(data: Record<string, unknown>) {
      if (isRecord(data)) Object.assign(host.data, clone(data))
    },
    createContextCard(payload: KleronWidget.ContextCardPayload) {
      if (contextCardsOn) host.contextCards.push(clone(payload))
    },
    onRefresh: (cb: () => void) => on(listeners.refresh as ((a: void) => void)[], cb),
    onCommand(command: string, cb: (command: string) => void) {
      const list = listeners.command.get(command) ?? []
      listeners.command.set(command, list)
      return on(list, cb)
    },
    onTheme(cb: (theme: Theme) => void) {
      const off = on(listeners.theme, cb)
      if (kleron.theme) cb(kleron.theme)
      return off
    },
    request,
    fs: {
      read: (path: string) => request<string>('fs.read', { path }),
      write: (path: string, text: string) => request<void>('fs.write', { path, text }),
      list: (path?: string) => request<KleronWidget.FsList>('fs.list', { path: path || '.' })
    },
    settings: {
      get: (key: KleronWidget.SafeSettingKey) => request('settings.get', { key })
    },
    openExternal: (url: string) => request<void>('shell.openExternal', { url }),
    log(...args: unknown[]) {
      if (devMode) host.logs.push(args)
    }
  } as Record<string, unknown> & KleronWidget.Sdk
  if (devMode) Object.assign(kleron, { devMode: true })

  if (v2) {
    const panel = {
      id: options.panel?.id ?? null,
      params: clone(options.panel?.params ?? {}),
      onParams(cb: (params: Record<string, unknown>) => void) {
        const off = on(listeners.params, cb)
        cb(panel.params)
        return off
      }
    }
    Object.assign(kleron, {
      apiVersion: v3 ? 3 : 2,
      space: options.space === undefined ? { id: 'space-1', name: 'Test Space' } : options.space,
      panel,
      onSpace(cb: (space: Space | null) => void) {
        const off = on(listeners.space, cb)
        if (kleron.space) cb(kleron.space)
        return off
      },
      model: {
        types: () => request('model.types', {}),
        query: (q: KleronWidget.ModelQuery) => request('model.query', { query: q }),
        get: (ref: Ref) => request('model.get', { ref: plainRef(ref) }),
        subscribe(typeId: string, cb: (changes: ModelChange[]) => void) {
          let list = listeners.model.get(typeId)
          if (!list) {
            list = []
            listeners.model.set(typeId, list)
            request('model.subscribe', { typeId }).catch((err) => console.error('[kleron]', err))
          }
          const mine = list
          const off = on(mine, cb)
          return () => {
            off()
            if (listeners.model.get(typeId) === mine && mine.length === 0) {
              listeners.model.delete(typeId)
              request('model.unsubscribe', { typeId }).catch(() => {})
            }
          }
        }
      },
      select: (ref: Ref) => request('select', { ref: plainRef(ref) })
    })
  }

  if (v3) {
    Object.assign(kleron, {
      usage: {
        get: (brand: AgentBrand) => request<ProviderUsageSnapshot | null>('usage.get', { brand }),
        getAll: () =>
          request<Partial<Record<AgentBrand, ProviderUsageSnapshot>>>('usage.getAll', {})
      },
      chat: {
        draft: (req: ChatDraftRequest) => {
          const payload: Record<string, unknown> = isRecord(req) ? { prompt: req.prompt } : {}
          if (isRecord(req) && req.contextCards !== undefined) {
            payload.contextCards = req.contextCards
          }
          return request<void>('chat.draft', payload)
        }
      },
      delegate: {
        run: (req: WidgetDelegateRunRequest) => {
          const payload: Record<string, unknown> = isRecord(req) ? { prompt: req.prompt } : {}
          if (isRecord(req)) {
            if (req.taskClass !== undefined) payload.taskClass = req.taskClass
            if (req.maxTier !== undefined) payload.maxTier = req.maxTier
            if (req.timeoutSeconds !== undefined) payload.timeoutSeconds = req.timeoutSeconds
          }
          return request<{ jobId: string }>('delegate.run', payload)
        },
        await: (jobId: string) => request<WidgetDelegateResult>('delegate.await', { jobId }),
        status: (jobId?: string) =>
          request<WidgetDelegateStatus[]>('delegate.status', jobId !== undefined ? { jobId } : {}),
        cancel: (jobId: string) => request<void>('delegate.cancel', { jobId })
      },
      backend: {
        call: <T = unknown>(method: string, args?: Record<string, unknown>, timeoutMs?: number) => {
          const payload: Record<string, unknown> = { method }
          if (args !== undefined) payload.args = args
          if (typeof timeoutMs === 'number' && timeoutMs > 0) payload.timeoutMs = timeoutMs
          return request<T>('backend.call', payload, timeoutMs)
        },
        onEvent(event: string, cb: (payload: unknown) => void) {
          if (typeof event !== 'string' || !event || typeof cb !== 'function') return () => {}
          const list = listeners.backendEvent.get(event) ?? []
          listeners.backendEvent.set(event, list)
          return on(list, cb)
        },
        status: () =>
          request<BackendStatus>('backend.status', {}).then((s) => {
            if (isRecord(s)) lastBackendStatus = clone(s)
            return s
          }),
        onStatus(cb: (status: BackendStatus) => void) {
          if (typeof cb !== 'function') return () => {}
          const off = on(listeners.backendStatus, cb)
          if (lastBackendStatus) {
            try {
              cb(clone(lastBackendStatus))
            } catch (err) {
              console.error('[kleron]', err)
            }
          }
          return off
        }
      }
    })
  }

  function applyTheme(theme: Theme): void {
    kleron.theme = clone(theme)
    if (typeof document !== 'undefined') {
      const root = document.documentElement
      for (const [name, value] of Object.entries(theme.vars)) root.style.setProperty(name, value)
      root.style.colorScheme = theme.colorMode
      root.classList.toggle('dark', theme.colorMode === 'dark')
      root.classList.toggle('light', theme.colorMode === 'light')
    }
    emit(listeners.theme, kleron.theme as Theme)
  }

  function dispatchCommand(command: string): void {
    emit(listeners.command.get(command) ?? [], command)
  }

  const host: MockHost = {
    kleron: kleron as unknown as KleronWidget.SdkV3,
    install() {
      const g = globalThis as Record<string, unknown>
      const hadWindow = typeof g.window === 'object' && g.window !== null
      const before = g.kleron
      const beforeWindow = hadWindow ? (g.window as Record<string, unknown>).kleron : undefined
      g.kleron = kleron
      if (hadWindow) (g.window as Record<string, unknown>).kleron = kleron
      return () => {
        g.kleron = before
        if (hadWindow) (g.window as Record<string, unknown>).kleron = beforeWindow
      }
    },
    data: {},
    contextCards: [],
    selections: [],
    openedUrls: [],
    chatDrafts: [],
    delegateRuns: [],
    delegateCancelled: [],
    backendCalls: [],
    calls: [],
    logs: [],
    files: new Map(Object.entries(options.files ?? {})),
    subscriptions: new Set(),
    records: (typeId) => [...(store.get(typeId)?.values() ?? [])].map(clone),
    refresh: () => emit(listeners.refresh as ((a: void) => void)[], undefined),
    command: dispatchCommand,
    triggerCommand: dispatchCommand,
    setTheme: applyTheme,
    setSpace(space) {
      if (!v2) return
      kleron.space = space ? { id: space.id, name: space.name } : null
      emit(listeners.space, kleron.space as Space | null)
    },
    setParams(params, panelId) {
      if (!v2) return
      const panel = kleron.panel as KleronWidget.Panel
      if (panelId !== undefined) panel.id = panelId
      panel.params = clone(params)
      emit(listeners.params, panel.params)
    },
    emitModelChange(changes) {
      const byType = new Map<string, ModelChange[]>()
      for (const c of changes) byType.set(c.typeId, [...(byType.get(c.typeId) ?? []), c])
      for (const [typeId, list] of byType) emit(listeners.model.get(typeId) ?? [], list)
    },
    putRecord(typeId, record) {
      const type = types.get(typeId)
      if (!type) throw new Error(`No model type "${typeId}"`)
      const id = recordIdOf(type, record)
      store.get(typeId)!.set(id, clone(record))
      host.emitModelChange([{ typeId, recordIds: [id], kind: 'upsert' }])
    },
    deleteRecord(typeId, recordId) {
      if (store.get(typeId)?.delete(recordId)) {
        host.emitModelChange([{ typeId, recordIds: [recordId], kind: 'delete' }])
      }
    },
    setUsage(brand, snapshot) {
      if (snapshot === null) usageStore.delete(brand)
      else usageStore.set(brand, clone(snapshot))
    },
    emitBackendEvent(event, payload) {
      if (!v3) return
      emit(listeners.backendEvent.get(event) ?? [], clone(payload))
    },
    setBackendStatus(status) {
      backendStatusState = clone(status)
      if (!v3) return
      lastBackendStatus = clone(status)
      emit(listeners.backendStatus, clone(status))
      emit(listeners.backendEvent.get('backend:status') ?? [], clone(status))
    },
    async flush() {
      while (pending.size > 0) await Promise.allSettled([...pending])
      // Let `.then` handlers queued by the answers run too.
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  applyTheme(options.theme ?? { colorMode: 'dark', vars: {} })
  return host
}
