// Narrow mirrors of the LSP wire types, shared by main, the preload bridge and the CodeMirror
// client. Plain JSON across contextBridge; numeric enums stay numbers, so an unknown value from a
// newer server degrades instead of failing to parse.

/**
 * The CodeMirror `LanguageId` the document resolved to. Kept a bare string: main must not import
 * renderer types, and an id with no server config means no server for the file, so a typo degrades
 * to plain editing instead of a crash.
 */
export type LspLanguageId = string

/**
 * Zero-based line and a zero-based character offset in UTF-16 code units, the encoding negotiated
 * in `initialize` (`positionEncodings: ['utf-16']`). JavaScript strings and CodeMirror count the
 * same way, so a document offset is a plain line start plus character.
 */
export interface LspPosition {
  line: number
  character: number
}

export interface LspRange {
  start: LspPosition
  end: LspPosition
}

export interface LspTextEdit {
  range: LspRange
  newText: string
}

/**
 * Sent whole with every request, not as incremental deltas: the manager re-syncs a restarted
 * server from these snapshots, and a delta stream would have nothing to replay. `version` is
 * monotonic per document, so a late response can be discarded against a newer buffer.
 */
export interface LspTextDocument {
  /** `file://` URI — the key every server and diagnostic payload uses. */
  uri: string
  /** OS path, used to resolve the workspace root and pick a server. */
  filePath: string
  languageId: LspLanguageId
  text: string
  version: number
}

export interface LspDocumentPositionRequest {
  document: LspTextDocument
  position: LspPosition
}

export interface LspDocumentRequest {
  document: LspTextDocument
}

/** Every bridge call resolves rather than rejects — LSP failure is normal. */
export type LspResult<T> = { ok: true; result: T } | { ok: false; error: string }

export interface LspDiagnostic {
  range: LspRange
  /** 1 = error, 2 = warning, 3 = information, 4 = hint. */
  severity?: number
  code?: string | number
  source?: string
  message: string
}

export interface LspDiagnosticsPayload {
  uri: string
  diagnostics: LspDiagnostic[]
  /**
   * Registry id of the server that published this set. A `.vue` file is diagnosed by Volar and
   * typescript-language-server, each publishing only its own findings. Without the id the renderer
   * would treat the second payload as a correction of the first and show only the last one.
   */
  serverId: string
  /** Document version the server diagnosed, when it reports one. */
  version?: number
}

/**
 * How a completion request was triggered — servers use this to decide whether
 * to answer at all, which is what makes `editor.suggestOnTriggerCharacters`
 * mean something over LSP (CodeMirror itself has no trigger-character concept).
 */
export interface LspCompletionContext {
  /** 1 = invoked, 2 = trigger character, 3 = re-request for an incomplete list. */
  triggerKind: 1 | 2 | 3
  triggerCharacter?: string
}

export interface LspCompletionRequest extends LspDocumentPositionRequest {
  context?: LspCompletionContext
}

export interface LspCompletionItem {
  label: string | { label: string; detail?: string; description?: string }
  /** LSP `CompletionItemKind`; 1 = Text … 25 = TypeParameter. */
  kind?: number
  detail?: string
  documentation?: unknown
  sortText?: string
  filterText?: string
  insertText?: string
  /** 1 = plain text, 2 = snippet. */
  insertTextFormat?: number
  textEdit?:
    | LspTextEdit
    | {
        newText: string
        insert: LspRange
        replace: LspRange
      }
  additionalTextEdits?: LspTextEdit[]
  commitCharacters?: string[]
  deprecated?: boolean
  preselect?: boolean
  data?: unknown
}

export interface LspCompletionList {
  isIncomplete?: boolean
  items: LspCompletionItem[]
}

export interface LspHover {
  /** `string`, `MarkupContent`, `MarkedString` or an array of them. */
  contents: unknown
  range?: LspRange
}

export interface LspLocation {
  uri: string
  range: LspRange
}

