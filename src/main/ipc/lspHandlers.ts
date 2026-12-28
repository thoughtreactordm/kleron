// LSP IPC — language-server request/status/registry channels and user lsp.json watching.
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
import { ipcRefused } from './ipcFailure'

let lspGetWindow: (() => BrowserWindow | null) | null = null

function pushToRenderer(channel: string, payload: unknown): void {
  const window = lspGetWindow?.()
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
  window.webContents.send(channel, payload)
}

let rebuildTimer: ReturnType<typeof setTimeout> | null = null
function debouncedRebuild(): void {
  if (rebuildTimer) clearTimeout(rebuildTimer)
  rebuildTimer = setTimeout(() => {
    rebuildTimer = null
    setUserServersProjectRoot(getCurrentProjectPath())

    languageServerManager.rebuildRegistry({ rescan: true })

    pushToRenderer('lsp:registryChanged', null)
  }, 500)
}

function writeStamp(filePath: string): string | null {
  try {
    const stat = fs.statSync(filePath)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return null
  }
}

function watchLspJson(filePath: string): fs.FSWatcher | null {
  try {
    const dir = path.dirname(filePath)
    const base = path.basename(filePath)
    if (!fs.existsSync(dir)) return null

    // Windows also reports a read as a change when it updates a stale last-access time. Loading
    // lsp.json on a space switch does that, and would rebuild the registry a second time. Only a
    // write moves the stamp.
    let stamp = writeStamp(filePath)
    return fs.watch(dir, (_eventType, filename) => {
      if (filename !== base) return
      const next = writeStamp(filePath)
      if (next === stamp) return
      stamp = next
      debouncedRebuild()
    })
  } catch {
    return null
  }
}

let globalLspWatcher: fs.FSWatcher | null = null
let projectLspWatcher: fs.FSWatcher | null = null
let projectLspWatchedRoot: string | null = null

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

export function syncUserServerProjectRoot(projectRoot: string | null): void {
  setUserServersProjectRoot(projectRoot)

  if (projectRoot !== projectLspWatchedRoot) {
    projectLspWatcher?.close()
    projectLspWatcher = projectRoot ? watchLspJson(projectLspJsonPath(projectRoot)) : null
    projectLspWatchedRoot = projectRoot
  }

  languageServerManager.rebuildRegistry()
  pushToRenderer('lsp:registryChanged', null)
}

export function registerLspHandlers(getWindow: () => BrowserWindow | null): void {
  // `shutdownAll()` on quit emits a final status per session after the window is gone, and
  // touching `.webContents` on a destroyed BrowserWindow throws.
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
      return file
        ? afterWrite(addUserServer(file, input, at?.index))
        : ipcRefused('lsp', 'lsp:addUserServer', NO_PROJECT, NO_PROJECT.errors[0], {
            scope: at?.scope ?? null
          })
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
      return file
        ? afterWrite(updateUserServer(file, id, input))
        : ipcRefused('lsp', 'lsp:updateUserServer', NO_PROJECT, NO_PROJECT.errors[0], {
            scope,
            id
          })
    }
  )

  handleIpc(
    'lsp:removeUserServer',
    async (_event, scope: LspUserServerScope, id: string): Promise<LspRemoveServerResult> => {
      const file = lspJsonFor(scope)
      if (!file) {
        return ipcRefused('lsp', 'lsp:removeUserServer', NO_PROJECT, NO_PROJECT.errors[0], {
          scope,
          id
        })
      }
      const result = afterWrite(removeUserServer(file, id))
      return result.ok
        ? { ok: true, entry: result.entry as unknown as LspUserServerInput, index: result.index }
        : result
    }
  )

  onIpcMessage('lsp:notify', (_event, notification: LspNotification) => {
    languageServerManager.notify(notification)
  })

  const applyDisabled = (): void =>
    languageServerManager.setDisabledServerIds(settingsService.get('editor.lsp.disabled'))
  applyDisabled()
  settingsService.onChange(applyDisabled)

  lspGetWindow = getWindow
  globalLspWatcher?.close()
  globalLspWatcher = watchLspJson(globalLspJsonPath())
  syncUserServerProjectRoot(getCurrentProjectPath())
}
