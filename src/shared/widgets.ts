import type { ModelChange } from './projectModel'

// Gadget chrome (unchanged): `thin` = bottom-bar trigger only, `rich` = flyout.
// This is NOT "is a panel" — panel docking is expressed by `surfaces`/`panel`.
export type WidgetType = 'thin' | 'rich'

// Where a widget can appear. `gadget` = bottom-bar trigger/flyout (today's
// surface); `panel` = a Dockview tile via the generic widget host (WS3-5).
export type WidgetSurface = 'gadget' | 'panel'

// Additive panel-registration block (WS3-4). Present == the widget offers a
// panel surface. No Vue component is wired until WS3-5.
export interface WidgetPanelConfig {
  title?: string
  defaultSlot?: 'left' | 'right' | 'bottom'
  minWidth?: number
  minHeight?: number
  // Default true: one panel per widget. `false` (apiVersion 2) lets the user
  // open more panels, `widget:<id>:<n>`, each with its own iframe and params (W7).
  singleton?: boolean
}

// Widget API contract versions. External widgets must declare one of these as
// `apiVersion` or they are skipped at discovery. Builtins are in-process
// trusted Vue and omit it (see stores/widgets.ts loadExternalWidgets).
// Version 2 is additive (W8): model access, selection, panel params and
// `kleron.space`. Version 3 is additive (WS55): host agent capabilities
// (`usage.read`, `delegate.run`, `chat.draft`), manifest palette commands,
// and optional companion backends (`backend.process`). v1/v2 widgets keep
// working unchanged.
export const WIDGET_API_VERSIONS = [1, 2, 3] as const
export type WidgetApiVersion = (typeof WIDGET_API_VERSIONS)[number]
/** The newest version, the one new widgets should declare. */
export const WIDGET_API_VERSION = 3 as const

// Privileged origin that serves external widget bytes. Cloned from the
// `kleron-artifact://` pattern: each widget id is its own security origin, the
// id parses as the URL host, and the handler confines reads to
// `~/.kleron/widgets/<id>/`. See main/services/widgets/widgetProtocol.ts.
export const WIDGET_SCHEME = 'kleron-widget'

// A widget id is the URL host, so it must be lowercase, colon-free, and equal to
// its folder name. Chromium lowercases hosts for standard schemes anyway.
export const WIDGET_ID_PATTERN = /^[a-z][a-z0-9-]*$/

// A project-local widget (W4) runs as `<folder>--<space key>`: 8 hex digits
// derived from its space's id. So it gets one origin (and iframe, and storage)
// per space, and never shadows a global widget with the same folder name. A
// global widget can't take an id of this shape.
export const PROJECT_WIDGET_ID_PATTERN = /^[a-z][a-z0-9-]*--[0-9a-f]{8}$/

/** Whether `id` names a project-local widget (W4). */
export function isProjectWidgetId(id: string): boolean {
  return PROJECT_WIDGET_ID_PATTERN.test(id)
}

// A URL host label holds at most 63 characters, and the id is the host.
export const MAX_WIDGET_ID_LENGTH = 63

// Ids of the trusted, in-process Vue builtins. External widgets that collide
// with one of these are skipped at discovery (builtins win — see Q7). Kept in
// sync with widgets/builtins.ts (main can't import that renderer module).
export const BUILTIN_WIDGET_IDS = ['clock', 'todo', 'pokemon'] as const

// The only permission keys a v1 manifest may declare. Discovery fails closed on
// any unknown key rather than ignoring it (Q7).
export const WIDGET_PERMISSION_KEYS = [
  'network',
  'shell.openExternal',
  'contextCards',
  'fs.widget',
  'settings.read'
] as const

// Keys only an `apiVersion: 2` (or higher) manifest may declare (W2): the
// built-in model types a widget reads (`kleron.card`, `kleron.doc`).
export const WIDGET_V2_PERMISSION_KEYS = ['model.read'] as const