export interface LspSymbolInformation {
  name: string
  /** LSP `SymbolKind`; 1 = File … 26 = TypeParameter. */
  kind: number
  /** Flat `SymbolInformation` shape. */
  location?: LspLocation
  /** Hierarchical `DocumentSymbol` shape. */
  range?: LspRange
  selectionRange?: LspRange
  children?: LspSymbolInformation[]
  detail?: string
  containerName?: string
}

/**
 * Every request the bridge carries, as `kind` mapped to `{ params, result }`. One `lsp:request`
 * channel with a discriminated payload means adding a method is one entry here, not edits across
 * three processes.
 */
export interface LspRequestMap {
  completion: { params: LspCompletionRequest; result: LspCompletionList }
  hover: { params: LspDocumentPositionRequest; result: LspHover | null }
  definition: { params: LspDocumentPositionRequest; result: LspLocation[] }
  references: { params: LspDocumentPositionRequest; result: LspLocation[] }
  documentSymbols: { params: LspDocumentRequest; result: LspSymbolInformation[] }
}

export type LspRequestKind = keyof LspRequestMap
export type LspRequestParams<K extends LspRequestKind> = LspRequestMap[K]['params']
export type LspRequestResult<K extends LspRequestKind> = LspRequestMap[K]['result']

/** The `{ kind, params }` pair as it crosses IPC, correlated per kind. */
export type LspRequestEnvelope = {
  [K in LspRequestKind]: { kind: K; params: LspRequestParams<K> }
}[LspRequestKind]

/**
 * Document lifecycle, sent one-way (`ipcRenderer.send`). These must not be
 * `invoke`: a `didChange` on every debounce tick that awaited a round trip
 * would put IPC latency on the typing path for no answer.
 */
export type LspNotification =
  | { kind: 'didOpen'; document: LspTextDocument }
  | { kind: 'didChange'; document: LspTextDocument }
  | { kind: 'didSave'; document: LspTextDocument }
  | { kind: 'didClose'; uri: string; filePath: string; languageId: LspLanguageId }

export type LspServerState =
  /** No server is configured for this language (JSON, CSS, HTML, Markdown…). */
  | 'unavailable'
  /** Spawned, `initialize` in flight. */
  | 'starting'
  /** Initialized and answering. */
  | 'running'
  /** Died; a restart is scheduled. */
  | 'restarting'
  /**
   * A server we do not own (a TCP peer) is unreachable, its port closed, and we reconnect at a
   * fixed interval. Neutral, not a fault: the peer being offline is the expected steady state,
   * distinct from a crash we would `restart` or a binary we would call `failed`.
   */
  | 'waiting'
  /** Shut down deliberately (project closed, app quitting). */
  | 'stopped'
  /** Gave up — binary missing, or the restart budget is spent. */
  | 'failed'

/**
 * What the server told us it can do, narrowed to the features the client
 * actually asks for. The client checks these before issuing a request, so a
 * server without `references` produces a "no references" message rather than a
 * ten-second timeout.
 */
export interface LspServerCapabilities {
  completion: boolean
  /** Characters that may open the popup on their own; the server's list. */
  completionTriggerCharacters: string[]
  hover: boolean
  definition: boolean
  references: boolean
  documentSymbols: boolean
}

export interface LspServerStatus {
  /** Registry id of the server config (`typescript`, `rust-analyzer`, …). */
  serverId: string
  /**
   * Human name for the status badge, when the config gives one. Ids are spelled
   * for machines; without this the renderer would need its own id → name table,
   * which cannot know about servers the user declared.
   */
  displayName?: string
  /** Workspace root this session is scoped to. */
  root: string
  /** Language ids the session serves. */
  languageIds: LspLanguageId[]
  state: LspServerState
  /** Crash reason, missing binary, or what it is waiting on. */
  message?: string
  /** Consecutive crash restarts; a crash after a long enough run counts from 1 again. */
  restarts: number
  /** Resolved at `initialize`; absent until the session is running. */
  capabilities?: LspServerCapabilities
}

