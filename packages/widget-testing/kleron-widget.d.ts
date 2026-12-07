// =============================================================================
// kleron-widget.d.ts: types for `window.kleron`, the Kleron widget SDK.
// =============================================================================
// The source of truth for the SDK's shape. Kleron serves this file at
// `kleron-widget://<id>/__kleron.d.ts`; copy it next to your widget, or
// reference it from `@kleron/widget-testing`:
//
//   /// <reference path="./kleron-widget.d.ts" />
//
// It is a global script (no imports or exports), so `kleron` and
// `window.kleron` are typed in any file that includes it.
//
// Members marked "apiVersion 2" exist only when the manifest declares
// `"apiVersion": 2`. A v1 widget never sees them.
// =============================================================================

declare namespace KleronWidget {
  /** The theme the host pushes on load and on every change. */
  interface Theme {
    colorMode: 'light' | 'dark'
    /**
     * Concrete values for the app's CSS variables (`--ui-bg`, `--ui-primary`,
     * `--ui-text-muted`, `--radius-md`, `--text-sm`, `--font-sans`, ...). The
     * SDK already writes them onto `<html>`, so CSS can use `var(--ui-bg)`.
     */
    vars: Record<string, string>
  }

  interface ContextCardPayload {
    title: string
    summary: string
    content: string
    metadata?: Record<string, unknown>
  }

  interface FsEntry {
    name: string
    dir: boolean
  }

  /** `fs.list` caps at 1000 entries and flags a cut-short result. */
  type FsList = FsEntry[] & { truncated?: true }

  /** The settings `kleron.settings.get` may read (`settings.read`). */
  type SafeSettingKey =
    | 'appearance.colorMode'
    | 'theme.name'
    | 'theme.darkSurface'
    | 'editor.fontSize'
    | 'editor.fontFamily'
    | 'editor.tabSize'
    | 'editor.formatOnSave'

  /** Names `kleron.request` accepts. Each needs its manifest permission. */
  type RequestName =
    | 'fs.read'
    | 'fs.write'
    | 'fs.list'
    | 'settings.get'
    | 'shell.openExternal'
    | 'model.types'
    | 'model.query'
    | 'model.get'
    | 'model.write'
    | 'model.subscribe'
    | 'model.unsubscribe'
    | 'select'
    | 'space'

  // ── Project model (apiVersion 2) ──────────────────────────────────────────

  type JSONSchema = Record<string, unknown>

  type ModelSource =
    | { kind: 'json-file'; path: string; pointer?: string }
    | { kind: 'json-dir'; path: string; glob?: string }
    | { kind: 'frontmatter'; glob: string }
    | { kind: 'sqlite'; path: string; table: string }

  interface ModelType {
    id: string
    label: string
    titleField?: string
    schema: JSONSchema
    source: ModelSource
    writable: boolean
    readOnlyReason?: string
    idField?: string
    idStable: boolean
    /** Field name → the type id it points at. */
    relations: Record<string, string>
    diagnostics: string[]
  }

  /** Name a record by type and id. Kleron fills in the space itself. */
  interface Ref {
    typeId: string
    recordId: string
  }

  /** A record's ref as Kleron returns it, stamped with its space. */
  interface RecordRef extends Ref {
    spaceId: string
  }

  interface ModelIssue {
    /** A JSON pointer into the record, or '' for the record as a whole. */
    path: string
    message: string
  }

  interface ModelRecord<T = Record<string, unknown>> {
    ref: RecordRef
    title: string
    data: T
    /** Schema problems Kleron found reading the record. Absent when valid. */
    issues?: ModelIssue[]
  }

  interface ModelQuery {
    typeId: string
    /** Field → value. A scalar matches equal values or array fields holding it; an array matches any item. */
    filter?: Record<string, unknown>
    /** Case-insensitive substring over the records' string fields. */
    search?: string
    sort?: { field: string; dir: 'asc' | 'desc' }[]
    /** Page size, default 50, at most 200. */
    limit?: number
    /** The previous page's `nextCursor`. */
    cursor?: string
  }

  interface ModelPage<T = Record<string, unknown>> {
    records: ModelRecord<T>[]
    nextCursor: string | null
    total?: number
  }

  interface ModelTypes {
    /** False when the project has no `.kleron/model.json`. */
    declared: boolean
    /** Only the types this widget may read or write. */
    types: ModelType[]
  }

  interface ModelWriteOptions {
    /** Fields to remove. */
    unset?: string[]
    /** Create the record. Without it, the record must exist. */
    create?: boolean
  }

  /** `model.write` resolves either way; check `ok`. A schema failure lists its issues. */
  type ModelWriteResult<T = Record<string, unknown>> =
    | { ok: true; written: boolean; record: ModelRecord<T> }
    | { ok: false; error: string; issues?: ModelIssue[] }