// Keys only an `apiVersion: 3` manifest may declare (WS55): host agent
// capabilities and optional companion backend process.
export const WIDGET_V3_PERMISSION_KEYS = [
  'usage.read',
  'chat.draft',
  'delegate.run',
  'backend.process'
] as const

export const WIDGET_DELEGATE_TIERS = ['local', 'cheap', 'standard'] as const
export type WidgetDelegateMaxTier = (typeof WIDGET_DELEGATE_TIERS)[number]

/** Read-only task classes a v3 widget may request on `kleron.delegate.run`. */
export const WIDGET_DELEGATE_TASK_CLASSES = [
  'read-digest',
  'search',
  'writing',
  'reasoning',
  'review'
] as const
export type WidgetDelegateTaskClass = (typeof WIDGET_DELEGATE_TASK_CLASSES)[number]

export interface WidgetDelegateRunRequest {
  prompt: string
  taskClass?: WidgetDelegateTaskClass
  maxTier?: WidgetDelegateMaxTier
  timeoutSeconds?: number
}

export interface WidgetDelegateResult {
  jobId: string
  success: boolean
  result: string
  model: string
  durationMs: number
  inputTokens?: number
  outputTokens?: number
  costUsd?: number
  error?: string
  stillRunning?: true
  status?: 'queued' | 'running'
}

