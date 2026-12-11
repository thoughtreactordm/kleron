// =============================================================================
// widgetPolicy — pure, electron-free widget security decisions.
// =============================================================================
// The security-critical logic that the main-process modules enforce lives here
// so it can be unit-tested without an Electron runtime (the main modules import
// `electron` and cannot be loaded in vitest — see WS3-7). This module imports NO
// node builtins either, so it is safe for the renderer bundle too.
//
//   - validateWidgetManifest — fail-closed manifest shape validation (Q7)
//   - deriveWidgetGrants      — permissions → dispatcher capabilities (Q5)
//   - buildWidgetCsp          — manifest network allowlist → CSP (Q5)
//   - isSafeWidgetSetting / isAllowedExternalUrl — dispatcher allowlists
//   - widgetPermissionList / describeWidgetPermission / checkWidgetApproval —
//     the consent screen and re-approval when permissions grow (W5)
//
// File existence, path confinement, and the actual privileged execution stay in
// the electron modules (they need `fs`/`app`/`shell`).
// =============================================================================

import {
  WIDGET_API_VERSIONS,
  WIDGET_BACKEND_RESTART_POLICIES,
  WIDGET_BACKEND_RUNTIMES,
  WIDGET_DELEGATE_TIERS,
  WIDGET_ID_PATTERN,
  WIDGET_PERMISSION_KEYS,
  WIDGET_V2_PERMISSION_KEYS,
  WIDGET_V3_PERMISSION_KEYS,
  BUILTIN_WIDGET_IDS,
  type WidgetApprovalStatus,
  type WidgetBackendConfig,
  type WidgetCapability,
  type WidgetContextCardPayload,
  type WidgetDelegateMaxTier,
  type WidgetManifest,
  type WidgetPermissionDiff,
  type WidgetPermissionGrant,
  type WidgetPermissions
} from './widgets'
import { normalizeAllowlist } from './hostAllowlist'
import { BUILTIN_MODEL_TYPE, BUILTIN_MODEL_TYPE_IDS, isBuiltinModelType } from './projectModel'

const PERMISSION_KEYS = new Set<string>(WIDGET_PERMISSION_KEYS)
const V2_PERMISSION_KEYS = new Set<string>(WIDGET_V2_PERMISSION_KEYS)
const V3_PERMISSION_KEYS = new Set<string>(WIDGET_V3_PERMISSION_KEYS)
const DELEGATE_TIERS = new Set<string>(WIDGET_DELEGATE_TIERS)
const BACKEND_RUNTIMES = new Set<string>(WIDGET_BACKEND_RUNTIMES)
const BACKEND_RESTART_POLICIES = new Set<string>(WIDGET_BACKEND_RESTART_POLICIES)
const ENV_VAR_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const API_VERSIONS = new Set<unknown>(WIDGET_API_VERSIONS)
const BUILTIN_IDS = new Set<string>(BUILTIN_WIDGET_IDS)
const SURFACES = new Set(['gadget', 'panel'])
const SLOTS = new Set(['left', 'right', 'bottom'])

export type ManifestValidation =
  | { ok: true; manifest: WidgetManifest; entry?: string }
  | { ok: false; error: string; name?: string }

/**
 * Fail-closed validation of a parsed manifest object against its folder name.
 * Everything except file existence (which needs `fs`): callers resolve/verify
 * the entry document separately. `entry` in the success result is the explicit
 * manifest entry when present (already checked to be a safe relative path).
 */
