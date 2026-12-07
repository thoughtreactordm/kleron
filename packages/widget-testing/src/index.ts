// The SDK types are a global script (`kleron` on window), which can't be imported.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../kleron-widget.d.ts" />
// =============================================================================
// @kleron/widget-testing — a mock Kleron host for unit-testing widget logic.
// =============================================================================
// `createMockHost()` builds a `kleron` object with the SDK's members and the
// host's rules (permission checks, error messages, the model's paging and write
// results), backed by in-memory files, settings and model records. Tests drive
// the host side (refresh, commands, theme, space, params, model changes) and
// inspect what the widget did (setData, context cards, selections, calls, logs).
//
// It mirrors kleron-widget.d.ts, which is the SDK's source of truth. Kleron's
// own tests check that the mock and the real SDK have the same members.
// =============================================================================

type Theme = KleronWidget.Theme
type Space = KleronWidget.Space
type Ref = KleronWidget.Ref
type ModelChange = KleronWidget.ModelChange
type ModelIssue = KleronWidget.ModelIssue
type ModelRecord = KleronWidget.ModelRecord

/** The manifest's `permissions` block, as Kleron reads it. */
export interface MockPermissions {
  network?: string[]
  'shell.openExternal'?: boolean
  contextCards?: boolean
  'fs.widget'?: boolean
  'settings.read'?: boolean
  'model.read'?: string[]
  'model.write'?: string[]
}

/** A model type for the mock. Only `id` is required. */
export interface MockModelType {
  id: string
  label?: string
  /** The field holding each record's id. Default `id`. */
  idField?: string
  /** The field shown as each record's title. Default: the id. */
  titleField?: string
  /** Default true. A read-only type refuses writes, as a sqlite source does. */
  writable?: boolean
  schema?: Record<string, unknown>
  relations?: Record<string, string>
  /** Schema check for writes: return issues to refuse one. */
  validate?(record: Record<string, unknown>): ModelIssue[]
}

export interface MockHostOptions {
  widgetId?: string
  /** Default 2. Version 1 leaves every v2 member off `kleron`, as Kleron does. */
  apiVersion?: 1 | 2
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
  kleron: KleronWidget.SdkV2
  /** Set `globalThis.kleron` (and `window.kleron` when there is a window). Returns an undo. */
  install(): () => void