export interface WidgetDelegateStatus {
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

export const WIDGET_BACKEND_RUNTIMES = ['node', 'system-node'] as const
export type WidgetBackendRuntime = (typeof WIDGET_BACKEND_RUNTIMES)[number]

export const WIDGET_BACKEND_RESTART_POLICIES = ['never', 'on-failure'] as const
export type WidgetBackendRestartPolicy = (typeof WIDGET_BACKEND_RESTART_POLICIES)[number]

export type WidgetBackendState = 'stopped' | 'starting' | 'running' | 'crashed'

export interface WidgetBackendStatus {
  state: WidgetBackendState
  error?: string
}

export interface WidgetBackendEvent {
  widgetId: string
  event: string
  payload: unknown
}

export interface WidgetBackendStatusEvent {
  widgetId: string
  status: WidgetBackendStatus
}

/** Prefix for Kleron-managed companion MCP server names (`widget-<id>`). */
export const WIDGET_MCP_SERVER_PREFIX = 'widget-'

/** Managed MCP server name exposed to agents (`widget-<id>`). */
export function widgetMcpServerName(widgetId: string): string {
  return `${WIDGET_MCP_SERVER_PREFIX}${widgetId}`
}

/** Unambiguous attribution string for a widget companion MCP server (`widget:<id>`). */
export function widgetMcpAttribution(widgetId: string): string {
  return `widget:${widgetId}`
}

/** Extract the owning widget id from a managed MCP server name (`widget-<id>`), else null. */
export function widgetIdFromMcpServerName(serverName: string): string | null {
  if (!serverName.startsWith(WIDGET_MCP_SERVER_PREFIX)) return null
  const id = serverName.slice(WIDGET_MCP_SERVER_PREFIX.length)
  return WIDGET_ID_PATTERN.test(id) ? id : null
}

/** True when a widget's backend block opts into exposing a companion MCP server. */
export function widgetHasMcpBackend(backend: WidgetBackendConfig | undefined): boolean {
  if (!backend || backend.mcp === undefined || backend.mcp === false) return false
  return backend.mcp === true || typeof backend.mcp === 'object'
}

export type WidgetMcpStatusState = 'stopped' | 'starting' | 'running' | 'crashed' | 'revoked'

export interface WidgetMcpStatus {
  state: WidgetMcpStatusState
  error?: string
}

export interface WidgetMcpStatusEvent {
  widgetId: string
  status: WidgetMcpStatus
}

export interface WidgetCommandConfig {
  id: string
  title: string
  icon?: string
}

export interface WidgetBackendConfig {
  entry: string
  runtime?: WidgetBackendRuntime
  mcp?: boolean | { entry?: string }
  env?: string[]
  restartPolicy?: WidgetBackendRestartPolicy
}

export interface WidgetDelegatePermission {
  maxTier?: WidgetDelegateMaxTier
  readOnly?: true
}

/** The origin an external widget's iframe reports (`kleron-widget://<id>`). */
export function widgetOrigin(id: string): string {
  return `${WIDGET_SCHEME}://${id}`
}

// =============================================================================
// Live dev widget loader (WS55-4, `widgets.devMode` only)
// =============================================================================

export type WidgetDevLinkMode = 'folder' | 'vite'

/** A dev-mode-only link to a watched build folder (`dist/`) or Vite HMR server. */
export interface WidgetDevLink {
  /** Widget id (from manifest.json). */
  id: string
  /** Display name (from manifest.json). */
  name: string
  /** Watched local build folder or local Vite dev server (HMR). */
  mode: WidgetDevLinkMode
  /** Absolute path to the build folder (folder mode) or manifest folder (vite mode). */
  dir: string
  /** Normalized loopback origin (`http://localhost:<port>` or `http://127.0.0.1:<port>`) for vite mode. */
  devServerUrl?: string
}

export type WidgetDevLinkRequest =
  { mode: 'folder'; dir: string } | { mode: 'vite'; manifestPath: string; devServerUrl: string }

// =============================================================================
// One-click widget installer (WS55-5)
// =============================================================================

export type WidgetInstallSource = 'folder' | 'zip' | 'git'

export interface WidgetInstallRequest {
  source: WidgetInstallSource
  pathOrUrl: string
  overwrite?: boolean
}

export interface WidgetInstallSuccess {
  ok: true
  id: string
  name: string
  manifest: WidgetManifest
  overwritten: boolean
}

export interface WidgetInstallConflict {
  ok: false
  conflict: true
  id: string
  name: string
  existingName?: string
  error: string
}

export interface WidgetInstallFailure {
  ok: false
  conflict?: false
  error: string
}

export type WidgetInstallResult =
  WidgetInstallSuccess | WidgetInstallConflict | WidgetInstallFailure

/**
 * Validate and normalize a Vite dev server URL. Only loopback HTTP origins
 * (`http://localhost[:port]` or `http://127.0.0.1[:port]`) are allowed; any
 * non-loopback host, non-http scheme, or embedded credentials are rejected.
 */
export function parseLoopbackDevServerUrl(
  raw: unknown
): { ok: true; origin: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'Dev server URL is required' }
  }
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    return { ok: false, error: 'Dev server URL is not a valid URL' }
  }
  if (parsed.protocol !== 'http:') {
    return { ok: false, error: 'Dev server URL must use http:// on localhost or 127.0.0.1' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Dev server URL must not include credentials' }
  }
  const host = parsed.hostname.toLowerCase()
  if (host !== 'localhost' && host !== '127.0.0.1') {
    return {
      ok: false,
      error: `Non-loopback host "${parsed.hostname}" is not allowed; use http://localhost:<port> or http://127.0.0.1:<port>`
    }
  }
  return { ok: true, origin: parsed.origin }
}

/**
 * The origin an external widget's iframe loads from and posts messages with:
 * `kleron-widget://<id>` for normal and watched-folder widgets, or the single
 * linked loopback Vite origin for a Vite HMR dev widget.
 */
export function widgetFrameOrigin(id: string, devLink?: WidgetDevLink): string {
  if (devLink?.mode === 'vite' && devLink.devServerUrl) return devLink.devServerUrl
  return widgetOrigin(id)
}

export interface WidgetBadgeRule {
  when: string
  color: string
}

export interface WidgetBadgeConfig {
  bind: string
  hideWhenZero?: boolean
  color?: {
    default: string
    rules?: WidgetBadgeRule[]
  }
}

