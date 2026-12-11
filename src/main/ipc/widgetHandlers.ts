import { app, dialog, shell } from 'electron'
import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import {
  isProjectWidgetId,
  MAX_WIDGET_ID_LENGTH,
  parseLoopbackDevServerUrl,
  type WidgetBackendStatus,
  type WidgetDevLink,
  type WidgetDevLinkMode,
  type WidgetDevLinkRequest,
  type WidgetDiscoveryResult,
  type WidgetInstallResult,
  type WidgetManifest,
  type WidgetMcpStatus,
  type WidgetProjectInfo
} from '../../shared/widgets'
import type { LiveSpace } from '../../shared/spaces'
import {
  checkWidgetApproval,
  checkWidgetTrust,
  isAllowedExternalUrl,
  validateWidgetManifest,
  widgetPermissionList
} from '../../shared/widgetPolicy'
import {
  widgetFolderName,
  type WidgetScaffoldDraft,
  type WidgetScaffoldRequest,
  type WidgetScaffoldResult
} from '../../shared/widgetScaffold'
import {
  widgetRegistry,
  type DevWidgetEntry,
  type ProjectWidgetEntry,
  type StoredWidgetDevLink
} from '../services/widgets/WidgetRegistryService'
import { hashWidgetFolder } from '../services/widgets/widgetHash'
import { confineRealPath } from '../services/widgets/pathConfine'
import { widgetDevWatchers } from '../services/widgets/widgetDevWatchers'
import { installWidget } from '../services/widgets/widgetInstaller'
import { widgetBackendManager } from '../services/widgets/WidgetBackendManager'
import {
  stopDevSdkServer,
  syncDevSdkServer,
  waitForDevSdkServer
} from '../services/widgets/widgetDevSdkServer'
import { settingsService } from '../services/SettingsService'
import {
  fetchVendorFiles,
  planWidget,
  writeWidgetFolder,
  type WidgetPlan
} from '../services/widgets/widgetScaffold'
import { getSpaceWorkspace, getVisibleSpaceId, listLiveSpaces } from '../services/projectState'
import { broadcast, onBroadcast } from '../services/windowBroadcast'
import { listSpaceEntries } from '../kleron-tools/spaces'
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

  // apiVersion 3 companion backend entries must stay confined inside the widget
  // folder (following symlinks) and exist as regular files.
  if (manifest.backend) {
    const widgetDir = path.join(root, folder)
    const entryError = verifyConfinedFile(widgetDir, manifest.backend.entry, 'backend.entry')
    if (entryError) {
      return { ok: false, id: folder, name: manifest.name, manifest: null, error: entryError }
    }
    if (typeof manifest.backend.mcp === 'object' && manifest.backend.mcp.entry) {
      const mcpError = verifyConfinedFile(
        widgetDir,
        manifest.backend.mcp.entry,
        'backend.mcp.entry'
      )
      if (mcpError) {
        return { ok: false, id: folder, name: manifest.name, manifest: null, error: mcpError }
      }
    }
  }

  return { ok: true, id: manifest.id, name: manifest.name, manifest }
}

