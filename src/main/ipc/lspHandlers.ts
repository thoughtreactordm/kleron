// =============================================================================
// LSP IPC — the channels for the whole protocol
// =============================================================================
// `lsp:request`   invoke  — every question with an answer, discriminated by kind
// `lsp:notify`    send    — document lifecycle, one-way
// `lsp:status`    invoke  — snapshot of every live session, for a fresh renderer
// `lsp:languages` invoke  — language ids some server claims, so the renderer
//                           knows which files are worth opening a document for
// `lsp:diagnostics` / `lsp:serverStatus` / `lsp:released` — pushed to the window
//
// Notifications are `send`/`on` rather than `handle`/`invoke` on purpose: a
// debounced `didChange` fires on the typing path and has no answer to wait for,
// so making it a round trip would buy nothing but latency.
//
// This is also where `editor.lsp.disabled` reaches the manager: seeded from
// settings at startup and re-applied on every change, so toggling a server off
// disposes it live and toggling it back re-attaches the open files.
// =============================================================================

import fs from 'fs'
import path from 'path'
import type { BrowserWindow } from 'electron'
import type {
  LspAddServerResult,
  LspNotification,
  LspRegistrySnapshot,
  LspRemoveServerResult,
  LspRequestEnvelope,
  LspServerStatus,
  LspUserServerInput,
  LspUserServerScope
} from '@shared/lsp'
import { languageServerManager } from '../services/LanguageServerManager'
import { settingsService } from '../services/SettingsService'
import {
  addUserServer,
  globalLspJsonPath,
  loadUserServers,
  projectLspJsonPath,
  readUserServerEntries,
  removeUserServer,
  setUserServersProjectRoot,
  updateUserServer,
  type WriteResult
} from '../services/lsp/userServers'
import { defaultLanguageServers } from '../services/lsp/serverRegistry'
import { buildRegistrySnapshot } from '../services/lsp/registrySnapshot'
import { getCurrentProjectPath } from '../services/projectState'
import { handleIpc, onIpcMessage } from './typedIpc'

// ── User lsp.json project-root reactivity ────────────────────────────────────
// The user-server loader (`.kleron/lsp.json`) is scoped to one project root at a
// time. That root must follow the active project — seeded once the project is
// known at startup *and* re-seeded on every project switch — or a project's
// declared servers silently never load. State lives at module scope so
// `syncUserServerProjectRoot` can re-arm the project watcher long after
// `registerLspHandlers` has returned.

let lspGetWindow: (() => BrowserWindow | null) | null = null

function pushToRenderer(channel: string, payload: unknown): void {
  const window = lspGetWindow?.()
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
  window.webContents.send(channel, payload)
}

// Editors save files mid-edit, so debounce to avoid thrashing the registry.
let rebuildTimer: ReturnType<typeof setTimeout> | null = null
function debouncedRebuild(): void {
  if (rebuildTimer) clearTimeout(rebuildTimer)
  rebuildTimer = setTimeout(() => {
    rebuildTimer = null
    setUserServersProjectRoot(getCurrentProjectPath())
    // Someone is configuring servers, so this is also the moment to notice one
    // they just installed: probe PATH again rather than reuse the last scan.
    languageServerManager.rebuildRegistry({ rescan: true })
    // A hand-edited lsp.json (fixed or freshly broken) changes the table — let
    // the settings UI re-read without the user reopening it.
    pushToRenderer('lsp:registryChanged', null)
  }, 500)
}

/** What a write to `filePath` changes; null while the file does not exist. */
function writeStamp(filePath: string): string | null {
  try {
    const stat = fs.statSync(filePath)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    // lsp.json does not exist yet (documented: null while missing)
    return null
  }
}

function watchLspJson(filePath: string): fs.FSWatcher | null {
  try {
    const dir = path.dirname(filePath)
    const base = path.basename(filePath)
    if (!fs.existsSync(dir)) return null
    // Windows also reports a *read* of the file as a change, when the read
    // updates a stale last-access time. Loading lsp.json on a space switch does
    // exactly that, so without this check the switch rebuilds the registry a
    // second time half a second later. Only a write moves the stamp.
    let stamp = writeStamp(filePath)
    return fs.watch(dir, (_eventType, filename) => {
      if (filename !== base) return
      const next = writeStamp(filePath)
      if (next === stamp) return
      stamp = next
      debouncedRebuild()
    })
  } catch {
    // Directory does not exist yet — the user hasn't created their config.
    return null
  }
}

let globalLspWatcher: fs.FSWatcher | null = null
let projectLspWatcher: fs.FSWatcher | null = null
let projectLspWatchedRoot: string | null = null

/** Close both global and project `lsp.json` watchers and clear any pending rebuild. */
export function disposeLspWatchers(): void {
  if (rebuildTimer) {
    clearTimeout(rebuildTimer)
    rebuildTimer = null
  }
  globalLspWatcher?.close()
  globalLspWatcher = null
  projectLspWatcher?.close()
  projectLspWatcher = null
  projectLspWatchedRoot = null
}

/**
 * Point the user-server loader at `projectRoot`, recompose the registry so that
 * project's `.kleron/lsp.json` servers appear (or disappear), and re-arm the
 * project-scoped watcher. Call at startup once the project is known and on every
 * project switch — this is the seam that was missing, which left project-scoped
 * servers (e.g. a TCP language server) invisible until an unrelated lsp.json edit
 * happened to fire the watcher.
 */