export interface WidgetTriggerConfig {
  label?: string | { bind: string }
  badge?: WidgetBadgeConfig
  tooltip?: { bind: string } | { static: string }
  pulse?: { bind: string }
}

export interface WidgetMenuItem {
  label?: string
  command?: string
  separator?: boolean
  confirm?: boolean
}

// Deny-by-default capability grants. Absent key = not granted. The main-process
// dispatcher (widgets:call) authorizes every privileged call against these; the
// renderer never executes them. See panel-widgets-api-design Q5.
export interface WidgetPermissions {
  // CSP connect-src / img-src allowlist. Empty/absent = no remote egress.
  network?: string[]
  // shell.openExternal, http(s) only, enforced in main.
  'shell.openExternal'?: boolean
  // widget → chat context cards. Handled renderer-side; default granted.
  contextCards?: boolean
  // read/write/list confined to ~/.kleron/widgets/<id>/data/.
  'fs.widget'?: boolean
  // read-only access to an allowlisted subset of non-sensitive settings.
  'settings.read'?: boolean
  // apiVersion 2: built-in model types the widget may query, get and watch.
  'model.read'?: string[]
  // apiVersion 3 (WS55): read provider usage windows/credits.
  'usage.read'?: boolean
  // apiVersion 3 (WS55): hand a drafted prompt + context cards to chat.
  'chat.draft'?: boolean
  // apiVersion 3 (WS55): bounded, read-only delegate execution.
  'delegate.run'?: WidgetDelegatePermission
  // apiVersion 3 (WS55): run a local companion process declared in `backend`.
  'backend.process'?: boolean
}

// Privileged capabilities routed to the main dispatcher (widgets:call). setData
// and createContextCard stay renderer-side and are NOT in this list.
export const WIDGET_CAPABILITIES = [
  'fs.read',
  'fs.write',
  'fs.list',
  'settings.get',
  'shell.openExternal',
  // apiVersion 2. The model calls are also checked per type id in main.
  'model.types',
  'model.query',
  'model.get',
  'model.subscribe',
  'model.unsubscribe',
  'select',
  'space',
  // apiVersion 3 (WS55).
  'usage.get',
  'usage.getAll',
  'delegate.run',
  'delegate.await',
  'delegate.status',
  'delegate.cancel',
  'chat.draft',
  'backend.call',
  'backend.status'
] as const
export type WidgetCapability = (typeof WIDGET_CAPABILITIES)[number]

/** Request forwarded from the renderer to the main dispatcher. */
export interface WidgetCallRequest {
  widgetId: string
  name: string
  args?: Record<string, unknown>
  /**
   * The space the widget is showing, set by the renderer (never by the widget),
   * which scopes model calls. Unset: the visible space.
   */
  spaceId?: string
}

/** What `kleron.space` holds: never a path. */
export interface WidgetSpaceInfo {
  id: string
  name: string
}

/**
 * Result of a dispatched capability call. `truncated` marks a capped result
 * (fs.list); the SDK copies it onto the resolved value as `.truncated`.
 */
export type WidgetCallResult =
  { ok: true; data?: unknown; truncated?: boolean } | { ok: false; error: string }

/**
 * One external widget folder's fate after fail-closed discovery (WS3-6). Main
 * validates every folder before the renderer sees it: `ok` widgets carry a
 * parsed manifest to register; rejected ones carry a human `error` surfaced in
 * Settings → Widgets. Bytes are served by the `kleron-widget://` protocol,
 * so no `code` is shipped to the renderer.
 */