function verifyConfinedFile(widgetDir: string, rel: string, field: string): string | null {
  const resolved = confineRealPath(widgetDir, '', rel)
  if (!resolved) return `${field} "${rel}" escapes the widget folder`
  try {
    if (!fs.statSync(resolved).isFile()) return `${field} "${rel}" is not a file`
  } catch {
    // missing file fails closed at discovery
    return `${field} "${rel}" not found`
  }
  return null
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
  if (typeof id === 'string') {
    const devLink =
      widgetRegistry.devLinkOf(id) ??
      (widgetDevModeEnabled()
        ? widgetRegistry.storedDevLinks().find((l) => l.id === id)
        : undefined)
    if (devLink) {
      if (!fs.existsSync(devLink.dir)) {
        throw new Error(`Dev widget folder "${devLink.dir}" no longer exists.`)
      }
      shell.showItemInFolder(devLink.dir)
      return
    }
  }
  if (typeof id === 'string' && isProjectWidgetId(id)) {
    const located = locateProjectWidget(id)
    if (!located) throw new Error("That project widget's space is no longer open.")
    const dir = path.join(projectWidgetsRoot(located.space.pmRoot), located.folder)
    if (!fs.existsSync(dir)) {
      throw new Error(`.kleron/widgets/${located.folder} no longer exists. Reload custom widgets.`)
    }
    shell.showItemInFolder(dir)
    return
  }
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

/**
 * Scan the widgets root, validate each folder, and sync the main registry.
 * A valid widget registers only when its permissions are within what the user
 * approved (W5); one that was never approved, or now asks for more, comes back
 * with its `approval` diff and stays unregistered, so it can't load.
 *
 * While `widgets.devMode` is on (WS55-4), persisted dev links are validated and
 * registered too (taking precedence over any installed global widget with the
 * same id) and `folder`-mode links are watched with chokidar. When devMode is
 * off, dev links stay inactive and all dev watchers are disposed.
 */
export function scanWidgets(): WidgetDiscoveryResult[] {
  const devMode = widgetDevModeEnabled()
  const devEntries: DevWidgetEntry[] = []
  const devResults: WidgetDiscoveryResult[] = []
  const devIds = new Set<string>()
  const watchTargets: Array<{ id: string; dir: string }> = []

  if (devMode) {
    for (const stored of widgetRegistry.storedDevLinks()) {
      const scanned = scanDevWidget(stored)
      devResults.push(scanned.result)
      devIds.add(stored.id)
      // Keep watching persisted folder links even during transient rebuilds
      // (e.g. `vite build --watch` briefly emptying `dist/` before copying manifest.json).
      if (stored.mode === 'folder') {
        const realDir = realpathOrNull(stored.dir)
        if (realDir) watchTargets.push({ id: stored.id, dir: realDir })
      }
      if (scanned.entry) {
        devEntries.push(scanned.entry)
      }
    }
    widgetDevWatchers.sync(watchTargets, (widgetId) => {
      console.info('[widgets] dev widget build changed; reloading', { widgetId })
      scanWidgets()
      broadcast('widgets:devReload', widgetId)
    })
  } else {
    widgetDevWatchers.disposeAll()
  }
  syncDevSdkServer(devMode && devEntries.some((entry) => entry.link.mode === 'vite'))

  const results = [...scanGlobalWidgets().filter((r) => !devIds.has(r.id)), ...devResults]
  const projects: ProjectWidgetEntry[] = []
  for (const space of liveProjectSpaces()) {
    for (const { result, dir } of scanProjectWidgets(space)) {
      results.push(result)
      if (result.ok && result.manifest && result.approval?.state === 'approved' && dir) {
        projects.push({
          manifest: result.manifest,
          spaceId: space.id,
          dir,
          trustedHash: result.project?.hash ?? ''
        })
      }
    }
  }

  // Only valid, approved widgets reach the protocol (CSP) and dispatcher (grants).
  widgetRegistry.setManifests(
    results
      .filter(
        (r) => !r.project && !r.devLink && r.ok && r.manifest && r.approval?.state === 'approved'
      )
      .map((r) => r.manifest as WidgetManifest),
    projects,
    devEntries
  )
  widgetBackendManager.sync()
  return results
}

function scanGlobalWidgets(): WidgetDiscoveryResult[] {
  const root = widgetsRoot()
  if (!fs.existsSync(root)) return []

  const results: WidgetDiscoveryResult[] = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    if (isProjectWidgetId(entry.name)) {
      results.push({
        ok: false,
        id: entry.name,
        manifest: null,
        error: 'ids ending in "--" and 8 hex digits are reserved for project widgets'
      })
      continue
    }
    const result = validateWidgetFolder(root, entry.name)
    if (!result) continue
    if (result.ok && result.manifest) {
      result.approval = checkWidgetApproval(
        result.manifest.permissions,
        widgetRegistry.approvedPermissions(result.manifest.id),
        result.manifest.backend
      )
    }
    results.push(result)
  }
  return results
}

// =============================================================================
// Project-local widgets (W4, WS3-20)
// =============================================================================
// A live space's PM root may ship widgets in `.kleron/widgets/<folder>/`. Each
// runs as `<folder>--<space key>`, so a project widget never shadows a global
// one and gets its own origin per space. It loads only once the user trusts
// its folder's content hash; trust lives in userData, never in the repo.

interface ProjectSpace {
  id: string
  name: string
  pmRoot: string
}

function liveProjectSpaces(): ProjectSpace[] {
  const entries = listSpaceEntries()
  return listLiveSpaces()
    .filter((s): s is LiveSpace & { pmRoot: string } => !!s.pmRoot)
    .map((s) => ({
      id: s.id,
      pmRoot: s.pmRoot,
      name:
        entries.find((e) => e.id === s.id)?.name ??
        getSpaceWorkspace(s.id)?.name ??
        path.basename(s.pmRoot)
    }))
}

function projectWidgetsRoot(pmRoot: string): string {
  return path.join(pmRoot, '.kleron', 'widgets')
}