/**
 * Pushed when a space hidden past its grace period gives up its servers. The renderer forgets
 * these sessions' statuses and diagnostics, so a stale squiggle or `stopped` badge doesn't outlive
 * them.
 */
export interface LspReleasedPayload {
  /**
   * The disposed sessions, keyed as statuses are (`serverId` + `root`), each
   * with the open documents it served. A server another visible space still
   * uses isn't released, so its diagnostics stay.
   */
  sessions: { serverId: string; root: string; uris: string[] }[]
}

/**
 * Where a registry entry entered from, flattened for the UI. The two `user` layers
 * (`~/.config/kleron/lsp.json` and `.kleron/lsp.json`) are split into `global` and `project` here
 * so the settings table can badge them and open the right file to edit one.
 */
export type LspRegistryEntrySource = 'builtin' | 'catalog' | 'global' | 'project'

/**
 * A registry entry's status for the settings table, collapsing the live
 * per-session `LspServerState` into the handful of states the row shows.
 * `idle` = installed and enabled but no file of its language is open right now.
 */
export type LspRegistryEntryStatus = 'running' | 'starting' | 'idle' | 'not-installed' | 'disabled'

export interface LspRegistryEntry {
  /** Registry id (`typescript`, `gopls`, a user-chosen id). */
  id: string
  source: LspRegistryEntrySource
  /** Resolved binary path when found, else the bare command as declared. */
  command: string
  /**
   * `host:port` for a server Kleron connects to instead of spawning. Such an
   * entry has no `command`, and the row shows this in its place — otherwise it
   * renders a blank line where every other row explains itself.
   */
  address?: string
  /** One line of guidance for the row (how to change a port, what must run). */
  notes?: string
  /** Whether `command` resolved to a real executable. */
  resolved: boolean
  /** Present when the binary could not be found — the reason to show. */
  unavailableReason?: string
  /** Copyable install command for a not-found builtin/catalog server. */
  installHint?: string
  languageIds: LspLanguageId[]
  /** In `editor.lsp.disabled` — the enable/disable toggle reflects this. */
  disabled: boolean
  status: LspRegistryEntryStatus
  /** A `user` entry can be edited/removed; builtin/catalog cannot. */
  editable: boolean
  /** Absolute path of the `lsp.json` a `user` entry was read from. */
  configPath?: string
  /** A `user` entry's editable fields as written in its lsp.json, for the settings editor. */
  spec?: LspUserServerInput
}

/** A parse or validation failure in one of the `lsp.json` files. */
export interface LspConfigError {
  scope: 'global' | 'project'
  path: string
  message: string
}

export interface LspRegistrySnapshot {
  entries: LspRegistryEntry[]
  /** lsp.json files that failed to load — surfaced as their own error rows. */
  errors: LspConfigError[]
  /** `~/.config/kleron/lsp.json` — the file the "Add server" flow writes. */
  globalConfigPath: string
  /** `.kleron/lsp.json`, or null when no project is open. */
  projectConfigPath: string | null
}

export type LspUserServerScope = 'global' | 'project'

/**
 * The `{ id, command, … }` fields the settings editor sends to main. A tcp server has
 * no command; an empty one is dropped from the entry.
 */
export interface LspUserServerInput {
  id: string
  command: string
  args?: string[]
  extensions?: string[]
  languageIds?: string[]
  rootMarkers?: string[]
}

/** The result of adding or updating a user server; `errors` are the validator's messages. */
export type LspAddServerResult = { ok: true } | { ok: false; errors: string[] }

/**
 * A removed user server as it was written (every key, not just the editor's) and its
 * position, which is what Undo hands back to `lspAddUserServer`.
 */
export type LspRemoveServerResult =
  { ok: true; entry: LspUserServerInput; index: number } | { ok: false; errors: string[] }