export interface WidgetDiscoveryResult {
  ok: boolean
  /** Folder name (the canonical id); falls back to the manifest id when readable. */
  id: string
  /** Display name when the manifest parsed, else the id. */
  name?: string
  manifest: WidgetManifest | null
  error?: string
  /**
   * Set on `ok` results (W5). Anything but `approved` means main did not
   * register the widget: the protocol won't serve it and the dispatcher grants
   * it nothing until the user approves its permissions.
   */
  approval?: WidgetApprovalStatus
  /** Set for a project-local widget (W4): a live space's `.kleron/widgets/<folder>/`. */
  project?: WidgetProjectInfo
  /** Set for a dev-linked widget (`widgets.devMode`, WS55-4). */
  devLink?: WidgetDevLink
}

/** Where a project-local widget comes from, and the content its trust prompt shows. */
export interface WidgetProjectInfo {
  spaceId: string
  spaceName: string
  /** The folder name under `.kleron/widgets/`, its manifest id. */
  folder: string
  /**
   * The folder's content hash now. The trust prompt sends it back, so trust
   * pins the content the user reviewed, not whatever is there when they click.
   * Absent when the folder couldn't be hashed (the result is then not `ok`).
   */
  hash?: string
}

/**
 * One atomic permission a manifest asks for, as recorded on approval:
 * `network:<host>` per normalized host, or a flag key (`fs.widget`, ...).
 */
export type WidgetPermissionGrant = string

/** What changed between the approved permission set and the manifest's. */
export interface WidgetPermissionDiff {
  added: WidgetPermissionGrant[]
  removed: WidgetPermissionGrant[]
  unchanged: WidgetPermissionGrant[]
}

/**
 * A discovered widget against its recorded approval: `new` was never
 * approved, `expanded` asks for more than was approved. Narrowed permissions
 * stay `approved`. A project widget (W4) is `changed` when its folder no
 * longer hashes to what the user trusted; its diff is against the trusted grants.
 */
export type WidgetApprovalStatus =
  { state: 'approved' } | { state: 'new' | 'expanded' | 'changed'; diff: WidgetPermissionDiff }

export interface WidgetManifest {
  // Required on external widgets (one of WIDGET_API_VERSIONS). Builtins omit it.
  apiVersion?: WidgetApiVersion
  id: string
  name: string
  author: string
  url?: string
  type: WidgetType
  icon: string
  entry?: string
  // Surfaces this widget offers. Default (see widgetSurfaces): `['gadget']`, or
  // `['gadget','panel']` when a `panel` block is present but `surfaces` is omitted.
  surfaces?: WidgetSurface[]
  // Panel-registration block (WS3-4). Its presence opts the widget into a panel
  // surface. No Dockview wiring until WS3-5.
  panel?: WidgetPanelConfig
  // apiVersion 3 (WS55): palette entries dispatching `host:command`.
  commands?: WidgetCommandConfig[]
  // apiVersion 3 (WS55): optional local companion process (requires backend.process).
  backend?: WidgetBackendConfig
  trigger: WidgetTriggerConfig
  action?: {
    type: 'bridge-command' | 'shell-open'
    command?: string
    url?: string
  }
  menu?: WidgetMenuItem[]
  permissions?: WidgetPermissions
  refresh?: {
    interval?: number
    onFocus?: boolean
  }
  flyout?: {
    width?: number
    height?: number
  }
}

/**
 * The surfaces a widget offers, applying the defaulting rule: an explicit
 * `surfaces` wins; otherwise a `panel` block implies `['gadget','panel']` and a
 * bare manifest is `['gadget']`.
 */
export function widgetSurfaces(manifest: WidgetManifest): WidgetSurface[] {
  if (manifest.surfaces && manifest.surfaces.length > 0) return manifest.surfaces
  return manifest.panel ? ['gadget', 'panel'] : ['gadget']
}

/** True when the widget should appear as a Dockview panel. */
export function widgetHasPanelSurface(manifest: WidgetManifest): boolean {
  return widgetSurfaces(manifest).includes('panel')
}

/** True when the user may open more than one panel of the widget (`singleton: false`, v2+). */
export function widgetIsMultiInstance(manifest: WidgetManifest): boolean {
  return (manifest.apiVersion ?? 0) >= 2 && manifest.panel?.singleton === false
}

