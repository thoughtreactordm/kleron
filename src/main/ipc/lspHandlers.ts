// =============================================================================
// LSP IPC — the channels for the whole protocol
// =============================================================================
// `lsp:request`   invoke  — every question with an answer, discriminated by kind
// `lsp:notify`    send    — document lifecycle, one-way
// `lsp:status`    invoke  — snapshot of every live session, for a fresh renderer
// `lsp:languages` invoke  — language ids some server claims, so the renderer
//                           knows which files are worth opening a document for
// `lsp:diagnostics` / `lsp:serverStatus` — pushed to the window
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
import { ipcMain } from 'electron'
import type {
  LspAddServerResult,
  LspNotification,
  LspRegistrySnapshot,
  LspRequestEnvelope,
  LspServerStatus,
  LspUserServerInput
} from '@shared/lsp'
import { languageServerManager } from '../services/LanguageServerService'
import { settingsService } from '../services/SettingsService'
import {
  appendGlobalUserServer,
  globalLspJsonPath,
  loadUserServers,
  projectLspJsonPath,
  setUserServersProjectRoot
} from '../services/lsp/userServers'
import { defaultLanguageServers } from '../services/lsp/serverRegistry'
import { buildRegistrySnapshot } from '../services/lsp/registrySnapshot'
import { getCurrentProjectPath } from '../services/projectState'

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

  ipcMain.handle('lsp:request', async (_event, envelope: LspRequestEnvelope) =>
    languageServerManager.request(envelope)
  )

  ipcMain.handle(
    'lsp:status',
    async (): Promise<LspServerStatus[]> => languageServerManager.statuses()
  )

  ipcMain.handle(
    'lsp:languages',
    async (): Promise<string[]> => languageServerManager.capableLanguageIds()
  )

  // The Language Servers settings table (WS15-15): every known server, whether
  // it was found, how it got here, and any `lsp.json` load errors.
  ipcMain.handle('lsp:registry', async (): Promise<LspRegistrySnapshot> => {
    const projectRoot = getCurrentProjectPath()
    return buildRegistrySnapshot({
      registry: defaultLanguageServers(),
      disabledIds: settingsService.get('editor.lsp.disabled'),
      statuses: languageServerManager.statuses(),
      configErrors: loadUserServers().errors,
      globalConfigPath: globalLspJsonPath(),
      projectConfigPath: projectRoot ? projectLspJsonPath(projectRoot) : null
    })
  })

  // "Add server" dialog: validate against the loader's own schema, append to the
  // global lsp.json, then rebuild so the new server attaches without a restart.
  ipcMain.handle(
    'lsp:addUserServer',
    async (_event, input: LspUserServerInput): Promise<LspAddServerResult> => {
      const result = appendGlobalUserServer(input)
      if (result.ok) {
        languageServerManager.rebuildRegistry()
        push('lsp:registryChanged', null)
      }
      return result
    }
  )

  ipcMain.on('lsp:notify', (_event, notification: LspNotification) => {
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
  // Seed the project root for the user server loader, then watch both paths.
  // Editors save files mid-edit, so debounce to avoid thrashing.
  const projectRoot = getCurrentProjectPath()
  setUserServersProjectRoot(projectRoot)

  let rebuildTimer: ReturnType<typeof setTimeout> | null = null
  const debouncedRebuild = (): void => {
    if (rebuildTimer) clearTimeout(rebuildTimer)
    rebuildTimer = setTimeout(() => {
      rebuildTimer = null
      setUserServersProjectRoot(getCurrentProjectPath())
      languageServerManager.rebuildRegistry()
      // A hand-edited lsp.json (fixed or freshly broken) changes the table — let
      // the settings UI re-read without the user reopening it.
      push('lsp:registryChanged', null)
    }, 500)
  }

  const watchers: fs.FSWatcher[] = []

  const watchLspJson = (filePath: string): void => {
    try {
      const dir = path.dirname(filePath)
      const base = path.basename(filePath)
      if (!fs.existsSync(dir)) return
      const watcher = fs.watch(dir, (_eventType, filename) => {
        if (filename === base) debouncedRebuild()
      })
      watchers.push(watcher)
    } catch {
      // Directory does not exist yet — the user hasn't created their config.
    }
  }

  watchLspJson(globalLspJsonPath())
  if (projectRoot) watchLspJson(projectLspJsonPath(projectRoot))
}