export function validateWidgetManifest(raw: unknown, folder?: string): ManifestValidation {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'manifest.json is not an object' }
  const m = raw as Record<string, unknown>
  const name = typeof m.name === 'string' ? (m.name as string) : undefined
  const fail = (error: string): ManifestValidation => ({ ok: false, error, name })

  if (!API_VERSIONS.has(m.apiVersion)) {
    return fail(`Missing or unsupported apiVersion (requires ${WIDGET_API_VERSIONS.join(' or ')})`)
  }
  const apiVersion = m.apiVersion as number
  const v2 = apiVersion >= 2
  const v3 = apiVersion >= 3
  if (typeof m.id !== 'string' || !WIDGET_ID_PATTERN.test(m.id)) {
    return fail('id must be lowercase, start with a letter, and contain only a-z 0-9 -')
  }
  if (folder !== undefined && m.id !== folder) {
    return fail(`id "${String(m.id)}" must equal the folder name "${folder}"`)
  }
  if (BUILTIN_IDS.has(m.id)) {
    return fail(
      `id "${m.id}" is reserved by a built-in widget. Rename the folder and its manifest id`
    )
  }
  if (typeof m.name !== 'string' || m.name.length === 0) return fail('name is required')
  if (typeof m.author !== 'string' || m.author.length === 0) return fail('author is required')
  if (m.type !== 'thin' && m.type !== 'rich') return fail('type must be "thin" or "rich"')
  if (typeof m.icon !== 'string' || m.icon.length === 0) return fail('icon is required')

  let entry: string | undefined
  if (m.entry !== undefined) {
    if (typeof m.entry !== 'string' || !isSafeRelativePath(m.entry)) {
      return fail(`entry "${String(m.entry)}" escapes the widget folder`)
    }
    entry = m.entry
  }

  if (m.permissions !== undefined) {
    if (!isObject(m.permissions)) return fail('permissions must be an object')
    const perms = m.permissions
    const v2Only = Object.keys(perms).filter((k) => V2_PERMISSION_KEYS.has(k))
    if (v2Only.length > 0 && !v2) {
      return fail(`permission key(s) ${v2Only.join(', ')} need "apiVersion": 2`)
    }
    const v3Only = Object.keys(perms).filter((k) => V3_PERMISSION_KEYS.has(k))
    if (v3Only.length > 0 && !v3) {
      return fail(`permission key(s) ${v3Only.join(', ')} need "apiVersion": 3`)
    }
    const unknown = Object.keys(perms).filter(
      (k) => !PERMISSION_KEYS.has(k) && !V2_PERMISSION_KEYS.has(k) && !V3_PERMISSION_KEYS.has(k)
    )
    if (unknown.length > 0) return fail(`unknown permission key(s): ${unknown.join(', ')}`)
    for (const key of v2Only) {
      const ids = perms[key]
      if (!Array.isArray(ids) || !ids.every(isBuiltinModelType)) {
        return fail(`permissions["${key}"] must list ${BUILTIN_MODEL_TYPE_IDS.join(' and/or ')}`)
      }
    }
    if (perms['delegate.run'] !== undefined) {
      const delegateError = validateDelegatePermission(perms['delegate.run'])
      if (delegateError) return fail(delegateError)
    }
    if (
      perms.network !== undefined &&
      (!Array.isArray(perms.network) || perms.network.some((h) => typeof h !== 'string'))
    ) {
      return fail('permissions.network must be an array of host names')
    }
    const flag = Object.keys(perms).find(
      (k) =>
        k !== 'network' &&
        k !== 'delegate.run' &&
        !V2_PERMISSION_KEYS.has(k) &&
        typeof perms[k] !== 'boolean'
    )
    if (flag) return fail(`permissions["${flag}"] must be true or false`)
  }

  if (m.surfaces !== undefined) {
    if (!Array.isArray(m.surfaces) || m.surfaces.some((s) => !SURFACES.has(s as string))) {
      return fail('surfaces must be an array of "gadget" | "panel"')
    }
  }
  if (m.panel !== undefined) {
    if (!isObject(m.panel)) return fail('panel must be an object')
    const slot = m.panel.defaultSlot
    if (slot !== undefined && !SLOTS.has(slot as string)) {
      return fail('panel.defaultSlot must be "left" | "right" | "bottom"')
    }
    const singleton = m.panel.singleton
    if (singleton !== undefined && typeof singleton !== 'boolean') {
      return fail('panel.singleton must be true or false')
    }
    if (singleton === false && !v2) return fail('panel.singleton: false needs "apiVersion": 2')
  }

  // The bottom-bar slot renders straight from `trigger`, so a gadget must have
  // a well-formed one. A panel-only widget may omit it.
  const gadget = m.surfaces === undefined || (m.surfaces as unknown[]).includes('gadget')
  if (m.trigger === undefined && !gadget) m.trigger = {}
  const triggerError = validateTrigger(m.trigger)
  if (triggerError) return fail(triggerError)

  if (m.refresh !== undefined) {
    if (!isObject(m.refresh)) return fail('refresh must be an object')
    const { interval, onFocus } = m.refresh
    if (
      interval !== undefined &&
      (typeof interval !== 'number' || !Number.isFinite(interval) || interval < MIN_REFRESH_MS)
    ) {
      return fail(`refresh.interval must be a number of milliseconds, at least ${MIN_REFRESH_MS}`)
    }
    if (onFocus !== undefined && typeof onFocus !== 'boolean') {
      return fail('refresh.onFocus must be true or false')
    }
  }

  if (m.flyout !== undefined) {
    if (!isObject(m.flyout)) return fail('flyout must be an object')
    for (const key of ['width', 'height'] as const) {
      const value = m.flyout[key]
      if (value !== undefined && (typeof value !== 'number' || !(value > 0))) {
        return fail(`flyout.${key} must be a positive number of pixels`)
      }
    }
  }

  const actionError = validateAction(m.action, m.type, m.permissions)
  if (actionError) return fail(actionError)
  const menuError = validateMenu(m.menu)
  if (menuError) return fail(menuError)
  const commandsError = validateCommands(m.commands, v3)
  if (commandsError) return fail(commandsError)
  const backendError = validateBackend(m.backend, m.permissions, v3)
  if (backendError) return fail(backendError)

  return { ok: true, manifest: raw as WidgetManifest, entry }
}