/** The 8 hex digits a space's project widget ids end in. */
export function spaceWidgetKey(spaceId: string): string {
  return createHash('sha256').update(spaceId).digest('hex').slice(0, 8)
}

function locateProjectWidget(id: string): { space: ProjectSpace; folder: string } | null {
  for (const space of liveProjectSpaces()) {
    const suffix = `--${spaceWidgetKey(space.id)}`
    if (id.endsWith(suffix)) return { space, folder: id.slice(0, -suffix.length) }
  }
  return null
}

function isWithin(dir: string, abs: string): boolean {
  return abs === dir || abs.startsWith(dir + path.sep)
}

function realpathOrNull(p: string): string | null {
  try {
    return fs.realpathSync(p)
  } catch {
    // missing or a dangling link: the caller treats it as absent
    return null
  }
}

type ProjectScan = { result: WidgetDiscoveryResult; dir?: string }

/**
 * Validate and hash every widget folder in `space`'s `.kleron/widgets/`.
 * `dir` is a folder's real path, set when it was hashed.
 */
export function scanProjectWidgets(space: ProjectSpace): ProjectScan[] {
  const root = projectWidgetsRoot(space.pmRoot)
  if (!fs.existsSync(root)) return []

  // `.kleron/widgets` itself must stay inside the project.
  const realPm = realpathOrNull(space.pmRoot)
  const realRoot = realpathOrNull(root)
  if (!realPm || !realRoot || !isWithin(realPm, realRoot)) {
    return [
      {
        result: {
          ok: false,
          id: `widgets--${spaceWidgetKey(space.id)}`,
          name: '.kleron/widgets',
          manifest: null,
          error: '.kleron/widgets is a symlink that leads out of the project',
          project: { spaceId: space.id, spaceName: space.name, folder: '' }
        }
      }
    ]
  }

  const out: ProjectScan[] = []
  for (const entry of fs.readdirSync(realRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const scanned = scanProjectFolder(space, realRoot, entry.name)
    if (scanned) out.push(scanned)
  }
  return out
}

/** One `.kleron/widgets/<folder>/`; null when it isn't a widget folder at all. */
function scanProjectFolder(
  space: ProjectSpace,
  realRoot: string,
  folder: string
): ProjectScan | null {
  const id = `${folder}--${spaceWidgetKey(space.id)}`
  const project = (hash?: string): WidgetProjectInfo => ({
    spaceId: space.id,
    spaceName: space.name,
    folder,
    hash
  })
  const fail = (error: string, name = folder): ProjectScan => ({
    result: { ok: false, id, name, manifest: null, error, project: project() }
  })

  // A folder (or a link to one) must stay inside `.kleron/widgets`.
  const real = realpathOrNull(path.join(realRoot, folder))
  if (!real || real === realRoot || !isWithin(realRoot, real)) {
    return fail('symlink leads out of .kleron/widgets')
  }
  if (!fs.statSync(real).isDirectory()) return null
  const result = validateWidgetFolder(realRoot, folder)
  if (!result) return null
  if (!result.ok || !result.manifest) return fail(result.error ?? 'Skipped', result.name)
  if (id.length > MAX_WIDGET_ID_LENGTH) {
    return fail(
      `the folder name is too long for a project widget (at most ${MAX_WIDGET_ID_LENGTH - 10} characters)`,
      result.name
    )
  }
  const hashed = hashWidgetFolder(real)
  if (!hashed.ok) return fail(hashed.error, result.name)
  const manifest: WidgetManifest = { ...result.manifest, id }
  return {
    result: {
      ...result,
      id,
      manifest,
      approval: checkWidgetTrust(
        manifest.permissions,
        hashed.hash,
        widgetRegistry.trustRecord(id),
        manifest.backend
      ),
      project: project(hashed.hash)
    },
    dir: real
  }
}

/**
 * Record the user's approval of widget `id`, then rescan. `shown` is the grant
 * list the consent screen displayed: the manifest is re-read from disk, and if
 * it now asks for anything the user wasn't shown, the approval is refused.
 */
export function approveWidget(
  id: unknown,
  shown: unknown,
  hash?: unknown
): WidgetDiscoveryResult[] {
  if (typeof id !== 'string' || !id || id !== path.basename(id) || id === '..') {
    throw new Error('Not a widget folder name')
  }
  if (!Array.isArray(shown) || shown.some((g) => typeof g !== 'string')) {
    throw new Error('Approved permissions must be a list of strings')
  }
  if (isProjectWidgetId(id)) {
    trustProjectWidget(id, shown as string[], hash)
    return scanWidgets()
  }
  const devStored = widgetDevModeEnabled()
    ? widgetRegistry.storedDevLinks().find((l) => l.id === id)
    : undefined
  const result = devStored
    ? validateDevWidgetDir(devStored.dir, devStored.mode)
    : validateWidgetFolder(widgetsRoot(), id)
  if (!result) throw new Error(`~/.kleron/widgets/${id} no longer has a manifest.json.`)
  if (!result.ok || !result.manifest) {
    throw new Error(result.error ?? `~/.kleron/widgets/${id} failed validation.`)
  }
  const current = widgetPermissionList(result.manifest.permissions, result.manifest.backend)
  const seen = new Set<string>(shown)
  if (current.some((g) => !seen.has(g))) {
    throw new Error(
      "The widget's permissions changed while you were reviewing them. Reload widgets and review them again."
    )
  }
  widgetRegistry.approve(id, current)
  return scanWidgets()
}

/**
 * Trust project widget `id` (W4). The folder is re-scanned: trust is refused
 * when its content no longer hashes to `hash`, the content the prompt showed,
 * or it asks for a permission the user wasn't shown.
 */
function trustProjectWidget(id: string, shown: string[], hash: unknown): void {
  const located = locateProjectWidget(id)
  if (!located) throw new Error("That project widget's space is no longer open.")
  const scanned = scanProjectWidgets(located.space).find((s) => s.result.id === id)
  const result = scanned?.result
  if (!result) throw new Error(`.kleron/widgets/${located.folder} no longer has a manifest.json.`)
  if (!result.ok || !result.manifest || !result.project?.hash) {
    throw new Error(result.error ?? `.kleron/widgets/${located.folder} failed validation.`)
  }
  const changed = (): Error =>
    new Error('The widget changed while you were reviewing it. Reload widgets and review it again.')
  if (typeof hash !== 'string' || hash !== result.project.hash) throw changed()
  const current = widgetPermissionList(result.manifest.permissions, result.manifest.backend)
  const seen = new Set<string>(shown)
  if (current.some((g) => !seen.has(g))) throw changed()
  widgetRegistry.trustProject(id, result.project.hash, current)
}

/**
 * Tell windows to re-run discovery when a live space's `.kleron/widgets/`
 * changes on disk (FileWatcherService's `fs:changed`) or a project widget is
 * revoked for changing. Installed once.
 */
let changeTapInstalled = false
function installWidgetChangeTap(): void {
  if (changeTapInstalled) return
  changeTapInstalled = true
  let timer: ReturnType<typeof setTimeout> | null = null
  const notify = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      broadcast('widgets:changed')
    }, 250)
  }
  const marker = `${path.sep}.kleron${path.sep}widgets`
  onBroadcast((channel, args) => {
    if (channel !== 'fs:changed') return
    const dirs = (args[0] as { dirs?: string[] } | undefined)?.dirs ?? []
    if (dirs.some((d) => d.endsWith(marker) || d.includes(marker + path.sep))) notify()
  })
  widgetRegistry.onRevoked(notify)

  // Auto-deactivate (or re-activate) dev links when `widgets.devMode` flips.
  let lastDevMode = widgetDevModeEnabled()
  settingsService.on('changed', () => {
    const next = widgetDevModeEnabled()
    if (next === lastDevMode) return
    lastDevMode = next
    if (!next) {
      widgetDevWatchers.disposeAll()
      stopDevSdkServer()
      console.info('[widgets] dev mode turned off; deactivated dev widget links')
    }
    scanWidgets()
    broadcast('widgets:changed')
  })

  widgetBackendManager.install()

  app.on?.('before-quit', () => {
    widgetDevWatchers.disposeAll()
    stopDevSdkServer()
    void widgetBackendManager.stopAll('app-quit')
  })
}

