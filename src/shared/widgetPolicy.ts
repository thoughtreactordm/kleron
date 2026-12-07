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
  WIDGET_ID_PATTERN,
  WIDGET_MODEL_TYPE_PATTERN,
  WIDGET_PERMISSION_KEYS,
  WIDGET_V2_PERMISSION_KEYS,
  BUILTIN_WIDGET_IDS,
  type WidgetApprovalStatus,
  type WidgetCapability,
  type WidgetManifest,
  type WidgetPermissionDiff,
  type WidgetPermissionGrant,
  type WidgetPermissions
} from './widgets'
import { normalizeAllowlist } from './hostAllowlist'

const PERMISSION_KEYS = new Set<string>(WIDGET_PERMISSION_KEYS)
const V2_PERMISSION_KEYS = new Set<string>(WIDGET_V2_PERMISSION_KEYS)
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
export function validateWidgetManifest(raw: unknown, folder: string): ManifestValidation {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'manifest.json is not an object' }
  const m = raw as Record<string, unknown>
  const name = typeof m.name === 'string' ? (m.name as string) : undefined
  const fail = (error: string): ManifestValidation => ({ ok: false, error, name })

  if (!API_VERSIONS.has(m.apiVersion)) {
    return fail(`Missing or unsupported apiVersion (requires ${WIDGET_API_VERSIONS.join(' or ')})`)
  }
  const v2 = m.apiVersion === 2
  if (typeof m.id !== 'string' || !WIDGET_ID_PATTERN.test(m.id)) {
    return fail('id must be lowercase, start with a letter, and contain only a-z 0-9 -')
  }
  if (m.id !== folder) {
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
    const unknown = Object.keys(perms).filter(
      (k) => !PERMISSION_KEYS.has(k) && !V2_PERMISSION_KEYS.has(k)
    )
    if (unknown.length > 0) return fail(`unknown permission key(s): ${unknown.join(', ')}`)
    for (const key of v2Only) {
      const ids = perms[key]
      if (
        !Array.isArray(ids) ||
        ids.some((t) => typeof t !== 'string' || !WIDGET_MODEL_TYPE_PATTERN.test(t))
      ) {
        return fail(`permissions["${key}"] must be an array of model type ids`)
      }
    }
    if (
      perms.network !== undefined &&
      (!Array.isArray(perms.network) || perms.network.some((h) => typeof h !== 'string'))
    ) {
      return fail('permissions.network must be an array of host names')
    }
    const flag = Object.keys(perms).find(
      (k) => k !== 'network' && !V2_PERMISSION_KEYS.has(k) && typeof perms[k] !== 'boolean'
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

  return { ok: true, manifest: raw as WidgetManifest, entry }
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
  const v2 = apiVersion === 2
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
  const model = deriveModelGrants(perms, apiVersion)
  if (model.read.size > 0 || model.write.size > 0) granted.add('model.types')
  if (model.read.size > 0) {
    for (const c of ['model.query', 'model.get', 'model.subscribe', 'model.unsubscribe'] as const) {
      granted.add(c)
    }
    if (perms.contextCards !== false) granted.add('select')
  }
  if (model.write.size > 0) granted.add('model.write')
  return granted
}

/** The model type ids a manifest may read and write (W2). Empty below apiVersion 2. */
export function deriveModelGrants(
  perms: WidgetPermissions | undefined,
  apiVersion: number = 1
): { read: Set<string>; write: Set<string> } {
  const ids = (list: unknown): Set<string> =>
    new Set(
      apiVersion === 2 && Array.isArray(list)
        ? list.filter((t): t is string => typeof t === 'string')
        : []
    )
  return { read: ids(perms?.['model.read']), write: ids(perms?.['model.write']) }
}

/**
 * The `model.read`/`model.write` type ids a model doesn't declare: a load
 * warning each, not a failure, since the type may be added later.
 */
export function unknownModelTypeWarnings(
  perms: WidgetPermissions | undefined,
  apiVersion: number | undefined,
  declared: readonly string[]
): string[] {
  const { read, write } = deriveModelGrants(perms, apiVersion)
  const known = new Set(declared)
  const missing = [...new Set([...read, ...write])].filter((t) => !known.has(t)).sort()
  return missing.map(
    (t) => `This project's model has no "${t}" type yet, so the widget can't see its records.`
  )
}

// =============================================================================
// Consent (W5)
// =============================================================================
// A manifest's permissions flatten to atomic grants so an approval can be
// stored as a list and diffed against the next discovery. Settings → Widgets,
// the consent modal and the project-widget trust prompt (P3) all describe the
// grants through `describeWidgetPermission`.

const FLAG_GRANTS = ['fs.widget', 'settings.read', 'shell.openExternal', 'contextCards'] as const
const NETWORK_PREFIX = 'network:'
const MODEL_READ_PREFIX = 'model.read:'
const MODEL_WRITE_PREFIX = 'model.write:'

/**
 * The atomic grants a manifest asks for, in display order: hosts first, then
 * model types read and written (`model.read:<typeId>`), then flags.
 * `contextCards` is granted unless the manifest sets it to false. A widget
 * that adds a type asks again, like one that adds a host.
 */
export function widgetPermissionList(
  perms: WidgetPermissions | undefined
): WidgetPermissionGrant[] {
  const hosts = normalizeAllowlist(perms?.network ?? []).sort()
  const types = (list: unknown): string[] =>
    Array.isArray(list)
      ? [...new Set(list.filter((t): t is string => typeof t === 'string'))].sort()
      : []
  const flags = FLAG_GRANTS.filter((key) =>
    key === 'contextCards' ? perms?.contextCards !== false : perms?.[key] === true
  )
  return [
    ...hosts.map((h) => `${NETWORK_PREFIX}${h}`),
    ...types(perms?.['model.read']).map((t) => `${MODEL_READ_PREFIX}${t}`),
    ...types(perms?.['model.write']).map((t) => `${MODEL_WRITE_PREFIX}${t}`),
    ...flags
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
    return {
      label: `Can read "${grant.slice(MODEL_READ_PREFIX.length)}" records in your project`,
      icon: 'i-lucide-database'
    }
  }
  if (grant.startsWith(MODEL_WRITE_PREFIX)) {
    return {
      label: `Can change "${grant.slice(MODEL_WRITE_PREFIX.length)}" records in your project`,
      icon: 'i-lucide-pencil'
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
  approved: readonly WidgetPermissionGrant[] | undefined
): WidgetApprovalStatus {
  const current = widgetPermissionList(perms)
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
  trusted: WidgetTrustRecord | undefined
): WidgetApprovalStatus {
  const current = widgetPermissionList(perms)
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