/** Validate `permissions["delegate.run"]` (apiVersion 3, WS55). Null when valid. */
function validateDelegatePermission(raw: unknown): string | null {
  if (!isObject(raw)) return 'permissions["delegate.run"] must be an object'
  const unknown = Object.keys(raw).filter((k) => k !== 'maxTier' && k !== 'readOnly')
  if (unknown.length > 0) {
    return `permissions["delegate.run"] has unknown key(s): ${unknown.join(', ')}`
  }
  if (raw.maxTier !== undefined) {
    if (typeof raw.maxTier !== 'string' || !DELEGATE_TIERS.has(raw.maxTier)) {
      return `permissions["delegate.run"].maxTier must be ${WIDGET_DELEGATE_TIERS.map((t) => `"${t}"`).join(' | ')}`
    }
  }
  if (raw.readOnly !== undefined && raw.readOnly !== true) {
    return 'permissions["delegate.run"].readOnly must be true (write-capable delegates are not supported)'
  }
  return null
}

function tierRank(tier: unknown, fallback: WidgetDelegateMaxTier = 'cheap'): number {
  const idx =
    typeof tier === 'string' ? WIDGET_DELEGATE_TIERS.indexOf(tier as WidgetDelegateMaxTier) : -1
  return idx >= 0 ? idx : WIDGET_DELEGATE_TIERS.indexOf(fallback)
}

/**
 * Clamp a widget delegate call's effective `maxTier` to
 * `min(requested, manifestMaxTier ?? 'cheap', globalMaxTier ?? 'cheap')`
 * ordered `local < cheap < standard`. `'strong'` is never reachable in v3.0
 * (clamped down to the manifest/global ceiling). Returns null when `requested`
 * is present but not a recognized tier string.
 */
export function clampWidgetDelegateTier(
  requested: unknown,
  manifestMaxTier: WidgetDelegateMaxTier | undefined,
  globalMaxTier: unknown
): WidgetDelegateMaxTier | null {
  const ceilingRank = Math.min(tierRank(manifestMaxTier, 'cheap'), tierRank(globalMaxTier, 'cheap'))
  if (requested === undefined) return WIDGET_DELEGATE_TIERS[ceilingRank]
  if (typeof requested !== 'string') return null
  if (requested === 'strong') return WIDGET_DELEGATE_TIERS[ceilingRank]
  const reqIdx = WIDGET_DELEGATE_TIERS.indexOf(requested as WidgetDelegateMaxTier)
  if (reqIdx < 0) return null
  return WIDGET_DELEGATE_TIERS[Math.min(reqIdx, ceilingRank)]
}