/** True when the widget should appear as a bottom-bar gadget. */
export function widgetHasGadgetSurface(manifest: WidgetManifest): boolean {
  return widgetSurfaces(manifest).includes('gadget')
}

// Payload for widget:createContextCard messages
export interface WidgetContextCardPayload {
  title: string
  summary: string
  content: string
  metadata?: Record<string, unknown>
}

// Bridge protocol: messages from plugin iframe → host. Every message is
// origin-checked in the renderer (event.origin === widgetOrigin(id)); privileged
// `widget:call` requests are forwarded to the main dispatcher, never executed
// in the renderer.
export type WidgetBridgeMessage =
  | { type: 'widget:setData'; widgetId: string; data: Record<string, unknown> }
  | { type: 'widget:ready'; widgetId: string }
  | { type: 'widget:createContextCard'; widgetId: string; payload: WidgetContextCardPayload }
  | {
      type: 'widget:call'
      widgetId: string
      requestId: string
      name: string
      args?: Record<string, unknown>
    }

/**
 * A panel instance's params (W7): `{}` for the gadget and a singleton panel,
 * persisted in the Dockview snapshot for `widget:<id>:<n>` instances.
 */
export type WidgetPanelParams = Record<string, unknown>

/**
 * The host's painted theme, pushed to a widget as `host:theme` when it loads and
 * on every theme change. The SDK writes `vars` onto the widget's `<html>`, so a
 * widget styles with the app's own vocabulary (`var(--ui-bg)`) without ever
 * reading parent CSS, which is cross-origin and off limits.
 */
export interface WidgetTheme {
  colorMode: 'light' | 'dark'
  /**
   * Concrete values for every `--kleron-*` token and every alias `bridge.css`
   * declares (`--ui-bg`, `--ui-primary`, `--ui-color-primary-500`,
   * `--radius-md`, `--text-sm`, `--font-sans`, ...).
   */
  vars: Record<string, string>
}

// Bridge protocol: messages from host → plugin iframe. Posted with targetOrigin
// === widgetOrigin(id), never '*'.
export type WidgetHostMessage =
  | { type: 'host:refresh'; widgetId: string }
  | { type: 'host:command'; widgetId: string; command: string; id?: string }
  | { type: 'host:theme'; widgetId: string; theme: WidgetTheme }
  // apiVersion 2 only.
  | { type: 'host:space'; widgetId: string; space: WidgetSpaceInfo | null }
  | {
      type: 'host:params'
      widgetId: string
      panel: { id: string | null; params: WidgetPanelParams }
    }
  | { type: 'host:model-change'; widgetId: string; changes: ModelChange[] }
  // apiVersion 3 (WS55-6): companion backend notifications and lifecycle pushes.
  | { type: 'host:backend-event'; widgetId: string; event: string; payload: unknown }
  | { type: 'host:backend-status'; widgetId: string; status: WidgetBackendStatus }
  | ({ type: 'widget:response'; requestId: string } & WidgetCallResult)

// Expression evaluator for manifest rules (no eval). Two-character operators
// come first in the alternation: with `>` first, `n >= 5` matched `>` against
// "= 5" and the rule silently never fired.
export function evaluateRule(data: Record<string, unknown>, when: string): boolean {
  const match = when.match(/^(\w+)\s*(>=|<=|==|!=|>|<)\s*(.+)$/)
  if (!match) return false
  const [, key, op, rawValue] = match
  const left = Number(data[key])
  const right = Number(rawValue.trim())
  if (isNaN(left) || isNaN(right)) return false
  switch (op) {
    case '>':
      return left > right
    case '<':
      return left < right
    case '>=':
      return left >= right
    case '<=':
      return left <= right
    case '==':
      return left === right
    case '!=':
      return left !== right
    default:
      return false
  }
}