export function syncUserServerProjectRoot(projectRoot: string | null): void {
  setUserServersProjectRoot(projectRoot)

  if (projectRoot !== projectLspWatchedRoot) {
    projectLspWatcher?.close()
    projectLspWatcher = projectRoot ? watchLspJson(projectLspJsonPath(projectRoot)) : null
    projectLspWatchedRoot = projectRoot
  }

  // Refresh the memoised registry so the settings table and attach path both see
  // the newly-scoped servers on the next read.
  languageServerManager.rebuildRegistry()
  pushToRenderer('lsp:registryChanged', null)
}

export function registerLspHandlers(getWindow: () => BrowserWindow | null): void {
  // `shutdownAll()` on app quit disposes every session, and each dispose emits a
  // final status — by then the window is gone, and touching `.webContents` on a
  // destroyed BrowserWindow throws "Object has been destroyed" out of the quit path.
  const push = (channel: string, payload: unknown): void => {
    const window = getWindow()
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
    window.webContents.send(channel, payload)
  }

  languageServerManager.onDiagnostics((payload) => {
    push('lsp:diagnostics', payload)
  })

  languageServerManager.onStatus((status) => {
    push('lsp:serverStatus', status)
  })

  // A space hidden past its grace gave up its servers (WS35-14).
  languageServerManager.onReleased((payload) => {
    push('lsp:released', payload)
  })

  handleIpc('lsp:request', async (_event, envelope: LspRequestEnvelope) =>
    languageServerManager.request(envelope)
  )

  handleIpc('lsp:status', async (): Promise<LspServerStatus[]> => languageServerManager.statuses())

  handleIpc('lsp:languages', async (): Promise<string[]> =>
    languageServerManager.capableLanguageIds()
  )

  // The Language Servers settings table (WS15-15): every known server, whether
  // it was found, how it got here, and any `lsp.json` load errors. Your own
  // servers carry their fields as written, for the inline editor (WS45-10).
  handleIpc('lsp:registry', async (): Promise<LspRegistrySnapshot> => {
    const projectRoot = getCurrentProjectPath()
    const snapshot = buildRegistrySnapshot({
      registry: defaultLanguageServers(),
      disabledIds: settingsService.get('editor.lsp.disabled'),
      statuses: languageServerManager.statuses(),
      configErrors: loadUserServers().errors,
      globalConfigPath: globalLspJsonPath(),
      projectConfigPath: projectRoot ? projectLspJsonPath(projectRoot) : null
    })
    const written = new Map<string, Map<string, Record<string, unknown>>>()
    for (const entry of snapshot.entries) {
      if (!entry.editable || !entry.configPath) continue
      let byId = written.get(entry.configPath)
      if (!byId) written.set(entry.configPath, (byId = readUserServerEntries(entry.configPath)))
      const raw = byId.get(entry.id)
      if (raw) entry.spec = raw as unknown as LspUserServerInput
    }
    return snapshot
  })

  // Add / edit / remove your own servers. Each write is validated against the
  // loader's own schema, then the registry rebuilds: a changed server's session is
  // disposed and its open files reattach, so the editor picks it up without a restart.
  const lspJsonFor = (scope: LspUserServerScope | undefined): string | null => {
    if (scope !== 'project') return globalLspJsonPath()
    const root = getCurrentProjectPath()
    return root ? projectLspJsonPath(root) : null
  }
  const NO_PROJECT = { ok: false as const, errors: ['Open a project to use its .kleron/lsp.json.'] }
  const afterWrite = <R extends WriteResult>(result: R): R => {
    if (result.ok) {
      languageServerManager.rebuildRegistry()
      push('lsp:registryChanged', null)
    }
    return result
  }

  handleIpc(
    'lsp:addUserServer',
    async (
      _event,
      input: LspUserServerInput,
      at?: { scope?: LspUserServerScope; index?: number }
    ): Promise<LspAddServerResult> => {
      const file = lspJsonFor(at?.scope)
      return file ? afterWrite(addUserServer(file, input, at?.index)) : NO_PROJECT
    }
  )

  handleIpc(
    'lsp:updateUserServer',
    async (
      _event,
      scope: LspUserServerScope,
      id: string,
      input: LspUserServerInput
    ): Promise<LspAddServerResult> => {
      const file = lspJsonFor(scope)
      return file ? afterWrite(updateUserServer(file, id, input)) : NO_PROJECT
    }
  )

  handleIpc(
    'lsp:removeUserServer',
    async (_event, scope: LspUserServerScope, id: string): Promise<LspRemoveServerResult> => {
      const file = lspJsonFor(scope)
      if (!file) return NO_PROJECT
      const result = afterWrite(removeUserServer(file, id))
      return result.ok
        ? { ok: true, entry: result.entry as unknown as LspUserServerInput, index: result.index }
        : result
    }
  )

  onIpcMessage('lsp:notify', (_event, notification: LspNotification) => {
    languageServerManager.notify(notification)
  })

  // Seed the disabled set, then keep it current. `setDisabledServerIds` is a
  // no-op when the ids are unchanged, so subscribing to *every* settings change
  // is cheap.
  const applyDisabled = (): void =>
    languageServerManager.setDisabledServerIds(settingsService.get('editor.lsp.disabled'))
  applyDisabled()
  settingsService.onChange(applyDisabled)

  // ── User lsp.json watchers ───────────────────────────────────────────────
  // The global config watcher lives for the app's lifetime; the project root and
  // its watcher are (re)seeded by `syncUserServerProjectRoot` here and again on
  // every project switch (see projectHandlers + index startup). At registration
  // the active project is usually not set yet — the startup path re-syncs once it
  // is — so this initial call typically seeds `null` and is corrected shortly after.
  lspGetWindow = getWindow
  globalLspWatcher?.close()
  globalLspWatcher = watchLspJson(globalLspJsonPath())
  syncUserServerProjectRoot(getCurrentProjectPath())
}