/** Validate manifest-declared palette commands (apiVersion 3, WS55). Null when valid. */
function validateCommands(commands: unknown, v3: boolean): string | null {
  if (commands === undefined) return null
  if (!v3) return 'commands needs "apiVersion": 3'
  if (!Array.isArray(commands)) return 'commands must be an array'
  const seen = new Set<string>()
  for (const item of commands) {
    if (!isObject(item)) return 'commands items must be objects'
    if (typeof item.id !== 'string' || !WIDGET_ID_PATTERN.test(item.id)) {
      return `command id "${String(item.id)}" must be lowercase, start with a letter, and contain only a-z 0-9 -`
    }
    if (seen.has(item.id)) return `duplicate command id "${item.id}"`
    seen.add(item.id)
    if (typeof item.title !== 'string' || item.title.trim().length === 0) {
      return `command "${item.id}" needs a non-empty "title"`
    }
    if (item.icon !== undefined && (typeof item.icon !== 'string' || item.icon.length === 0)) {
      return `command "${item.id}": icon must be a non-empty string`
    }
  }
  return null
}

/** Validate optional companion backend block (apiVersion 3, WS55). Null when valid. */
function validateBackend(backend: unknown, permissions: unknown, v3: boolean): string | null {
  const hasPermission = isObject(permissions) && permissions['backend.process'] === true
  if (backend === undefined) {
    return hasPermission ? 'permissions["backend.process"] requires a "backend" block' : null
  }
  if (!v3) return 'backend needs "apiVersion": 3'
  if (!isObject(backend)) return 'backend must be an object'
  if (!hasPermission) return 'backend requires permissions["backend.process"]: true'
  if (typeof backend.entry !== 'string' || !isSafeRelativePath(backend.entry)) {
    return `backend.entry "${String(backend.entry)}" escapes the widget folder`
  }
  if (
    backend.runtime !== undefined &&
    (typeof backend.runtime !== 'string' || !BACKEND_RUNTIMES.has(backend.runtime))
  ) {
    return 'backend.runtime must be "node" or "system-node"'
  }
  if (backend.mcp !== undefined) {
    if (typeof backend.mcp !== 'boolean') {
      if (!isObject(backend.mcp)) {
        return 'backend.mcp must be true, false, or { "entry": "<path>" }'
      }
      if (
        backend.mcp.entry !== undefined &&
        (typeof backend.mcp.entry !== 'string' || !isSafeRelativePath(backend.mcp.entry))
      ) {
        return `backend.mcp.entry "${String(backend.mcp.entry)}" escapes the widget folder`
      }
    }
  }
  if (backend.env !== undefined) {
    if (
      !Array.isArray(backend.env) ||
      backend.env.some((v) => typeof v !== 'string' || !ENV_VAR_PATTERN.test(v))
    ) {
      return 'backend.env must be an array of valid environment variable names'
    }
  }
  if (
    backend.restartPolicy !== undefined &&
    (typeof backend.restartPolicy !== 'string' ||
      !BACKEND_RESTART_POLICIES.has(backend.restartPolicy))
  ) {
    return 'backend.restartPolicy must be "never" or "on-failure"'
  }
  return null
}

/**
 * `action` runs when a thin widget's trigger is clicked (a rich trigger opens
 * its flyout instead). `shell-open` goes through the same http(s)-only gate
 * and permission as `kleron.openExternal`. Null when valid.
 */
function validateAction(action: unknown, type: unknown, permissions: unknown): string | null {
  if (action === undefined) return null
  if (type !== 'thin') return 'action is only for thin widgets; a rich trigger opens its flyout'
  if (!isObject(action)) return 'action must be an object'
  if (action.type === 'bridge-command') {
    return typeof action.command === 'string' && action.command.length > 0
      ? null
      : 'action.command is required for "bridge-command"'
  }
  if (action.type === 'shell-open') {
    if (!isAllowedExternalUrl(action.url)) return 'action.url must be an http(s) URL'
    const granted = isObject(permissions) && permissions['shell.openExternal'] === true
    return granted ? null : '"shell-open" needs permissions["shell.openExternal"]: true'
  }
  return 'action.type must be "bridge-command" or "shell-open"'
}

