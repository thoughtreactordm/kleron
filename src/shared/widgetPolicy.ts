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
//
// File existence, path confinement, and the actual privileged execution stay in
// the electron modules (they need `fs`/`app`/`shell`).
// =============================================================================

import {
  WIDGET_API_VERSION,
  WIDGET_ID_PATTERN,
  WIDGET_PERMISSION_KEYS,
  BUILTIN_WIDGET_IDS,
  type WidgetCapability,
  type WidgetManifest,
  type WidgetPermissions
} from './widgets'

const PERMISSION_KEYS = new Set<string>(WIDGET_PERMISSION_KEYS)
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

  if (m.apiVersion !== WIDGET_API_VERSION) {
    return fail(`Missing or unsupported apiVersion (requires ${WIDGET_API_VERSION})`)
  }
  if (typeof m.id !== 'string' || !WIDGET_ID_PATTERN.test(m.id)) {
    return fail('id must be lowercase, start with a letter, and contain only a-z 0-9 -')
  }
  if (m.id !== folder) {
    return fail(`id "${String(m.id)}" must equal the folder name "${folder}"`)
  }
  if (BUILTIN_IDS.has(m.id)) return fail('id collides with a built-in widget')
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
    if (typeof m.permissions !== 'object' || m.permissions === null) {
      return fail('permissions must be an object')
    }
    const unknown = Object.keys(m.permissions).filter((k) => !PERMISSION_KEYS.has(k))
    if (unknown.length > 0) return fail(`unknown permission key(s): ${unknown.join(', ')}`)
  }

  if (m.surfaces !== undefined) {
    if (!Array.isArray(m.surfaces) || m.surfaces.some((s) => !SURFACES.has(s as string))) {
      return fail('surfaces must be an array of "gadget" | "panel"')
    }
  }
  if (m.panel !== undefined) {
    if (typeof m.panel !== 'object' || m.panel === null) return fail('panel must be an object')
    const slot = (m.panel as Record<string, unknown>).defaultSlot
    if (slot !== undefined && !SLOTS.has(slot as string)) {
      return fail('panel.defaultSlot must be "left" | "right" | "bottom"')
    }
  }

  return { ok: true, manifest: raw as WidgetManifest, entry }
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
 * default — an absent permission grants nothing.
 */
export function deriveWidgetGrants(perms: WidgetPermissions | undefined): Set<WidgetCapability> {
  const granted = new Set<WidgetCapability>()
  if (!perms) return granted
  if (perms['fs.widget']) {
    granted.add('fs.read')
    granted.add('fs.write')
    granted.add('fs.list')
  }
  if (perms['settings.read']) granted.add('settings.get')
  if (perms['shell.openExternal']) granted.add('shell.openExternal')
  return granted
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
  'appearance.primaryColor',
  'appearance.secondaryColor',
  'editor.fontSize',
  'editor.fontFamily',
  'editor.tabSize',
  'editor.formatOnSave'
] as const

const SAFE_SETTINGS = new Set<string>(WIDGET_SAFE_SETTINGS_KEYS)

export function isSafeWidgetSetting(key: unknown): key is string {
  return typeof key === 'string' && SAFE_SETTINGS.has(key)
}

/** shell.openExternal is http(s) only. */
export function isAllowedExternalUrl(url: unknown): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url)
}