export function registerWidgetHandlers(): void {
  installWidgetChangeTap()

  handleIpc('widgets:discover', async (): Promise<WidgetDiscoveryResult[]> => {
    const results = scanWidgets()
    await waitForDevSdkServer()
    return results
  })

  // Re-scan without an app restart. Identical to discover (discovery is a fresh
  // filesystem read each call); a distinct channel keeps the renderer's reload
  // action explicit. No chokidar in v1.
  handleIpc('widgets:reload', async (): Promise<WidgetDiscoveryResult[]> => {
    const results = scanWidgets()
    await waitForDevSdkServer()
    return results
  })

  // The Settings "Source" link. `url` comes from a third-party manifest, so it
  // gets the same http(s)-only rule as the widget capability.
  handleIpc('widgets:openExternal', async (_e, url: unknown) => {
    if (!isAllowedExternalUrl(url)) throw new Error('Only http(s) links can be opened')
    await shell.openExternal(url)
  })

  handleIpc('widgets:openFolder', (_e, id: unknown) => openWidgetsFolder(id))

  handleIpc(
    'widgets:approve',
    async (_e, id: unknown, shown: unknown, hash?: unknown): Promise<WidgetDiscoveryResult[]> =>
      approveWidget(id, shown, hash)
  )

  handleIpc('widgets:draft', async (_e, req: unknown) => draftWidget(req).draft)
  handleIpc('widgets:create', (_e, req: unknown, shown: unknown) => createWidget(req, shown))

  // WS55-4: dev-mode-only live widget loader.
  handleIpc('widgets:linkDev', async (_e, req: unknown): Promise<WidgetDevLink> => {
    const link = linkDevWidget(req)
    await waitForDevSdkServer()
    return link
  })
  handleIpc('widgets:unlinkDev', async (_e, id: unknown): Promise<boolean> => unlinkDevWidget(id))
  handleIpc('widgets:listDevLinks', async (): Promise<WidgetDevLink[]> => listDevLinks())

  // WS55-5: one-click staged widget install (local folder, .zip, or git URL).
  handleIpc('widgets:install', async (_e, req: unknown): Promise<WidgetInstallResult> => {
    const result = await installWidget(req, { targetRoot: widgetsRoot() })
    if (result.ok) {
      scanWidgets()
      broadcast('widgets:changed')
      console.info('[widgets] installed widget', {
        widgetId: result.id,
        source: (req as { source?: unknown } | null)?.source,
        overwritten: result.overwritten
      })
    }
    return result
  })

  handleIpc('widgets:pickZip', async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      title: 'Select Widget Archive (.zip)',
      filters: [{ name: 'Widget Archives', extensions: ['zip'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  // WS55-6: companion backend restart & status query.
  handleIpc(
    'widgets:restartBackend',
    async (_e, widgetId: unknown): Promise<WidgetBackendStatus> => {
      if (typeof widgetId !== 'string' || !widgetId) throw new Error('Invalid widget id')
      return widgetBackendManager.restart(widgetId)
    }
  )
  handleIpc(
    'widgets:backendStatus',
    async (_e, widgetId: unknown): Promise<WidgetBackendStatus> => {
      if (typeof widgetId !== 'string' || !widgetId) return { state: 'stopped' }
      return widgetBackendManager.status(widgetId)
    }
  )
  // WS55-7: companion MCP server status query.
  handleIpc('widgets:mcpStatus', async (_e, widgetId: unknown): Promise<WidgetMcpStatus> => {
    if (typeof widgetId !== 'string' || !widgetId) return { state: 'stopped' }
    return widgetBackendManager.mcpStatus(widgetId)
  })
}

// =============================================================================
// Live dev widget loader (WS55-4, `widgets.devMode` only)
// =============================================================================

function widgetDevModeEnabled(): boolean {
  try {
    return settingsService.get('widgets.devMode') === true
  } catch {
    // settings not readable yet (early boot or tests): dev mode is off by default
    return false
  }
}

function requireDevMode(): void {
  if (!widgetDevModeEnabled()) {
    throw new Error(
      'Widget dev mode is disabled. Turn on "Widget dev mode" in Settings → Widgets first.'
    )
  }
}

/**
 * Fail-closed validation of a dev-linked directory (`dist/` for folder mode,
 * or the directory holding `manifest.json` for Vite mode). Unlike `~/.kleron/widgets/<id>`,
 * the folder basename need not equal `manifest.id` (e.g. `my-widget/dist`),
 * while every manifest rule and path confinement check still applies.
 */
function validateDevWidgetDir(dir: string, mode: WidgetDevLinkMode): WidgetDiscoveryResult {
  const realDir = realpathOrNull(dir)
  const fallbackId = path.basename(dir) || 'dev-widget'
  if (!realDir) {
    return { ok: false, id: fallbackId, manifest: null, error: `Folder not found: ${dir}` }
  }
  try {
    if (!fs.statSync(realDir).isDirectory()) {
      return { ok: false, id: fallbackId, manifest: null, error: `Not a directory: ${dir}` }
    }
  } catch {
    // unreadable directory fails closed
    return { ok: false, id: fallbackId, manifest: null, error: `Cannot access folder: ${dir}` }
  }

  const manifestPath = path.join(realDir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) {
    return {
      ok: false,
      id: fallbackId,
      manifest: null,
      error: `manifest.json not found in ${realDir}`
    }
  }

  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
  } catch {
    // surfaced in discovery result / link error
    return {
      ok: false,
      id: fallbackId,
      manifest: null,
      error: 'manifest.json is not valid JSON'
    }
  }

  const validation = validateWidgetManifest(raw)
  if (!validation.ok) {
    const rawId =
      raw && typeof raw === 'object' && typeof (raw as { id?: unknown }).id === 'string'
        ? (raw as { id: string }).id
        : fallbackId
    return { ok: false, id: rawId, name: validation.name, manifest: null, error: validation.error }
  }
  const manifest = validation.manifest

  if (isProjectWidgetId(manifest.id)) {
    return {
      ok: false,
      id: manifest.id,
      name: manifest.name,
      manifest: null,
      error: 'ids ending in "--" and 8 hex digits are reserved for project widgets'
    }
  }

  // Folder mode serves built files from `realDir`; entry must exist and stay confined.
  if (mode === 'folder') {
    const entryFile =
      validation.entry ?? (confineFileExists(realDir, 'index.html') ? 'index.html' : 'index.js')
    const entryError = verifyConfinedFile(realDir, entryFile, 'entry')
    if (entryError) {
      return {
        ok: false,
        id: manifest.id,
        name: manifest.name,
        manifest: null,
        error: entryError
      }
    }
  }

  if (manifest.backend) {
    const entryError = verifyConfinedFile(realDir, manifest.backend.entry, 'backend.entry')
    if (entryError) {
      return {
        ok: false,
        id: manifest.id,
        name: manifest.name,
        manifest: null,
        error: entryError
      }
    }
    if (typeof manifest.backend.mcp === 'object' && manifest.backend.mcp.entry) {
      const mcpError = verifyConfinedFile(realDir, manifest.backend.mcp.entry, 'backend.mcp.entry')
      if (mcpError) {
        return {
          ok: false,
          id: manifest.id,
          name: manifest.name,
          manifest: null,
          error: mcpError
        }
      }
    }
  }

  return { ok: true, id: manifest.id, name: manifest.name, manifest }
}

function confineFileExists(rootDir: string, rel: string): boolean {
  const resolved = confineRealPath(rootDir, '', rel)
  if (!resolved) return false
  try {
    return fs.statSync(resolved).isFile()
  } catch {
    // missing file: caller falls back to index.js
    return false
  }
}

function scanDevWidget(stored: StoredWidgetDevLink): {
  result: WidgetDiscoveryResult
  entry?: DevWidgetEntry
} {
  const baseLink: WidgetDevLink = {
    id: stored.id,
    name: stored.id,
    mode: stored.mode,
    dir: stored.dir,
    ...(stored.devServerUrl ? { devServerUrl: stored.devServerUrl } : {})
  }

  if (stored.mode === 'vite') {
    const checkedUrl = parseLoopbackDevServerUrl(stored.devServerUrl)
    if (!checkedUrl.ok) {
      return {
        result: {
          ok: false,
          id: stored.id,
          manifest: null,
          error: checkedUrl.error,
          devLink: baseLink
        }
      }
    }
  }

  const validated = validateDevWidgetDir(stored.dir, stored.mode)
  if (!validated.ok || !validated.manifest) {
    return {
      result: {
        ...validated,
        id: stored.id,
        devLink: { ...baseLink, name: validated.name ?? stored.id }
      }
    }
  }

  if (validated.manifest.id !== stored.id) {
    return {
      result: {
        ok: false,
        id: stored.id,
        name: validated.manifest.name,
        manifest: null,
        error: `manifest.json id "${validated.manifest.id}" no longer matches linked id "${stored.id}". Unlink and link again.`,
        devLink: { ...baseLink, name: validated.manifest.name }
      }
    }
  }

  const realDir = realpathOrNull(stored.dir) ?? stored.dir
  const link: WidgetDevLink = {
    id: validated.manifest.id,
    name: validated.manifest.name,
    mode: stored.mode,
    dir: realDir,
    ...(stored.devServerUrl ? { devServerUrl: stored.devServerUrl } : {})
  }
  const approval = checkWidgetApproval(
    validated.manifest.permissions,
    widgetRegistry.approvedPermissions(validated.manifest.id),
    validated.manifest.backend
  )
  const result: WidgetDiscoveryResult = {
    ...validated,
    approval,
    devLink: link
  }
  return {
    result,
    ...(approval.state === 'approved' ? { entry: { manifest: validated.manifest, link } } : {})
  }
}

/**
 * Link a local watched build directory (`dist/`) or Vite dev server (HMR) as a
 * live dev widget. Refused unless `widgets.devMode` is enabled.
 */
export function linkDevWidget(raw: unknown): WidgetDevLink {
  requireDevMode()
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid dev widget link request')
  }
  const req = raw as Partial<WidgetDevLinkRequest>
  if (req.mode !== 'folder' && req.mode !== 'vite') {
    throw new Error('Link mode must be "folder" or "vite"')
  }

  let targetDir: string
  let devServerUrl: string | undefined

  if (req.mode === 'folder') {
    const dir = (req as { dir?: unknown }).dir
    if (typeof dir !== 'string' || !dir.trim()) {
      throw new Error('Build folder path is required')
    }
    const realDir = realpathOrNull(dir.trim())
    if (!realDir) throw new Error(`Folder does not exist: ${dir.trim()}`)
    targetDir = realDir
  } else {
    const manifestPath = (req as { manifestPath?: unknown }).manifestPath
    if (typeof manifestPath !== 'string' || !manifestPath.trim()) {
      throw new Error('Path to manifest.json (or its folder) is required')
    }
    const trimmed = manifestPath.trim()
    const realTarget = realpathOrNull(trimmed)
    if (!realTarget) throw new Error(`Path does not exist: ${trimmed}`)
    let stat: fs.Stats
    try {
      stat = fs.statSync(realTarget)
    } catch {
      // unreadable path fails closed
      throw new Error(`Cannot access path: ${trimmed}`)
    }
    if (stat.isFile()) {
      if (path.basename(realTarget) !== 'manifest.json') {
        throw new Error('Selected file must be manifest.json')
      }
      targetDir = path.dirname(realTarget)
    } else if (stat.isDirectory()) {
      targetDir = realTarget
    } else {
      throw new Error(`Path must be a directory or manifest.json file: ${trimmed}`)
    }

    const parsedUrl = parseLoopbackDevServerUrl((req as { devServerUrl?: unknown }).devServerUrl)
    if (!parsedUrl.ok) throw new Error(parsedUrl.error)
    devServerUrl = parsedUrl.origin
  }

  const validated = validateDevWidgetDir(targetDir, req.mode)
  if (!validated.ok || !validated.manifest) {
    throw new Error(validated.error ?? 'Widget manifest validation failed')
  }
  const manifest = validated.manifest

  if (devServerUrl) {
    const existing = widgetRegistry
      .storedDevLinks()
      .find((l) => l.mode === 'vite' && l.devServerUrl === devServerUrl && l.id !== manifest.id)
    if (existing) {
      throw new Error(
        `Dev server ${devServerUrl} is already linked to widget "${existing.id}". Unlink it first or use a different port.`
      )
    }
  }

  widgetRegistry.saveDevLink({
    id: manifest.id,
    mode: req.mode,
    dir: targetDir,
    ...(devServerUrl ? { devServerUrl } : {})
  })
  // Linking a local dev widget in Dev Mode is the author's explicit consent for
  // its current manifest grants so the live loop starts immediately.
  widgetRegistry.approve(manifest.id, widgetPermissionList(manifest.permissions, manifest.backend))

  scanWidgets()
  broadcast('widgets:changed')

  const link: WidgetDevLink = {
    id: manifest.id,
    name: manifest.name,
    mode: req.mode,
    dir: targetDir,
    ...(devServerUrl ? { devServerUrl } : {})
  }
  console.info('[widgets] linked dev widget', {
    widgetId: link.id,
    mode: link.mode,
    dir: link.dir,
    ...(link.devServerUrl ? { devServerUrl: link.devServerUrl } : {})
  })
  return link
}

/**
 * Unlink a dev widget, stop its watcher, and rescan so any installed copy
 * resumes cleanly. Refused unless `widgets.devMode` is enabled.
 */
export function unlinkDevWidget(id: unknown): boolean {
  requireDevMode()
  if (typeof id !== 'string' || !id) {
    throw new Error('Widget id is required')
  }
  widgetDevWatchers.stop(id)
  const removed = widgetRegistry.removeDevLink(id)
  if (removed) {
    scanWidgets()
    broadcast('widgets:changed')
    console.info('[widgets] unlinked dev widget', { widgetId: id })
  }
  return removed
}

/**
 * List persisted dev widget links. Refused unless `widgets.devMode` is enabled.
 */
export function listDevLinks(): WidgetDevLink[] {
  requireDevMode()
  return widgetRegistry.storedDevLinks().map((stored) => {
    const active = widgetRegistry.devLinkOf(stored.id)
    if (active) return active
    const manifest = widgetRegistry.get(stored.id)
    return {
      id: stored.id,
      name: manifest?.name ?? stored.id,
      mode: stored.mode,
      dir: stored.dir,
      ...(stored.devServerUrl ? { devServerUrl: stored.devServerUrl } : {})
    }
  })
}

// =============================================================================
// Creating a widget (WS3-22)
// =============================================================================
// "Make this a widget" on an artifact drafts here first (the consent step
// shows the draft's grants), then creates. Creating is the user's consent: a project widget is
// trusted at the hash just written and a global one approved, so it loads
// without a second prompt.

interface ResolvedDraft {
  draft: WidgetScaffoldDraft
  plan: WidgetPlan
  root: string
  space: ProjectSpace | null
}

function draftWidget(raw: unknown): ResolvedDraft {
  const req = readScaffoldRequest(raw)
  const spaceId = req.spaceId || getVisibleSpaceId()
  const space = liveProjectSpaces().find((s) => s.id === spaceId) ?? null
  if (req.scope === 'project' && !space) {
    throw new Error('Open a project to add a widget to it.')
  }
  const folder = widgetFolderName(req.name)
  const plan = planWidget(req.source, folder, req.name.trim(), space?.pmRoot ?? null)
  const root = space && req.scope === 'project' ? projectWidgetsRoot(space.pmRoot) : widgetsRoot()
  const project = req.scope === 'project' && space
  return {
    plan,
    root,
    space,
    draft: {
      folder,
      widgetId: project ? `${folder}--${spaceWidgetKey(space.id)}` : folder,
      location: project ? `.kleron/widgets/${folder}` : `~/.kleron/widgets/${folder}`,
      spaceName: project ? space.name : undefined,
      manifest: plan.manifest,
      grants: widgetPermissionList(plan.manifest.permissions, plan.manifest.backend),
      files: [...Object.keys(plan.files), ...plan.vendor.map((v) => v.file)].sort(),
      warnings: plan.warnings,
      exists: fs.existsSync(path.join(root, folder))
    }
  }
}

function readScaffoldRequest(raw: unknown): WidgetScaffoldRequest {
  const req = raw as Partial<WidgetScaffoldRequest> | null
  if (!req || typeof req !== 'object') throw new Error('Not a widget request')
  if (req.scope !== 'project' && req.scope !== 'global')
    throw new Error('Pick where the widget goes')
  if (typeof req.name !== 'string' || !req.name.trim()) throw new Error('Name the widget')
  const source = req.source
  if (source?.kind !== 'artifact' || typeof source.artifactId !== 'string') {
    throw new Error('Not a widget source')
  }
  return req as WidgetScaffoldRequest
}

async function createWidget(raw: unknown, shown: unknown): Promise<WidgetScaffoldResult> {
  if (!Array.isArray(shown) || shown.some((g) => typeof g !== 'string')) {
    throw new Error('Approved permissions must be a list of strings')
  }
  const { draft, plan, root, space } = draftWidget(raw)
  // The consent step showed a draft; if the source now asks for more, stop.
  const seen = new Set<string>(shown as string[])
  if (draft.grants.some((g) => !seen.has(g))) {
    throw new Error('What the widget asks for changed while you were reviewing it. Try again.')
  }
  if (draft.exists) {
    throw new Error(`A widget folder named "${draft.folder}" already exists. Pick another name.`)
  }

  const allowed = vendorPolicy(plan)
  const vendored = await fetchVendorFiles(plan.vendor, allowed)
  const dir = writeWidgetFolder(root, draft.folder, { ...plan.files, ...vendored.files })

  // Same tick as the rename: trust lands before the watcher's change is handled.
  if (draft.spaceName && space) {
    const hashed = hashWidgetFolder(dir)
    if (!hashed.ok) throw new Error(`The new widget can't load: ${hashed.error}`)
    widgetRegistry.trustProject(draft.widgetId, hashed.hash, draft.grants)
  } else {
    widgetRegistry.approve(draft.folder, draft.grants)
  }
  scanWidgets()
  console.info('[widgets] created a widget', {
    widgetId: draft.widgetId,
    source: (raw as WidgetScaffoldRequest).source.kind,
    files: draft.files.length
  })
  return {
    widgetId: draft.widgetId,
    editPath: path.join(dir, plan.editFile),
    warnings: [...plan.warnings, ...vendored.warnings]
  }
}

/** Vendored files come from hosts the artifact itself could reach. */
function vendorPolicy(plan: WidgetPlan): (url: string) => boolean {
  const hosts = new Set(plan.vendor.map((v) => new URL(v.url).hostname))
  return (url) => {
    try {
      const host = new URL(url).hostname
      return [...hosts].some((h) => host === h || host.endsWith(`.${h}`))
    } catch {
      // an unparsable redirect target is refused
      return false
    }
  }
}
