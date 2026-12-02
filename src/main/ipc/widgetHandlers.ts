import { app, shell } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import { type WidgetDiscoveryResult, type WidgetManifest } from '../../shared/widgets'
import { isAllowedExternalUrl, validateWidgetManifest } from '../../shared/widgetPolicy'
import { widgetRegistry } from '../services/widgets/WidgetRegistryService'
import { handleIpc } from './typedIpc'

/**
 * Fail-closed validation of one `~/.kleron/widgets/<folder>/` directory. Returns
 * a discovery result, or null when the folder is not a widget at all (no
 * manifest.json — a stray directory, silently ignored). Manifest *shape* is
 * validated by the pure `validateWidgetManifest`; only the fs-bound checks
 * (JSON read, entry-file existence) live here. Every failure is reported so
 * Settings can explain the skip (Q7).
 */
function validateWidgetFolder(root: string, folder: string): WidgetDiscoveryResult | null {
  const manifestPath = path.join(root, folder, 'manifest.json')
  if (!fs.existsSync(manifestPath)) return null

  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
  } catch {
    // surfaced: reported in the discovery result so Settings can explain the skip
    return { ok: false, id: folder, manifest: null, error: 'manifest.json is not valid JSON' }
  }

  const validation = validateWidgetManifest(raw, folder)
  if (!validation.ok) {
    return { ok: false, id: folder, name: validation.name, manifest: null, error: validation.error }
  }
  const manifest = validation.manifest

  // Entry document must exist on disk (shape/traversal already checked).
  const entryFile =
    validation.entry ?? (fileExists(root, folder, 'index.html') ? 'index.html' : 'index.js')
  if (!fileExists(root, folder, entryFile)) {
    return {
      ok: false,
      id: folder,
      name: manifest.name,
      manifest: null,
      error: `entry file "${entryFile}" not found`
    }
  }

  return { ok: true, id: manifest.id, name: manifest.name, manifest }
}

function fileExists(root: string, folder: string, rel: string): boolean {
  try {
    return fs.statSync(path.join(root, folder, rel)).isFile()
  } catch {
    // the entry file does not exist: the caller reports it as a missing entry
    return false
  }
}

/** `~/.kleron/widgets/`, where custom widgets are discovered. */
function widgetsRoot(): string {
  return path.join(app.getPath('home'), '.kleron', 'widgets')
}

/**
 * Settings → Widgets "Open folder" (no id: opens the root, creating it first so a new
 * user lands somewhere) and a row's "Show in folder" (reveals that widget's folder).
 * `id` is a folder name inside the root, never a path.
 */
async function openWidgetsFolder(id: unknown): Promise<void> {
  const root = widgetsRoot()
  if (id === undefined || id === null) {
    await fs.promises.mkdir(root, { recursive: true })
    const failure = await shell.openPath(root)
    if (failure) throw new Error(failure)
    return
  }
  if (typeof id !== 'string' || !id || id !== path.basename(id) || id === '..') {
    throw new Error('Not a widget folder name')
  }
  const dir = path.join(root, id)
  if (!fs.existsSync(dir)) {
    throw new Error(`~/.kleron/widgets/${id} no longer exists. Reload custom widgets.`)
  }
  shell.showItemInFolder(dir)
}

/** Scan the widgets root, validate each folder, and sync the main registry. */
function scanWidgets(): WidgetDiscoveryResult[] {
  const root = widgetsRoot()
  if (!fs.existsSync(root)) {
    widgetRegistry.setManifests([])
    return []
  }

  const results: WidgetDiscoveryResult[] = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const result = validateWidgetFolder(root, entry.name)
    if (result) results.push(result)
  }

  // Only valid widgets reach the protocol (CSP) and dispatcher (grants).
  widgetRegistry.setManifests(
    results.filter((r) => r.ok && r.manifest).map((r) => r.manifest as WidgetManifest)
  )
  return results
}

export function registerWidgetHandlers(): void {
  handleIpc('widgets:discover', async (): Promise<WidgetDiscoveryResult[]> => scanWidgets())

  // Re-scan without an app restart. Identical to discover (discovery is a fresh
  // filesystem read each call); a distinct channel keeps the renderer's reload
  // action explicit. No chokidar in v1.
  handleIpc('widgets:reload', async (): Promise<WidgetDiscoveryResult[]> => scanWidgets())

  // The Settings "Source" link. `url` comes from a third-party manifest, so it
  // gets the same http(s)-only rule as the widget capability.
  handleIpc('widgets:openExternal', async (_e, url: unknown) => {
    if (!isAllowedExternalUrl(url)) throw new Error('Only http(s) links can be opened')
    await shell.openExternal(url)
  })

  handleIpc('widgets:openFolder', (_e, id: unknown) => openWidgetsFolder(id))
}