/** The right-click menu on a widget's trigger. Null when valid. */
function validateMenu(menu: unknown): string | null {
  if (menu === undefined) return null
  if (!Array.isArray(menu)) return 'menu must be an array'
  for (const item of menu) {
    if (!isObject(item)) return 'menu items must be objects'
    if (item.separator === true) continue
    if (typeof item.label !== 'string' || item.label.length === 0) {
      return 'each menu item needs a "label" (or "separator": true)'
    }
    if (typeof item.command !== 'string' || item.command.length === 0) {
      return `menu item "${item.label}" needs a "command"`
    }
    if (item.confirm !== undefined && typeof item.confirm !== 'boolean') {
      return `menu item "${item.label}": confirm must be true or false`
    }
  }
  return null
}

/** Shortest `refresh.interval` a widget may ask for, so it can't flood the host. */
export const MIN_REFRESH_MS = 1000

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `{ bind: string }` — the form every data-bound trigger field takes. */
function isBinding(value: unknown): boolean {
  return isObject(value) && typeof value.bind === 'string'
}

/** Shape of `trigger`, matching what WidgetSlot reads. Null when valid. */
function validateTrigger(trigger: unknown): string | null {
  if (!isObject(trigger)) return 'trigger is required and must be an object'
  const { label, badge, tooltip, pulse } = trigger
  if (label !== undefined && typeof label !== 'string' && !isBinding(label)) {
    return 'trigger.label must be a string or { "bind": "<key>" }'
  }
  if (badge !== undefined) {
    if (!isBinding(badge)) return 'trigger.badge must have a "bind" key'
    const color = (badge as Record<string, unknown>).color
    if (color !== undefined) {
      if (!isObject(color) || typeof color.default !== 'string') {
        return 'trigger.badge.color must have a "default" color name'
      }
      const rules = color.rules
      if (
        rules !== undefined &&
        (!Array.isArray(rules) ||
          rules.some(
            (r) => !isObject(r) || typeof r.when !== 'string' || typeof r.color !== 'string'
          ))
      ) {
        return 'trigger.badge.color.rules must be [{ "when": "...", "color": "..." }]'
      }
    }
  }
  if (
    tooltip !== undefined &&
    !isBinding(tooltip) &&
    !(isObject(tooltip) && typeof tooltip.static === 'string')
  ) {
    return 'trigger.tooltip must be { "bind": "<key>" } or { "static": "<text>" }'
  }
  if (pulse !== undefined && !isBinding(pulse)) return 'trigger.pulse must be { "bind": "<key>" }'
  return null
}

/** True when `rel` is a relative path with no traversal (`..`) and no drive. */
export function isSafeRelativePath(rel: string): boolean {
  if (rel.length === 0) return false
  if (rel.startsWith('/') || rel.startsWith('\\')) return false
  if (/^[a-zA-Z]:/.test(rel)) return false
  return !rel.split(/[\\/]/).includes('..')
}

/**
 * The capabilities a manifest's permissions grant to the dispatcher. Deny by
 * default — an absent permission grants nothing. The v2 members need
 * `apiVersion: 2`; the model calls are checked again per type id
 * ({@link deriveModelGrants}).
 */
export function deriveWidgetGrants(
  perms: WidgetPermissions | undefined,
  apiVersion: number = 1
): Set<WidgetCapability> {
  const granted = new Set<WidgetCapability>()
  const v2 = apiVersion >= 2
  const v3 = apiVersion >= 3
  if (v2) granted.add('space')
  if (!perms) return granted
  if (perms['fs.widget']) {
    granted.add('fs.read')
    granted.add('fs.write')
    granted.add('fs.list')
  }
  if (perms['settings.read']) granted.add('settings.get')
  if (perms['shell.openExternal']) granted.add('shell.openExternal')
  if (!v2) return granted
  if (deriveModelGrants(perms, apiVersion).size > 0) {
    for (const c of [
      'model.types',
      'model.query',
      'model.get',
      'model.subscribe',
      'model.unsubscribe'
    ] as const) {
      granted.add(c)
    }
    if (perms.contextCards !== false) granted.add('select')
  }
  if (!v3) return granted
  if (perms['usage.read']) {
    granted.add('usage.get')
    granted.add('usage.getAll')
  }
  if (perms['chat.draft']) granted.add('chat.draft')
  if (perms['delegate.run']) {
    granted.add('delegate.run')
    granted.add('delegate.await')
    granted.add('delegate.status')
    granted.add('delegate.cancel')
  }
  if (perms['backend.process']) {
    granted.add('backend.call')
    granted.add('backend.status')
  }
  return granted
}

