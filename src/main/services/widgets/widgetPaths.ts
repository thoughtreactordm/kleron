// Every path a widget reaches, including its `fs.widget` data jail, resolves here. Ids are
// untrusted: validated against WIDGET_ID_PATTERN, and each path re-checked to sit inside its root.
// Project widgets write data to `<userData>/widget-data/`, never the repo.

import { app } from 'electron'
import * as path from 'path'
import { WIDGET_ID_PATTERN } from '../../../shared/widgets'
import { confineRealPath } from './pathConfine'
import { widgetRegistry } from './WidgetRegistryService'

/** `~/.kleron/widgets` — the single v1 discovery root (user home only). */
export function widgetsRoot(): string {
  return path.join(app.getPath('home'), '.kleron', 'widgets')
}

export function isValidWidgetId(id: unknown): id is string {
  return typeof id === 'string' && WIDGET_ID_PATTERN.test(id)
}

/**
 * Absolute directory for a widget. Throws on a malformed id or one that resolves
 * outside the widgets root (defense-in-depth; the pattern already forbids `.`,
 * `/` and `..`).
 */
export function widgetDir(id: string): string {
  if (!isValidWidgetId(id)) throw new Error(`Invalid widget id: ${JSON.stringify(id)}`)
  const root = widgetsRoot()
  const dir = path.resolve(root, id)
  if (path.dirname(dir) !== path.resolve(root)) {
    throw new Error(`Widget id escapes root: ${JSON.stringify(id)}`)
  }
  return dir
}

/**
 * Resolve a served asset path (nested allowed: `assets/app.js`) inside the
 * widget dir. Returns null on traversal so the handler can 400/404 instead of
 * reading arbitrary files.
 */
export function resolveWidgetAsset(id: string, rel: string): string | null {
  const devLink = widgetRegistry.devLinkOf(id)
  if (devLink) return confineRealPath(devLink.dir, '', rel)
  const project = widgetRegistry.projectOf(id)
  if (project) return confineRealPath(project.dir, '', rel)
  let dir: string
  try {
    dir = widgetDir(id)
  } catch {
    // widgetDir throws on an invalid widget id: no path to serve
    return null
  }
  return confineRealPath(dir, '', rel)
}

/**
 * Resolve a companion backend script (`backend.entry` or `backend.mcp.entry`)
 * inside the widget dir. Returns the symlink-confined real path, or null when
 * it escapes the widget folder.
 */
export function resolveWidgetBackendEntry(id: string, rel: string): string | null {
  return resolveWidgetAsset(id, rel)
}

function dataJail(id: string): { root: string; sub: string } {
  if (widgetRegistry.devLinkOf(id) || widgetRegistry.projectOf(id)) {
    if (!isValidWidgetId(id)) throw new Error(`Invalid widget id: ${JSON.stringify(id)}`)
    return { root: path.join(app.getPath('userData'), 'widget-data', id), sub: '' }
  }
  return { root: widgetDir(id), sub: 'data' }
}

/**
 * Resolve a path inside the widget's own `data/` jail for `fs.widget`. Nested
 * paths allowed; anything escaping `<dir>/data/` returns null, including via a
 * symlink (a `data` link, or a link inside it).
 */
export function resolveWidgetDataPath(id: string, rel: string): string | null {
  let jail: { root: string; sub: string }
  try {
    jail = dataJail(id)
  } catch {
    // dataJail throws on an invalid widget id: no data path to resolve
    return null
  }
  return confineRealPath(jail.root, jail.sub, rel)
}

/** The widget's data jail root (created on demand by writers). */
export function widgetDataDir(id: string): string {
  const jail = dataJail(id)
  return path.join(jail.root, jail.sub)
}