  interface ModelChange {
    typeId: string
    /** Empty means "re-read the whole type". */
    recordIds: string[]
    kind: 'upsert' | 'delete'
    renames?: { from: string; to: string }[]
  }

  interface Selection<T = Record<string, unknown>> {
    record: ModelRecord<T>
    type: { id: string; label: string }
  }

  /** The space the widget is showing: never a path. */
  interface Space {
    id: string
    name: string
  }

  interface Model {
    types(): Promise<ModelTypes>
    query<T = Record<string, unknown>>(query: ModelQuery): Promise<ModelPage<T>>
    /** Resolves `null` when there is no such record. */
    get<T = Record<string, unknown>>(ref: Ref): Promise<ModelRecord<T> | null>
    write<T = Record<string, unknown>>(
      ref: Ref,
      patch: Record<string, unknown>,
      opts?: ModelWriteOptions
    ): Promise<ModelWriteResult<T>>
    /** Called with each batch of changes to `typeId`. Returns an unsubscribe function. */
    subscribe(typeId: string, cb: (changes: ModelChange[]) => void): () => void
  }

  interface Panel {
    /** The Dockview panel id while a panel shows the widget, else `null`. */
    id: string | null
    /** This panel's params: `{}` for the gadget and a singleton panel. */
    params: Record<string, unknown>
    /** Replays the current params, then calls on every change. Returns an unsubscribe function. */
    onParams(cb: (params: Record<string, unknown>) => void): () => void
  }

  type Unsubscribe = () => void

  interface Sdk {
    /** The manifest `id`. */
    readonly widgetId: string
    /** The latest theme, or `null` before the first one arrives. */
    theme: Theme | null
    /** Merge data the manifest's trigger binds read (label, badge, tooltip, pulse). Under ~64K characters. */
    setData(data: Record<string, unknown>): void
    /** Pin a context card into chat. Granted unless `permissions.contextCards` is `false`. */
    createContextCard(payload: ContextCardPayload): void
    /** `refresh.interval` ticks and, with `refresh.onFocus`, window focus. */
    onRefresh(cb: () => void): Unsubscribe
    /** A `bridge-command` action or a `menu` item with this `command`. */
    onCommand(command: string, cb: (command: string) => void): Unsubscribe
    /** Replays the current theme, then calls on every change. */
    onTheme(cb: (theme: Theme) => void): Unsubscribe
    /**
     * The generic call. Rejects with an `Error` whose message is `denied`,
     * `not found`, `too large`, `write failed`, `error`, or `timeout` (30 s).
     */
    request<T = unknown>(name: RequestName, args?: Record<string, unknown>): Promise<T>
    /** Files under the widget's own data folder (`fs.widget`). At most 5 MB per file. */
    fs: {
      read(path: string): Promise<string>
      write(path: string, text: string): Promise<void>
      list(path?: string): Promise<FsList>
    }
    /** `settings.read`. */
    settings: {
      get(key: SafeSettingKey): Promise<unknown>
    }
    /** `shell.openExternal`: http(s) URLs only. */
    openExternal(url: string): Promise<void>
    /**
     * Logs to the widget's dev log, which `kleron_widget_logs` reads. A no-op
     * unless Settings → Widgets → Widget dev mode is on.
     */
    log(...args: unknown[]): void
    /** `true` while widget dev mode is on; absent otherwise. */
    readonly devMode?: true

    // ── apiVersion 2 ────────────────────────────────────────────────────────

    /** apiVersion 2. */
    readonly apiVersion?: 2
    /** apiVersion 2: the space shown, or `null` with no project open. */
    space?: Space | null
    /** apiVersion 2: replays the current space, then calls on every change. */
    onSpace?(cb: (space: Space | null) => void): Unsubscribe
    /** apiVersion 2: the project model, for the types the manifest names. */
    model?: Model
    /** apiVersion 2: show a record in Kleron's selection (needs `model.read` on its type). */
    select?<T = Record<string, unknown>>(ref: Ref): Promise<Selection<T>>
    /** apiVersion 2. */
    panel?: Panel
  }

  /** The SDK as a manifest with `"apiVersion": 2` sees it: every v2 member present. */
  interface SdkV2 extends Sdk {
    readonly apiVersion: 2
    space: Space | null
    onSpace(cb: (space: Space | null) => void): Unsubscribe
    model: Model
    select<T = Record<string, unknown>>(ref: Ref): Promise<Selection<T>>
    panel: Panel
  }
}

/** The Kleron widget SDK, injected by `<script src="/__kleron.js">`. */
// eslint-disable-next-line no-var -- a global the SDK sets on `window` must be a `var`
declare var kleron: KleronWidget.SdkV2

interface Window {
  kleron: KleronWidget.SdkV2
}