/** The built-in model types a manifest may read (W2). Empty below apiVersion 2. */
export function deriveModelGrants(
  perms: WidgetPermissions | undefined,
  apiVersion: number = 1
): Set<string> {
  const list = perms?.['model.read']
  return new Set(apiVersion >= 2 && Array.isArray(list) ? list.filter(isBuiltinModelType) : [])
}

// =============================================================================
// Consent (W5, WS55)
// =============================================================================
// A manifest's permissions flatten to atomic grants so an approval can be
// stored as a list and diffed against the next discovery. Settings → Widgets,
// the consent modal and the project-widget trust prompt (P3) all describe the
// grants through `describeWidgetPermission` and group them by risk tier.

const FLAG_GRANTS = [
  'fs.widget',
  'settings.read',
  'shell.openExternal',
  'contextCards',
  'usage.read',
  'chat.draft'
] as const
const NETWORK_PREFIX = 'network:'
const MODEL_READ_PREFIX = 'model.read:'
const DELEGATE_RUN_PREFIX = 'delegate.run:'
const BACKEND_PROCESS_PREFIX = 'backend.process:'

export const WIDGET_RISK_TIERS = [
  'read-ui',
  'network-storage',
  'ai-spend',
  'local-process'
] as const
export type WidgetRiskTier = (typeof WIDGET_RISK_TIERS)[number]

/** Risk tier for grouping permission grants in consent and Settings UI (WS55). */
export function widgetPermissionRiskTier(grant: WidgetPermissionGrant): WidgetRiskTier {
  if (grant === 'backend.process' || grant.startsWith(BACKEND_PROCESS_PREFIX)) {
    return 'local-process'
  }
  if (grant === 'delegate.run' || grant.startsWith(DELEGATE_RUN_PREFIX)) {
    return 'ai-spend'
  }
  if (grant.startsWith(NETWORK_PREFIX) || grant === 'fs.widget' || grant === 'shell.openExternal') {
    return 'network-storage'
  }
  return 'read-ui'
}

/** Encode a companion backend's grant string so entry/runtime/mcp changes trigger re-approval. */
export function formatBackendGrant(
  backend: WidgetBackendConfig | undefined
): WidgetPermissionGrant {
  if (!backend) return 'backend.process'
  const runtime = backend.runtime ?? 'node'
  let mcpSuffix = ''
  if (backend.mcp) {
    mcpSuffix =
      typeof backend.mcp === 'object' && backend.mcp.entry ? `:mcp:${backend.mcp.entry}` : ':mcp'
  }
  return `${BACKEND_PROCESS_PREFIX}${backend.entry}:${runtime}${mcpSuffix}`
}

/** Parse a `backend.process:<entry>:<runtime>[:mcp[:<mcpEntry>]]` grant. */
export function parseBackendGrant(grant: WidgetPermissionGrant): {
  entry: string
  runtime: string
  mcp: boolean
  mcpEntry?: string
} | null {
  if (!grant.startsWith(BACKEND_PROCESS_PREFIX)) return null
  const rest = grant.slice(BACKEND_PROCESS_PREFIX.length)
  const parts = rest.split(':')
  if (parts.length < 2) return null
  const [entry, runtime, mcpFlag, ...mcpEntryParts] = parts
  const mcp = mcpFlag === 'mcp'
  const mcpEntry = mcp && mcpEntryParts.length > 0 ? mcpEntryParts.join(':') : undefined
  return { entry, runtime, mcp, mcpEntry }
}

