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
// Members marked "apiVersion 2" exist when the manifest declares
// `"apiVersion": 2` or higher. Members marked "apiVersion 3" exist only when
// the manifest declares `"apiVersion": 3`. Older widgets never see newer
// members.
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
    | 'model.subscribe'
    | 'model.unsubscribe'
    | 'select'
    | 'space'
    | 'usage.get'
    | 'usage.getAll'
    | 'chat.draft'
    | 'delegate.run'
    | 'delegate.await'
    | 'delegate.status'
    | 'delegate.cancel'
    | 'backend.call'
    | 'backend.status'

  // ── Kleron data (apiVersion 2): read-only cards and docs ──────────────────

  type JSONSchema = Record<string, unknown>

  /** The types a widget can read: the board's cards and the wiki's docs. */
  type ModelTypeId = 'kleron.card' | 'kleron.doc'

  interface ModelType {
    id: string
    label: string
    /** The field that titles a record. */
    titleField: string
    /** The record's fields, as JSON Schema. */
    schema: JSONSchema
    /** Field name → the type id it points at. */
    relations: Record<string, string>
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

  interface ModelRecord<T = Record<string, unknown>> {
    ref: RecordRef
    title: string
    /** The card's or doc's fields, plus its markdown body as `$body`. */
    data: T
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
    total: number
  }

  interface ModelTypes {
    /** Only the types this widget may read. */
    types: ModelType[]
  }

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

  // ── Host agent capabilities & companion backend (apiVersion 3) ────────────

  /** Supported AI provider brands reported by `kleron.usage`. */
  type AgentBrand =
    | 'claude'
    | 'cursor'
    | 'ollama'
    | 'openai'
    | 'openrouter'
    | 'vercel-gateway'
    | 'kimi'
    | 'antigravity'
    | 'kiro'

  /** One rolling quota window (or per-model quota) on a provider account. */
  interface ProviderUsageWindow {
    id: string
    label: string
    subtitle?: string
    /** Percent of the window consumed, clamped to 0–100. */
    percentUsed: number
    /** Unix epoch ms when the window resets, or `null` when unknown. */
    resetsAt: number | null
    /** Window length in minutes, or `null` when unknown. */
    windowMinutes: number | null
    model?: string
    active?: boolean
    appliesTo?: string[]
    pool?: string
  }

  /** A prepaid or metered credit balance for key-based gateways. */
  interface ProviderUsageCredits {
    label: string
    balance: number | null
    total?: number | null
    unit: 'usd' | 'credits' | 'requests' | 'tokens'
    unlimited?: boolean
    currency?: string
    spent?: number | null
  }

  type ProviderUsageSource =
    'oauth-api' | 'session-log' | 'api-key' | 'ide-state' | 'cli-command' | 'none'

  /** Normalized account-level usage picture for one agent brand. */
  interface ProviderUsageSnapshot {
    brand: AgentBrand
    available: boolean
    limitsAvailable: boolean
    signedOut?: boolean
    notStarted?: boolean
    unmetered?: boolean
    readingOff?: boolean
    planName: string | null
    windows: ProviderUsageWindow[]
    credits: ProviderUsageCredits[]
    source: ProviderUsageSource
    error: string | null
    /** Unix epoch ms when this snapshot was produced. */
    updatedAt: number
    statusUrl: string | null
  }

  /** Provider usage snapshots (`permissions["usage.read"]: true`). */
  interface Usage {
    /** Cached or freshly fetched snapshot for one brand, or `null` if unavailable. */
    get(brand: AgentBrand): Promise<ProviderUsageSnapshot | null>
    /** All currently cached snapshots keyed by brand. */
    getAll(): Promise<Partial<Record<AgentBrand, ProviderUsageSnapshot>>>
  }

  interface ChatDraftRequest {
    prompt: string
    contextCards?: ContextCardPayload[]
  }

  /** Interactive chat handoff (`permissions["chat.draft"]: true`). Never auto-sends. */
  interface Chat {
    /** Open/focus chat, prefill the prompt and pin any context cards for the user to review and send. */
    draft(req: ChatDraftRequest): Promise<void>
  }

  /** Delegate routing tier ceiling allowed for v3 widgets (`'strong'` is not reachable). */
  type WidgetDelegateMaxTier = 'local' | 'cheap' | 'standard'

  /** Read-only task classes a v3 widget may request on `kleron.delegate.run`. */
  type WidgetDelegateTaskClass = 'read-digest' | 'search' | 'writing' | 'reasoning' | 'review'

  interface WidgetDelegateRunRequest {
    prompt: string
    taskClass?: WidgetDelegateTaskClass
    /** Clamped to `min(requested, manifest maxTier, global widgets.delegateMaxTier)`. */
    maxTier?: WidgetDelegateMaxTier
    /** Clamped to host max (120 s; default 60 s). */
    timeoutSeconds?: number
  }

  interface WidgetDelegateResult {
    jobId: string
    success: boolean
    result: string
    model: string
    durationMs: number
    inputTokens?: number
    outputTokens?: number
    costUsd?: number
    error?: string
    /** Set when `delegate.await` timed out before the job finished. */
    stillRunning?: true
    status?: 'queued' | 'running'
  }

  interface WidgetDelegateStatus {
    jobId: string
    model: string
    status: 'queued' | 'running' | 'done' | 'failed'
    promptHead: string
    startedAt: number
    finishedAt?: number
    durationMs?: number
    success?: boolean
    error?: string
  }

  /** Bounded, strictly read-only delegate jobs (`permissions["delegate.run"]`). */
  interface Delegate {
    /** Start a bounded read-only delegate job scoped to this widget's space. */
    run(req: WidgetDelegateRunRequest): Promise<{ jobId: string }>
    /** Wait for a delegate job started by this widget to finish. */
    await(jobId: string): Promise<WidgetDelegateResult>
    /** Inspect status for one job or all jobs owned by this widget. */
    status(jobId?: string): Promise<WidgetDelegateStatus[]>
    /** Cancel a queued or running delegate job owned by this widget. */
    cancel(jobId: string): Promise<void>
  }

  type BackendState = 'stopped' | 'starting' | 'running' | 'crashed'

  interface BackendStatus {
    state: BackendState
    error?: string
  }

  /**
   * Host-relayed stdio JSON-RPC bridge to an approved companion process
   * (`backend` block + `permissions["backend.process"]: true`).
   */
  interface Backend {
    /** Invoke a JSON-RPC method on the widget's companion process. */
    call<T = unknown>(
      method: string,
      args?: Record<string, unknown>,
      timeoutMs?: number
    ): Promise<T>
    /** Subscribe to server-initiated JSON-RPC notifications (and `backend:status`). */
    onEvent(event: string, cb: (payload: unknown) => void): Unsubscribe
    /** Query the companion process's current lifecycle state. */
    status(): Promise<BackendStatus>
    /** Subscribe to companion lifecycle transitions; replays the last known status. */
    onStatus(cb: (status: BackendStatus) => void): Unsubscribe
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
    /** A `bridge-command` action, a `menu` item, or an apiVersion 3 manifest `commands` palette entry. */
    onCommand(command: string, cb: (command: string) => void): Unsubscribe
    /** Replays the current theme, then calls on every change. */
    onTheme(cb: (theme: Theme) => void): Unsubscribe
    /**
     * The generic call. Rejects with an `Error` whose message is `denied`,
     * `not found`, `too large`, `write failed`, `error`, or `timeout` (30 s default).
     */
    request<T = unknown>(
      name: RequestName,
      args?: Record<string, unknown>,
      timeoutMs?: number
    ): Promise<T>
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

    /** apiVersion 2 or 3. */
    readonly apiVersion?: 2 | 3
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

  /** The SDK as a manifest with `"apiVersion": 3` sees it: every v2 and v3 member present. */
  interface SdkV3 extends Omit<SdkV2, 'apiVersion'> {
    readonly apiVersion: 3
    /** apiVersion 3: provider usage windows & credits (`permissions["usage.read"]`). */
    usage: Usage
    /** apiVersion 3: interactive chat composer handoff (`permissions["chat.draft"]`). */
    chat: Chat
    /** apiVersion 3: bounded read-only AI delegates (`permissions["delegate.run"]`). */
    delegate: Delegate
    /** apiVersion 3: local companion process JSON-RPC bridge (`permissions["backend.process"]`). */
    backend: Backend
  }
}

/** The Kleron widget SDK, injected by `<script src="/__kleron.js">`. */
// eslint-disable-next-line no-var -- a global the SDK sets on `window` must be a `var`
declare var kleron: KleronWidget.SdkV3

interface Window {
  kleron: KleronWidget.SdkV3
}