  // ── What the widget did ────────────────────────────────────────────────
  /** Everything merged by `setData`. */
  data: Record<string, unknown>
  contextCards: KleronWidget.ContextCardPayload[]
  /** Records the widget selected, in order. */
  selections: Ref[]
  openedUrls: string[]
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
  command(command: string): void
  setTheme(theme: Theme): void
  setSpace(space: Space | null): void
  setParams(params: Record<string, unknown>, panelId?: string | null): void
  /** Send model changes to the widget's subscribers. */
  emitModelChange(changes: ModelChange[]): void
  /** Change a record outside the widget (a file edit) and tell subscribers. */
  putRecord(typeId: string, record: Record<string, unknown>): void
  /** Delete a record outside the widget and tell subscribers. */
  deleteRecord(typeId: string, recordId: string): void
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
const MAX_FILE_BYTES = 5 * 1024 * 1024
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

export function createMockHost(options: MockHostOptions = {}): MockHost {
  const widgetId = options.widgetId ?? 'test-widget'
  const v2 = (options.apiVersion ?? 2) === 2
  const perms = options.permissions ?? {}
  const devMode = options.devMode ?? true
  const readTypes = new Set(v2 ? (perms['model.read'] ?? []) : [])
  const writeTypes = new Set(v2 ? (perms['model.write'] ?? []) : [])
  const contextCardsOn = perms.contextCards !== false

  const types = new Map<string, MockModelType>()
  const store = new Map<string, Map<string, Record<string, unknown>>>()
  for (const type of options.model?.types ?? []) {
    types.set(type.id, type)
    const byId = new Map<string, Record<string, unknown>>()
    for (const r of options.model?.records?.[type.id] ?? []) byId.set(recordIdOf(type, r), clone(r))
    store.set(type.id, byId)
  }

  const listeners = {
    refresh: [] as (() => void)[],
    theme: [] as ((t: Theme) => void)[],
    command: new Map<string, ((c: string) => void)[]>(),
    params: [] as ((p: Record<string, unknown>) => void)[],
    space: [] as ((s: Space | null) => void)[],
    model: new Map<string, ((c: ModelChange[]) => void)[]>()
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
    const title = type.titleField ? data[type.titleField] : undefined
    const issues = type.validate?.(data) ?? []
    return {
      ref: { typeId: type.id, recordId, spaceId: host.kleron.space?.id ?? 'space-1' },
      title: typeof title === 'string' && title ? title : recordId,
      data: clone(data),
      ...(issues.length > 0 ? { issues } : {})
    }
  }

  function typeInfo(type: MockModelType): KleronWidget.ModelType {
    return {
      id: type.id,
      label: type.label ?? type.id,
      ...(type.titleField ? { titleField: type.titleField } : {}),
      schema: type.schema ?? { type: 'object' },
      source: { kind: 'json-dir', path: `data/${type.id}` },
      writable: type.writable !== false,
      ...(type.writable === false ? { readOnlyReason: 'read-only source' } : {}),
      idField: type.idField ?? 'id',
      idStable: true,
      relations: type.relations ?? {},
      diagnostics: []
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

  function write(args: Record<string, unknown>): KleronWidget.ModelWriteResult {
    const ref = readRef(args.ref)
    if (!writeTypes.has(ref.typeId) || !isRecord(args.patch)) fail('denied')
    const type = types.get(ref.typeId)
    if (!type) fail(`No model type "${ref.typeId}"`)
    if (type.writable === false) return { ok: false, error: `${type.id} is read-only` }
    const byId = store.get(type.id)!
    const current = byId.get(ref.recordId)
    const create = args.create === true
    if (create && current)
      return { ok: false, error: `${ref.typeId}/${ref.recordId} already exists` }
    if (!create && !current) return { ok: false, error: `No record ${ref.typeId}/${ref.recordId}` }
    const next: Record<string, unknown> = {
      ...(current ?? { [type.idField ?? 'id']: ref.recordId }),
      ...clone(args.patch)
    }
    for (const field of Array.isArray(args.unset) ? args.unset : []) {
      if (typeof field === 'string') delete next[field]
    }
    const issues = type.validate?.(next) ?? []
    if (issues.length > 0)
      return { ok: false, error: 'The record does not match its schema', issues }
    const written = JSON.stringify(current) !== JSON.stringify(next)
    const newId = recordIdOf(type, next)
    if (written) {
      if (newId !== ref.recordId) byId.delete(ref.recordId)
      byId.set(newId, next)
      queueMicrotask(() =>
        host.emitModelChange([
          {
            typeId: type.id,
            recordIds: [newId],
            kind: 'upsert',
            ...(newId !== ref.recordId ? { renames: [{ from: ref.recordId, to: newId }] } : {})
          }
        ])
      )
    }
    return { ok: true, written, record: toRecord(type, next) }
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

  /** The host side of `kleron.request`: what Kleron's dispatcher answers. */
  function dispatch(name: string, args: Record<string, unknown>): unknown {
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
        if (readTypes.size + writeTypes.size === 0) fail('denied')
        return {
          declared: types.size > 0,
          types: [...types.values()]
            .filter((t) => readTypes.has(t.id) || writeTypes.has(t.id))
            .map(typeInfo)
        }
      case 'model.query':
        return query(args.query)
      case 'model.get': {
        const ref = readRef(args.ref)
        const type = readable(ref.typeId)
        const data = store.get(type.id)?.get(ref.recordId)
        return data ? toRecord(type, data) : null
      }
      case 'model.write':
        return write(args)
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
    fail('unknown')
  }

  function request<T = unknown>(name: string, args?: Record<string, unknown>): Promise<T> {
    const callArgs = clone(args ?? {})
    const promise = Promise.resolve().then(() => {
      try {
        const data = dispatch(name, callArgs)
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
      apiVersion: 2,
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
        write: (ref: Ref, patch: Record<string, unknown>, opts?: KleronWidget.ModelWriteOptions) =>
          request('model.write', {
            ref: plainRef(ref),
            patch: patch ?? {},
            ...(opts?.unset ? { unset: opts.unset } : {}),
            ...(opts?.create ? { create: true } : {})
          }),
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

  const host: MockHost = {
    kleron: kleron as unknown as KleronWidget.SdkV2,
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
    calls: [],
    logs: [],
    files: new Map(Object.entries(options.files ?? {})),
    subscriptions: new Set(),
    records: (typeId) => [...(store.get(typeId)?.values() ?? [])].map(clone),
    refresh: () => emit(listeners.refresh as ((a: void) => void)[], undefined),
    command: (command) => emit(listeners.command.get(command) ?? [], command),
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
    async flush() {
      while (pending.size > 0) await Promise.allSettled([...pending])
      // Let `.then` handlers queued by the answers run too.
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  applyTheme(options.theme ?? { colorMode: 'dark', vars: {} })
  return host
}