/**
 * The atomic grants a manifest asks for, in display order: hosts first, then
 * model types read (`model.read:<typeId>`), then flags, then v3 scoped grants
 * (`delegate.run:<maxTier>`, `backend.process:<entry>:<runtime>[:mcp]`).
 * `contextCards` is granted unless the manifest sets it to false. A widget
 * that adds a type, escalates `maxTier`, switches `runtime`, enables `mcp`,
 * or changes `backend.entry` asks again.
 */
export function widgetPermissionList(
  perms: WidgetPermissions | undefined,
  backend?: WidgetBackendConfig
): WidgetPermissionGrant[] {
  const hosts = normalizeAllowlist(perms?.network ?? []).sort()
  const types = (list: unknown): string[] =>
    Array.isArray(list)
      ? [...new Set(list.filter((t): t is string => typeof t === 'string'))].sort()
      : []
  const flags = FLAG_GRANTS.filter((key) =>
    key === 'contextCards' ? perms?.contextCards !== false : perms?.[key] === true
  )
  const scoped: WidgetPermissionGrant[] = []
  if (perms?.['delegate.run']) {
    const tier: WidgetDelegateMaxTier = perms['delegate.run'].maxTier ?? 'cheap'
    scoped.push(`${DELEGATE_RUN_PREFIX}${tier}`)
  }
  if (perms?.['backend.process'] === true) {
    scoped.push(formatBackendGrant(backend))
  }
  return [
    ...hosts.map((h) => `${NETWORK_PREFIX}${h}`),
    ...types(perms?.['model.read']).map((t) => `${MODEL_READ_PREFIX}${t}`),
    ...flags,
    ...scoped
  ]
}

/** One grant in plain language, with an icon for lists. */
export function describeWidgetPermission(grant: WidgetPermissionGrant): {
  label: string
  icon: string
} {
  if (grant.startsWith(NETWORK_PREFIX)) {
    return { label: `Can reach ${grant.slice(NETWORK_PREFIX.length)}`, icon: 'i-lucide-globe' }
  }
  if (grant.startsWith(MODEL_READ_PREFIX)) {
    const typeId = grant.slice(MODEL_READ_PREFIX.length)
    return typeId === BUILTIN_MODEL_TYPE.doc
      ? { label: 'Can read your wiki docs', icon: 'i-lucide-book-open' }
      : { label: 'Can read your kanban cards', icon: 'i-lucide-square-kanban' }
  }
  if (grant.startsWith(DELEGATE_RUN_PREFIX)) {
    const tier = grant.slice(DELEGATE_RUN_PREFIX.length)
    return {
      label: `Can run read-only AI delegate tasks (up to ${tier} tier)`,
      icon: 'i-lucide-sparkles'
    }
  }
  if (grant.startsWith(BACKEND_PROCESS_PREFIX)) {
    const parsed = parseBackendGrant(grant)
    if (parsed) {
      const runtimeLabel = parsed.runtime === 'system-node' ? 'system Node' : 'built-in Node'
      const mcpText = parsed.mcp ? ', with MCP tools' : ''
      return {
        label: `Runs local process ${parsed.entry} (${runtimeLabel}${mcpText})`,
        icon: 'i-lucide-terminal'
      }
    }
  }
  switch (grant) {
    case 'fs.widget':
      return { label: 'Can save files in its own folder', icon: 'i-lucide-folder' }
    case 'settings.read':
      return { label: 'Can read your theme and editor settings', icon: 'i-lucide-palette' }
    case 'shell.openExternal':
      return { label: 'Can open links in your browser', icon: 'i-lucide-external-link' }
    case 'contextCards':
      return { label: 'Can add context cards to chat', icon: 'i-lucide-message-square-plus' }
    case 'usage.read':
      return {
        label: 'Can read your AI provider usage windows and credits',
        icon: 'i-lucide-gauge'
      }
    case 'chat.draft':
      return {
        label: 'Can prefill a chat draft for you to review and send',
        icon: 'i-lucide-message-square-text'
      }
    case 'backend.process':
      return { label: 'Runs a local process on your machine', icon: 'i-lucide-terminal' }
    default:
      return { label: grant, icon: 'i-lucide-key-round' }
  }
}

/** Compare an approved grant list with the manifest's current one. */
export function diffWidgetPermissions(
  approved: readonly WidgetPermissionGrant[],
  current: readonly WidgetPermissionGrant[]
): WidgetPermissionDiff {
  const before = new Set(approved)
  const after = new Set(current)
  return {
    added: current.filter((g) => !before.has(g)),
    removed: approved.filter((g) => !after.has(g)),
    unchanged: current.filter((g) => before.has(g))
  }
}

/**
 * Whether a widget may load. `approved` is the recorded grant list, undefined
 * when the user never approved this widget. Fewer permissions than approved
 * load silently; any added one disables the widget until re-approved.
 */
export function checkWidgetApproval(
  perms: WidgetPermissions | undefined,
  approved: readonly WidgetPermissionGrant[] | undefined,
  backend?: WidgetBackendConfig
): WidgetApprovalStatus {
  const current = widgetPermissionList(perms, backend)
  if (approved === undefined) return { state: 'new', diff: diffWidgetPermissions([], current) }
  const diff = diffWidgetPermissions(approved, current)
  return diff.added.length > 0 ? { state: 'expanded', diff } : { state: 'approved' }
}

/** What the user trusted a project-local widget with (W4): its folder hash and grants. */
export interface WidgetTrustRecord {
  hash: string
  grants: WidgetPermissionGrant[]
}

/**
 * A project-local widget against its trust record (W4). Trust pins the whole
 * folder, not just the permissions: any change to its content asks again,
 * showing the permission diff against what was trusted.
 */
export function checkWidgetTrust(
  perms: WidgetPermissions | undefined,
  hash: string,
  trusted: WidgetTrustRecord | undefined,
  backend?: WidgetBackendConfig
): WidgetApprovalStatus {
  const current = widgetPermissionList(perms, backend)
  if (!trusted) return { state: 'new', diff: diffWidgetPermissions([], current) }
  if (trusted.hash === hash) return { state: 'approved' }
  return { state: 'changed', diff: diffWidgetPermissions(trusted.grants, current) }
}

/**
 * Content-Security-Policy for a widget's served responses. `hosts` are already
 * normalized bare hosts (e.g. `unpkg.com`). Deny-by-default: own origin only,
 * plus the declared remote hosts for img/connect.
 */
export function buildWidgetCsp(hosts: readonly string[]): string {
  const https = hosts.map((h) => `https://${h}`)
  const connect = ["'self'", ...https, ...hosts.map((h) => `wss://${h}`)]
  const img = ["'self'", 'data:', ...https]
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${img.join(' ')}`,
    `connect-src ${connect.join(' ')}`,
    "font-src 'self' data:",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'"
  ].join('; ')
}

/**
 * Read-only settings a widget may query with `settings.read`. Matches the safe
 * subset the chat agent's `kleron_change_settings` treats as non-sensitive
 * (panel-widgets-api-design Q5) — no secrets, MCP, or paths.
 */
export const WIDGET_SAFE_SETTINGS_KEYS = [
  'appearance.colorMode',
  'theme.name',
  'theme.darkSurface',
  'editor.fontSize',
  'editor.fontFamily',
  'editor.tabSize',
  'editor.formatOnSave'
] as const

const SAFE_SETTINGS = new Set<string>(WIDGET_SAFE_SETTINGS_KEYS)

export function isSafeWidgetSetting(key: unknown): key is string {
  return typeof key === 'string' && SAFE_SETTINGS.has(key)
}

/**
 * shell.openExternal is http(s) only. Parsed rather than prefix-matched, so the
 * scheme checked is the one the OS will actually see.
 */
export function isAllowedExternalUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Validate and sanitize a widget context-card payload (`createContextCard` and
 * v3 `chat.draft`). Returns a clean plain object or null when invalid.
 */
export function validateWidgetContextCardPayload(raw: unknown): WidgetContextCardPayload | null {
  if (!isObject(raw)) return null
  if (
    typeof raw.title !== 'string' ||
    typeof raw.summary !== 'string' ||
    typeof raw.content !== 'string'
  ) {
    return null
  }
  let metadata: Record<string, unknown> | undefined
  if (raw.metadata !== undefined) {
    if (!isObject(raw.metadata)) return null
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
