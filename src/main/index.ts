import { app, shell, BrowserWindow, ipcMain, dialog, Menu, Tray, nativeImage } from 'electron'
import { menuSchema } from '@shared/menuSchema'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import { store } from './store'
import { registerStoreHandlers } from './ipc/storeHandlers'
import { registerGitHandlers } from './ipc/gitHandlers'
import { registerSettingsHandlers } from './ipc/settingsHandlers'
import { registerOllamaHandlers } from './ipc/ollamaHandlers'
import { registerPiHandlers } from './ipc/piHandlers'
import { registerWorktreeHandlers } from './ipc/worktreeHandlers'
import { registerSlashCommandHandlers } from './ipc/slashCommandHandlers'
import { registerBuilderPreviewHandlers } from './ipc/builderPreviewIpc'
import { registerBuilderInspectorHandlers } from './ipc/builderInspectorIpc'
import { registerBuilderInsightsHandlers } from './ipc/builderInsightsIpc'
import { registerEditorOpenExternalHandlers } from './ipc/editorOpenExternalIpc'
import { registerWidgetHandlers } from './ipc/widgetHandlers'
import { registerChatDbHandlers } from './ipc/chatDbHandlers'
import { initInsightsBridge } from './builder/InsightsBridge'
import { getPreviewSessionManager } from './builder/PreviewSessionManager'
import { settingsService } from './services/SettingsService'
import { closeAllChatDatabases, closeChatDatabase } from './services/ChatDatabase'
import { streamParserService } from './services/StreamParserService'
import { ptyRegistry } from './services/ptyRegistry'
import { getShellSpawnConfig, listAvailableShells } from './services/shells'
import { initGit, clearGit } from './git/gitService'
import { spawn as cpSpawn } from 'child_process'
import pty, { type IPty } from 'node-pty'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let currentProjectPath: string | null = null
let fsWatcher: fs.FSWatcher | null = null
let gitHeadWatcher: fs.FSWatcher | null = null
let gitIndexWatcher: fs.FSWatcher | null = null
const nodeRequire = createRequire(__filename)

function isReadableDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function resolveTerminalCwd(
  requestedCwd: string | undefined,
  allowFallback: boolean
): {
  cwd: string
  warning?: string
} {
  if (requestedCwd && isReadableDirectory(requestedCwd)) {
    return { cwd: requestedCwd }
  }

  if (!allowFallback) {
    return { cwd: requestedCwd || process.cwd() }
  }

  const fallbackCandidates = [currentProjectPath, os.homedir(), process.cwd()].filter(
    (candidate): candidate is string => !!candidate
  )
  const fallback = fallbackCandidates.find((candidate) => isReadableDirectory(candidate))

  if (fallback) {
    const warning = requestedCwd
      ? `\u001b[33mTerminal cwd not found: ${requestedCwd}\r\nOpening in: ${fallback}\u001b[0m\r\n`
      : undefined
    return { cwd: fallback, warning }
  }

  return { cwd: process.cwd() }
}

function buildTerminalEnv(
  shellPath: string,
  extraEnv?: Record<string, string>
): Record<string, string> {
  const env: Record<string, string> = {}

  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') {
      env[key] = value
    }
  }

  for (const [key, value] of Object.entries(extraEnv ?? {})) {
    if (typeof value === 'string') {
      env[key] = value
    }
  }

  env.TERM = 'xterm-256color'
  env.COLORTERM = env.COLORTERM || 'truecolor'
  env.SHELL = shellPath

  if (process.platform !== 'win32') {
    env.PATH = env.PATH || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
  }

  return env
}

function resolveNodePtyPackageRoot(): string | null {
  try {
    return path.resolve(path.dirname(nodeRequire.resolve('node-pty')), '..')
  } catch {
    return null
  }
}

function resolveNodePtyNativeDir(packageRoot: string): string | null {
  const relativeCandidates = [
    'build/Release',
    'build/Debug',
    path.join('prebuilds', `${process.platform}-${process.arch}`),
    path.join('lib', 'build', 'Release'),
    path.join('lib', 'build', 'Debug'),
    path.join('lib', 'prebuilds', `${process.platform}-${process.arch}`)
  ]

  return (
    relativeCandidates
      .map((relativePath) => path.join(packageRoot, relativePath))
      .find((candidate) => fs.existsSync(path.join(candidate, 'pty.node'))) ?? null
  )
}

function ensureNodePtySpawnHelper(): string | null {
  if (process.platform !== 'darwin') return null

  const packageRoot = resolveNodePtyPackageRoot()
  if (!packageRoot) return 'Unable to resolve node-pty package root.'

  const nativeDir = resolveNodePtyNativeDir(packageRoot)
  if (!nativeDir) return `Unable to locate node-pty native pty.node under ${packageRoot}.`

  const helperPath = path.join(nativeDir, 'spawn-helper')
  if (!fs.existsSync(helperPath)) {
    const prebuildHelper = path.join(
      packageRoot,
      'prebuilds',
      `${process.platform}-${process.arch}`,
      'spawn-helper'
    )
    if (fs.existsSync(prebuildHelper)) {
      try {
        fs.mkdirSync(nativeDir, { recursive: true })
        fs.copyFileSync(prebuildHelper, helperPath)
      } catch (err) {
        return `Unable to copy node-pty spawn-helper from ${prebuildHelper} to ${helperPath}: ${
          err instanceof Error ? err.message : String(err)
        }`
      }
    }
  }

  if (!fs.existsSync(helperPath)) {
    return `node-pty spawn-helper is missing at ${helperPath}.`
  }

  try {
    fs.chmodSync(helperPath, 0o755)
  } catch (err) {
    return `Unable to mark node-pty spawn-helper executable at ${helperPath}: ${
      err instanceof Error ? err.message : String(err)
    }`
  }

  return null
}

function getNodePtySpawnHelperStatus(): string | null {
  if (process.platform !== 'darwin') return null

  const packageRoot = resolveNodePtyPackageRoot()
  if (!packageRoot) return 'node-pty helper: package root unresolved'

  const nativeDir = resolveNodePtyNativeDir(packageRoot)
  if (!nativeDir) return `node-pty helper: native dir unresolved under ${packageRoot}`

  const helperPath = path.join(nativeDir, 'spawn-helper')
  try {
    const stat = fs.statSync(helperPath)
    return `node-pty helper: ${helperPath} mode=${(stat.mode & 0o777).toString(8)}`
  } catch (err) {
    return `node-pty helper: ${helperPath} unavailable (${
      err instanceof Error ? err.message : String(err)
    })`
  }
}

function spawnPtyWithFallback(
  shellPath: string,
  args: string[],
  opts: { cwd: string; env: Record<string, string>; command?: string }
): IPty {
  const helperWarning = ensureNodePtySpawnHelper()
  if (helperWarning) {
    throw new Error(helperWarning)
  }

  try {
    return pty.spawn(shellPath, args, {
      name: 'xterm-256color',
      cols: 80,
      rows: 30,
      cwd: opts.cwd,
      env: opts.env
    })
  } catch (err) {
    if (opts.command || process.platform === 'win32' || args.length === 0) {
      throw err
    }

    console.warn(
      `[terminal:spawn] Retrying interactive PTY without shell args after failure: ${
        err instanceof Error ? err.message : String(err)
      }`
    )

    return pty.spawn(shellPath, [], {
      name: 'xterm-256color',
      cols: 80,
      rows: 30,
      cwd: opts.cwd,
      env: opts.env
    })
  }
}

function teardownGitWatchers(): void {
  gitHeadWatcher?.close()
  gitHeadWatcher = null
  gitIndexWatcher?.close()
  gitIndexWatcher = null
}

function setupGitWatchers(projectPath: string): void {
  teardownGitWatchers()
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  function onGitFileChange(): void {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      mainWindow?.webContents.send('git:changed')
    }, 150)
  }

  const headPath = path.join(projectPath, '.git', 'HEAD')
  const indexPath = path.join(projectPath, '.git', 'index')

  try {
    if (fs.existsSync(headPath)) {
      gitHeadWatcher = fs.watch(headPath, onGitFileChange)
    }
  } catch {
    // Not a git repo or watch not supported — silently skip
  }
  try {
    if (fs.existsSync(indexPath)) {
      gitIndexWatcher = fs.watch(indexPath, onGitFileChange)
    }
  } catch {
    // Not a git repo or watch not supported — silently skip
  }
}

// PTY registry now lives in src/main/services/ptyRegistry.ts so other
// main-process services (e.g. PreviewSessionManager) can register their own
// PTYs in the same map and inherit the global cleanup loops.

/**
 * Validate that a resolved path is within the current project root.
 * Throws if no project is open or the path escapes the project directory.
 */
function assertWithinProject(filePath: string): string {
  if (!currentProjectPath) throw new Error('No project is open')
  const root = path.resolve(currentProjectPath)
  const resolved = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(root, filePath)
  if (!resolved.startsWith(root + path.sep) && resolved !== root) {
    throw new Error('Path is outside the project directory')
  }
  return resolved
}

function kbdsToAccelerator(kbds: string[]): string {
  return kbds
    .map((k) => {
      if (k === 'ctrl') return 'CommandOrControl'
      if (k === 'shift') return 'Shift'
      if (k === 'alt') return 'Alt'
      return k.length === 1 ? k.toUpperCase() : k
    })
    .join('+')
}

function setupApplicationMenu(): void {
  if (process.platform !== 'darwin') return

  const macAppMenu: Electron.MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      { role: 'about' },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' }
    ]
  }

  const schemaMenus: Electron.MenuItemConstructorOptions[] = menuSchema.map((group) => ({
    label: group.label,
    submenu: group.sections.flatMap((section, i, arr) => [
      ...section
        .filter((item) => !item.dynamic) // skip items that need renderer runtime state
        .map(
          (item): Electron.MenuItemConstructorOptions => ({
            label: item.label,
            accelerator: item.kbds ? kbdsToAccelerator(item.kbds) : undefined,
            enabled: !item.disabled,
            click: () => mainWindow?.webContents.send('menu:execute', item.action)
          })
        ),
      ...(i < arr.length - 1
        ? ([{ type: 'separator' }] as Electron.MenuItemConstructorOptions[])
        : [])
    ])
  }))

  Menu.setApplicationMenu(Menu.buildFromTemplate([macAppMenu, ...schemaMenus]))
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    show: false,
    title: 'allUrBase',
    titleBarStyle: 'hidden',
    // titleBarOverlay is Windows/Linux only — macOS uses traffic lights via titleBarStyle
    ...(process.platform !== 'darwin' && {
      titleBarOverlay: {
        color: '#1c1917', // ~stone-900 (matches UHeader bg-default/75 backdrop-blur over stone-950)
        symbolColor: '#a3a3a3', // stone-400
        height: 34 // matches --ui-header-height: 2.2rem in main.css
      }
    }),
    autoHideMenuBar: true,
    ...(process.platform !== 'darwin' ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    if (process.platform !== 'darwin') {
      mainWindow?.setIcon(nativeImage.createFromPath(icon))
    }
    mainWindow?.show()
  })

  mainWindow.on('close', () => {
    // Stop all preview sessions FIRST. disposeView follows the strict
    // detach → removeChildView → close ordering from WS-A §Lifecycle
    // invariants. An attached CDP debugger can keep the main process alive
    // past window close, causing Electron to hang — stopAll() ensures every
    // session's debugger is detached and its WebContentsView is closed.
    // stopAll() is async but all its operations are synchronous in practice,
    // so the cleanup completes inline before the handler returns.
    getPreviewSessionManager()
      .stopAll()
      .catch(() => {})

    for (const term of Array.from(ptyRegistry.values())) {
      try {
        term.kill()
      } catch {
        // already dead — ignore
      }
    }
    ptyRegistry.clear()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    try {
      const parsed = new URL(details.url)
      if (
        parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'mailto:'
      ) {
        shell.openExternal(details.url)
      }
    } catch {
      // Malformed URL — ignore
    }
    return { action: 'deny' }
  })

  // Intercept Ctrl+W before Chromium's built-in "close window" behavior fires.
  // Without this, pressing Ctrl+W hard-closes the BrowserWindow mid-PTY-session,
  // causing a crash dialog. Instead we forward it to the renderer as a close-tab action.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown') {
      if (input.key.toLowerCase() === 'w' && input.control && !input.alt && !input.meta) {
        event.preventDefault()
        mainWindow?.webContents.send('shortcut:close-tab')
      }

      if (input.key === 'F12') {
        mainWindow?.webContents.toggleDevTools()
      }
    }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.allurbase.app')

  // Clean up screenshot temp files from previous sessions
  const screenshotDir = path.join(os.tmpdir(), 'allurbase-screenshots')
  fs.rm(screenshotDir, { recursive: true, force: true }, () => {})

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // IPC test
  ipcMain.on('ping', () => console.log('pong'))

  ipcMain.on('platform:windowsBuild', (event) => {
    event.returnValue =
      process.platform === 'win32' ? Number(os.release().split('.').pop()) || 0 : 0
  })

  ipcMain.handle('window:setTitle', (_event, title: string) => {
    if (mainWindow) mainWindow.setTitle(title)
  })

  ipcMain.handle('window:setTitleBarOverlay', (_event, color: string, symbolColor?: string) => {
    if (mainWindow && process.platform !== 'darwin') {
      mainWindow.setTitleBarOverlay(symbolColor ? { color, symbolColor } : { color })
    }
  })

  registerStoreHandlers()
  registerGitHandlers()
  registerWorktreeHandlers()

  // Initialize SettingsService before window creation
  settingsService.migrateFromStore(
    (key) => store.get(key as never),
    (key) => store.delete(key as never)
  )
  settingsService.load()
  settingsService.watchFile()
  registerSettingsHandlers(() => mainWindow)
  registerOllamaHandlers()
  registerPiHandlers()
  registerSlashCommandHandlers()
  registerBuilderPreviewHandlers(() => mainWindow)
  registerBuilderInspectorHandlers(() => mainWindow)
  initInsightsBridge(() => mainWindow)
  registerBuilderInsightsHandlers()
  registerEditorOpenExternalHandlers()
  registerWidgetHandlers()
  registerChatDbHandlers(() => currentProjectPath)

  ipcMain.handle('project:getStartupProject', () => currentProjectPath)

  ipcMain.handle('project:setPath', async (_event, pathOrNull: string | null) => {
    if (pathOrNull) {
      let resolved: string
      try {
        resolved = fs.realpathSync(path.resolve(pathOrNull))
      } catch {
        throw new Error('Invalid project path: cannot resolve')
      }
      try {
        if (!fs.statSync(resolved).isDirectory()) throw new Error()
      } catch {
        throw new Error('Invalid project path: not a directory')
      }
      const home = path.resolve(app.getPath('home'))
      if (resolved === path.parse(resolved).root || resolved === home) {
        throw new Error('Cannot use a filesystem root or home directory as project path')
      }
      if (!resolved.startsWith(home + path.sep)) {
        throw new Error('Project path must be within the user home directory')
      }
      const entries = fs.readdirSync(resolved)
      if (entries.length > 50_000) {
        throw new Error('Directory has too many entries (limit: 50,000)')
      }
    }

    // Close chat database and stop preview sessions for the old project before switching
    if (currentProjectPath && currentProjectPath !== pathOrNull) {
      closeChatDatabase(currentProjectPath)
      await getPreviewSessionManager()
        .stopByProjectRoot(currentProjectPath)
        .catch(() => {})
    }
    currentProjectPath = pathOrNull
    if (pathOrNull) {
      initGit(pathOrNull)
    } else {
      clearGit()
    }
    if (fsWatcher) {
      fsWatcher.close()
      fsWatcher = null
    }
    teardownGitWatchers()
    if (pathOrNull) {
      const pendingDirs = new Set<string>()
      let debounceTimer: ReturnType<typeof setTimeout> | null = null
      fsWatcher = fs.watch(pathOrNull, { recursive: true }, (_eventType, filename) => {
        if (!filename || !mainWindow) return
        if (filename === '.git' || filename.startsWith('.git/') || filename.startsWith('.git\\'))
          return
        pendingDirs.add(path.dirname(path.join(pathOrNull, filename)))
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => {
          for (const dir of pendingDirs) {
            mainWindow?.webContents.send('fs:changed', { dir })
          }
          pendingDirs.clear()
          debounceTimer = null
        }, 150)
      })
      setupGitWatchers(pathOrNull)
    }
  })

  ipcMain.handle('dialog:openFolder', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: 'Open Project Folder'
    })
    if (result.canceled || result.filePaths.length === 0) return null
    currentProjectPath = result.filePaths[0]
    initGit(currentProjectPath)

    // Start file watcher for the opened project
    if (fsWatcher) {
      fsWatcher.close()
      fsWatcher = null
    }
    teardownGitWatchers()
    const pendingDirs = new Set<string>()
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    fsWatcher = fs.watch(currentProjectPath, { recursive: true }, (_eventType, filename) => {
      if (!filename || !mainWindow) return
      if (filename === '.git' || filename.startsWith('.git/') || filename.startsWith('.git\\'))
        return
      pendingDirs.add(path.dirname(path.join(currentProjectPath!, filename)))
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        for (const dir of pendingDirs) {
          mainWindow?.webContents.send('fs:changed', { dir })
        }
        pendingDirs.clear()
        debounceTimer = null
      }, 150)
    })
    setupGitWatchers(currentProjectPath)

    return result.filePaths[0]
  })

  // -----------------------------------------------------------------------
  // Terminal IPC handlers
  // -----------------------------------------------------------------------

  ipcMain.handle('terminal:listShells', () => listAvailableShells())

  ipcMain.handle(
    'terminal:spawn',
    (
      _event,
      opts: {
        id: string
        shell?: string
        command?: string
        stdinData?: string
        cwd?: string
        env?: Record<string, string>
        agentId?: string
        agentBrand?: string
        headless?: boolean
      }
    ) => {
      const shellConfig = getShellSpawnConfig(opts.shell, opts.command)
      const shell = shellConfig.shell.path
      const spawnArgs = shellConfig.args
      const { cwd, warning: cwdWarning } = resolveTerminalCwd(
        opts.cwd,
        !opts.agentId && !opts.command
      )
      const env = buildTerminalEnv(shell, opts.env)

      // Headless agent mode: bypass PTY entirely to avoid ConPTY character
      // duplication on Windows. Use child_process.spawn for clean stdout.
      if (opts.headless && opts.agentId) {
        console.log(
          `[terminal:spawn] Headless mode — using child_process for agentId="${opts.agentId}" tabId="${opts.id}"`
        )
        streamParserService.attach(opts.id, opts.agentId, opts.agentBrand)

        const hasStdin = !!opts.stdinData
        const proc = cpSpawn(shell, spawnArgs, {
          cwd,
          env,
          stdio: [hasStdin ? 'pipe' : 'ignore', 'pipe', 'pipe']
        })

        // Pipe prompt data to stdin — avoids shell escaping issues with
        // multi-turn conversation history containing markdown and code
        if (hasStdin && proc.stdin) {
          proc.stdin.write(opts.stdinData!, 'utf-8', () => {
            proc.stdin!.end()
          })
        }

        // Store a minimal interface compatible with ptyRegistry for kill/input
        const pseudoPty = {
          pid: proc.pid,
          kill: (): void => {
            proc.kill()
          },
          write: (): void => {},
          resize: (): void => {},
          onData: (): { dispose: () => void } => ({ dispose: () => {} }),
          onExit: (): { dispose: () => void } => ({ dispose: () => {} })
        }
        ptyRegistry.set(opts.id, pseudoPty as unknown as IPty)

        proc.stdout?.on('data', (chunk: Buffer) => {
          const data = chunk.toString('utf-8')
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('terminal:data', { id: opts.id, data })
          }
          streamParserService.feed(opts.id, data)
        })

        proc.stderr?.on('data', (chunk: Buffer) => {
          const data = chunk.toString('utf-8')
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('terminal:data', { id: opts.id, data })
          }
        })

        proc.on('exit', (code) => {
          ptyRegistry.delete(opts.id)
          streamParserService.detach(opts.id)
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('terminal:exit', { id: opts.id, exitCode: code ?? 0 })
          }
        })

        return opts.id
      }

      // Interactive / confirm-mode: use PTY for terminal emulation
      let term: IPty
      try {
        term = spawnPtyWithFallback(shell, spawnArgs, {
          cwd,
          env,
          command: opts.command
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        const helperStatus = getNodePtySpawnHelperStatus()
        const detailedMessage = helperStatus ? `${message}\n${helperStatus}` : message
        console.error(
          `[terminal:spawn] Failed for tabId="${opts.id}" shell="${shell}" cwd="${cwd}": ${detailedMessage}`
        )
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('terminal:data', {
            id: opts.id,
            data: `\u001b[31mFailed to open terminal.\u001b[0m\r\nShell: ${shell}\r\nCwd: ${cwd}\r\n${detailedMessage.replace(/\n/g, '\r\n')}\r\n`
          })
          mainWindow.webContents.send('terminal:exit', { id: opts.id, exitCode: 1 })
        }
        return opts.id
      }

      ptyRegistry.set(opts.id, term)
      if (cwdWarning && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('terminal:data', { id: opts.id, data: cwdWarning })
      }

      // Attach stream parser for confirm-mode agent terminals (best-effort)
      if (opts.agentId) {
        console.log(
          `[terminal:spawn] PTY mode — attaching StreamParser for agentId="${opts.agentId}" tabId="${opts.id}"`
        )
        streamParserService.attach(opts.id, opts.agentId, opts.agentBrand)
      }

      term.onData((data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('terminal:data', { id: opts.id, data })

          // Detect Claude remote-control session URL
          const rcMatch = data.match(/https:\/\/claude\.ai\/code\/[A-Za-z0-9/_-]+/)
          if (rcMatch) {
            mainWindow.webContents.send('terminal:remote-control-url', {
              id: opts.id,
              url: rcMatch[0]
            })
          }
        }
        if (opts.agentId) {
          streamParserService.feed(opts.id, data)
        }
      })

      term.onExit(({ exitCode }) => {
        ptyRegistry.delete(opts.id)
        if (opts.agentId) {
          streamParserService.detach(opts.id)
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('terminal:exit', { id: opts.id, exitCode })
        }
      })

      return opts.id
    }
  )

  ipcMain.on('terminal:input', (_event, payload: { id: string; data: string }) => {
    const term = ptyRegistry.get(payload.id)
    if (term) term.write(payload.data)
  })

  ipcMain.on('terminal:resize', (_event, payload: { id: string; cols: number; rows: number }) => {
    const term = ptyRegistry.get(payload.id)
    if (term) {
      try {
        term.resize(payload.cols, payload.rows)
      } catch {
        // Resize can throw if process already exited — safe to ignore
      }
    }
  })

  ipcMain.handle('terminal:kill', (_event, payload: { id: string }) => {
    const term = ptyRegistry.get(payload.id)
    if (term) {
      term.kill()
      ptyRegistry.delete(payload.id)
    }
  })

  ipcMain.handle('fs:readDirectory', async (_event, dirPath: string) => {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true })
    return entries
      .map((e) => ({
        name: e.name,
        path: path.join(dirPath, e.name),
        type: (e.isDirectory() ? 'directory' : 'file') as 'directory' | 'file',
        ext: e.isFile() ? path.extname(e.name).slice(1) || undefined : undefined,
        children: undefined
      }))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
        return a.name.localeCompare(b.name)
      })
  })

  ipcMain.handle('fs:listAllFiles', async (_e, rootDir: string) => {
    // Prefer git ls-files — it respects .gitignore automatically
    try {
      const { execFile } = await import('child_process')
      const { promisify } = await import('util')
      const execFileAsync = promisify(execFile)
      const { stdout } = await execFileAsync(
        'git',
        ['ls-files', '--cached', '--others', '--exclude-standard'],
        { cwd: rootDir, maxBuffer: 10 * 1024 * 1024 }
      )
      const files = stdout.split('\n').filter(Boolean)
      if (files.length > 0) return files
    } catch {
      // Not a git repo or git not available — fall through to manual walk
    }

    // Fallback: manual walk with common build/tool dirs excluded
    const IGNORE_DIRS = new Set([
      'node_modules',
      'dist',
      'out',
      'build',
      '.cache',
      '.turbo',
      '__pycache__',
      '.venv',
      'venv',
      'target',
      '.gradle',
      'vendor',
      'coverage',
      '.nyc_output',
      '.parcel-cache',
      '.next',
      '.nuxt',
      '.svelte-kit',
      'storybook-static',
      '.expo',
      '.angular'
    ])
    const results: string[] = []
    async function walk(dir: string): Promise<void> {
      let entries: fs.Dirent[]
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.') || IGNORE_DIRS.has(entry.name)) continue
        const fullPath = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(fullPath)
        } else if (entry.isFile()) {
          results.push(path.relative(rootDir, fullPath).replace(/\\/g, '/'))
        }
      }
    }
    await walk(rootDir)
    return results
  })

  // -----------------------------------------------------------------------
  // File IPC handlers (WS-2)
  // -----------------------------------------------------------------------

  ipcMain.handle('fs:readFile', (_event, filePath: string) => {
    const resolved = assertWithinProject(filePath)
    return fs.readFileSync(resolved, 'utf-8')
  })

  ipcMain.handle('fs:writeFile', (_event, filePath: string, content: string) => {
    const resolved = assertWithinProject(filePath)
    fs.mkdirSync(path.dirname(resolved), { recursive: true })
    fs.writeFileSync(resolved, content, 'utf-8')
  })

  ipcMain.handle('screenshot:saveTempFile', (_event, dataUri: string) => {
    const match = dataUri.match(/^data:image\/(\w+);base64,(.+)$/)
    if (!match) throw new Error('Invalid data URI')
    const ext = match[1]
    const buffer = Buffer.from(match[2], 'base64')
    const dir = path.join(os.tmpdir(), 'allurbase-screenshots')
    fs.mkdirSync(dir, { recursive: true })
    const filePath = path.join(dir, `${crypto.randomUUID()}.${ext}`)
    fs.writeFileSync(filePath, buffer)
    return filePath
  })

  ipcMain.handle('fs:ensureDir', (_event, dirPath: string) => {
    const resolved = assertWithinProject(dirPath)
    fs.mkdirSync(resolved, { recursive: true })
  })

  ipcMain.handle('fs:exists', (_event, filePath: string) => {
    const resolved = assertWithinProject(filePath)
    return fs.existsSync(resolved)
  })

  ipcMain.handle('fs:deleteFile', (_event, filePath: string) => {
    const resolved = assertWithinProject(filePath)
    fs.rmSync(resolved, { recursive: false })
  })

  ipcMain.handle('fs:deleteDir', (_event, dirPath: string) => {
    const resolved = assertWithinProject(dirPath)
    fs.rmSync(resolved, { recursive: true })
  })

  ipcMain.handle(
    'fs:createFile',
    (_event, { dirPath, name }: { dirPath: string; name: string }) => {
      const resolved = assertWithinProject(path.join(dirPath, name))
      fs.mkdirSync(path.dirname(resolved), { recursive: true })
      fs.writeFileSync(resolved, '', 'utf-8')
      return resolved
    }
  )

  ipcMain.handle('fs:createDir', (_event, { dirPath, name }: { dirPath: string; name: string }) => {
    const resolved = assertWithinProject(path.join(dirPath, name))
    fs.mkdirSync(resolved, { recursive: true })
    return resolved
  })

  ipcMain.handle(
    'fs:rename',
    (_event, { oldPath, newPath }: { oldPath: string; newPath: string }) => {
      const resolvedOld = assertWithinProject(oldPath)
      const resolvedNew = assertWithinProject(newPath)
      fs.renameSync(resolvedOld, resolvedNew)
    }
  )

  ipcMain.handle('fs:duplicate', (_event, { filepath }: { filepath: string }) => {
    const resolved = assertWithinProject(filepath)
    const ext = path.extname(resolved)
    const base = path.basename(resolved, ext)
    const dir = path.dirname(resolved)
    let suffix = 1
    let newPath: string
    do {
      newPath = path.join(dir, `${base}_${String(suffix).padStart(3, '0')}${ext}`)
      suffix++
    } while (fs.existsSync(newPath))
    fs.copyFileSync(resolved, newPath)
    return newPath
  })

  // -----------------------------------------------------------------------
  // Formatter config IPC
  // -----------------------------------------------------------------------

  ipcMain.handle('formatter:resolveConfig', async () => {
    if (!currentProjectPath) return { prettier: null, biome: null }

    const result: {
      prettier: Record<string, unknown> | null
      biome: Record<string, unknown> | null
    } = {
      prettier: null,
      biome: null
    }

    // Try reading Prettier config (.prettierrc, .prettierrc.json, .prettierrc.yaml, .prettierrc.yml)
    const prettierNames = ['.prettierrc', '.prettierrc.json', '.prettierrc.yaml', '.prettierrc.yml']
    for (const name of prettierNames) {
      const configPath = path.join(currentProjectPath, name)
      try {
        const raw = fs.readFileSync(configPath, 'utf-8')
        if (name.endsWith('.yaml') || name.endsWith('.yml')) {
          // Simple YAML key: value parsing for common Prettier options
          const parsed: Record<string, unknown> = {}
          for (const line of raw.split('\n')) {
            const match = line.match(/^(\w+):\s*(.+)$/)
            if (match) {
              const [, key, val] = match
              const trimmed = val.trim()
              if (trimmed === 'true') parsed[key] = true
              else if (trimmed === 'false') parsed[key] = false
              else if (/^\d+$/.test(trimmed)) parsed[key] = Number(trimmed)
              else parsed[key] = trimmed
            }
          }
          result.prettier = parsed
        } else {
          result.prettier = JSON.parse(raw)
        }
        break
      } catch {
        // File doesn't exist or parse error — try next
      }
    }

    // Try reading Biome config (biome.json, biome.jsonc)
    const biomeNames = ['biome.json', 'biome.jsonc']
    for (const name of biomeNames) {
      const configPath = path.join(currentProjectPath, name)
      try {
        const raw = fs.readFileSync(configPath, 'utf-8')
        // Strip single-line comments for .jsonc
        const cleaned = raw.replace(/\/\/.*$/gm, '')
        result.biome = JSON.parse(cleaned)
        break
      } catch {
        // File doesn't exist or parse error — try next
      }
    }

    return result
  })

  // Biome formatting IPC — runs WASM in a worker thread to avoid blocking main
  const { Worker: NodeWorker } = nodeRequire('worker_threads') as typeof import('worker_threads')

  let biomeWorker: import('worker_threads').Worker | null = null
  let biomeInitialized = false
  let biomeRequestId = 0
  const biomePending = new Map<
    number,
    { resolve: (v: any) => void; timer: ReturnType<typeof setTimeout> }
  >()

  const BIOME_WORKER_CODE = `
    const { parentPort, workerData } = require('worker_threads');
    const path = require('path');
    const fs = require('fs');

    let workspace = null;
    let projectKey = null;

    parentPort.on('message', (msg) => {
      if (msg.type === 'init') {
        try {
          const wasm = require(workerData.wasmModulePath);
          wasm.main();
          workspace = new wasm.Workspace();
          const result = workspace.openProject({
            path: msg.projectPath || '.',
            openUninitialized: true
          });
          projectKey = result.projectKey;
          workspace.updateSettings({
            projectKey,
            configuration: {
              formatter: { indentStyle: 'space', indentWidth: 2, lineWidth: 100 },
              html: { experimentalFullSupportEnabled: true }
            },
            workspaceDirectory: msg.projectPath || './'
          });

          const biomeNames = ['biome.json', 'biome.jsonc'];
          for (const name of biomeNames) {
            const configPath = path.join(msg.projectPath || '.', name);
            try {
              const raw = fs.readFileSync(configPath, 'utf-8');
              const cleaned = raw.replace(/\\/\\/.*$/gm, '');
              const config = JSON.parse(cleaned);
              workspace.updateSettings({
                projectKey,
                configuration: config,
                workspaceDirectory: msg.projectPath || './'
              });
              break;
            } catch {}
          }

          parentPort.postMessage({ id: msg.id, ok: true });
        } catch (err) {
          parentPort.postMessage({ id: msg.id, ok: false, error: err.message || String(err) });
        }
      } else if (msg.type === 'format') {
        try {
          if (!workspace) {
            parentPort.postMessage({ id: msg.id, ok: false, error: 'Biome not initialized' });
            return;
          }
          const filePath = msg.filePath || ('biome_format_' + Date.now() + msg.ext);
          workspace.openFile({
            projectKey,
            path: filePath,
            content: { type: 'fromClient', content: msg.source, version: 0 }
          });
          try {
            const result = workspace.formatFile({ projectKey, path: filePath });
            parentPort.postMessage({ id: msg.id, ok: true, code: result.code });
          } finally {
            workspace.closeFile({ projectKey, path: filePath });
          }
        } catch (err) {
          parentPort.postMessage({ id: msg.id, ok: false, error: err.message || String(err) });
        }
      }
    });
  `

  function sendToBiomeWorker(
    msg: Record<string, unknown>,
    timeout = 10000
  ): Promise<{ ok: boolean; code?: string; error?: string }> {
    return new Promise((resolve) => {
      if (!biomeWorker) {
        biomeWorker = new NodeWorker(BIOME_WORKER_CODE, {
          eval: true,
          workerData: { wasmModulePath: nodeRequire.resolve('@biomejs/wasm-nodejs') }
        })
        biomeWorker.on(
          'message',
          (response: { id: number; ok: boolean; code?: string; error?: string }) => {
            const pending = biomePending.get(response.id)
            if (pending) {
              clearTimeout(pending.timer)
              biomePending.delete(response.id)
              pending.resolve(response)
            }
          }
        )
        biomeWorker.on('error', (err) => {
          console.error('[biome-worker] Worker error:', err)
          for (const p of biomePending.values()) {
            clearTimeout(p.timer)
            p.resolve({ ok: false, error: `Worker crashed: ${err.message}` })
          }
          biomePending.clear()
          biomeWorker = null
          biomeInitialized = false
        })
      }

      const id = ++biomeRequestId
      const timer = setTimeout(() => {
        biomePending.delete(id)
        resolve({ ok: false, error: 'Biome format timed out (10s)' })
      }, timeout)
      biomePending.set(id, { resolve, timer })
      biomeWorker.postMessage({ ...msg, id })
    })
  }

  const biomeExtMap: Record<string, string> = {
    typescript: '.ts',
    javascript: '.js',
    json: '.json',
    jsonc: '.jsonc',
    css: '.css',
    html: '.html',
    vue: '.vue'
  }

  ipcMain.handle(
    'formatter:biome-format',
    async (
      _event,
      {
        source,
        languageId,
        filePath: originalPath
      }: { source: string; languageId: string; filePath?: string }
    ): Promise<{ ok: true; code: string } | { ok: false; error: string }> => {
      if (!biomeInitialized) {
        const initResult = await sendToBiomeWorker({
          type: 'init',
          projectPath: currentProjectPath || '.'
        })
        if (!initResult.ok) {
          return { ok: false, error: initResult.error ?? 'Biome init failed' }
        }
        biomeInitialized = true
      }

      const realExt = originalPath ? path.extname(originalPath) : null
      const ext = realExt || biomeExtMap[languageId]
      if (!ext) return { ok: false, error: `Unsupported language: ${languageId}` }

      const filePath = originalPath ? path.basename(originalPath) : null

      return (await sendToBiomeWorker({
        type: 'format',
        source,
        filePath,
        ext
      })) as { ok: true; code: string } | { ok: false; error: string }
    }
  )

  // -----------------------------------------------------------------------
  // File watcher IPC (fs:watch / fs:changed)
  // -----------------------------------------------------------------------

  ipcMain.handle('fs:unwatch', () => {
    if (fsWatcher) {
      fsWatcher.close()
      fsWatcher = null
    }
  })

  // Startup: auto-reopen last project if enabled and path exists
  const activeProject = store.get('activeProject') as string | null
  const reopenLastProject = store.get('settings.reopenLastProject') ?? true
  if (reopenLastProject && activeProject) {
    try {
      if (fs.existsSync(activeProject)) {
        currentProjectPath = activeProject
        initGit(activeProject)
        const pendingDirs = new Set<string>()
        let debounceTimer: ReturnType<typeof setTimeout> | null = null
        fsWatcher = fs.watch(activeProject, { recursive: true }, (_eventType, filename) => {
          if (!filename || !mainWindow) return
          if (filename === '.git' || filename.startsWith('.git/') || filename.startsWith('.git\\'))
            return
          pendingDirs.add(path.dirname(path.join(activeProject, filename)))
          if (debounceTimer) clearTimeout(debounceTimer)
          debounceTimer = setTimeout(() => {
            for (const dir of pendingDirs) {
              mainWindow?.webContents.send('fs:changed', { dir })
            }
            pendingDirs.clear()
            debounceTimer = null
          }, 150)
        })
        setupGitWatchers(activeProject)
      } else {
        store.set('activeProject', null)
      }
    } catch {
      store.set('activeProject', null)
    }
  }

  setupApplicationMenu()
  createWindow()

  // Wire stream parser to the main window for IPC pushes
  if (mainWindow) {
    streamParserService.setWindow(mainWindow)
    // Inject the parent window into PreviewSessionManager — embedded
    // WebContentsViews mount into this window's contentView tree.
    getPreviewSessionManager().attachWindow(mainWindow)
  }

  if (process.platform !== 'darwin') {
    tray = new Tray(icon)
    tray.setToolTip('allUrBase')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Show', click: () => mainWindow?.show() },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() }
      ])
    )
    tray.on('double-click', () => mainWindow?.show())
  }

  // Startup project is now pulled by the renderer via project:getStartupProject
  // instead of pushed via did-finish-load, eliminating the race condition where
  // the renderer's IPC listener wasn't registered before the event fired.

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Kill all live PTY processes and file watcher before quitting
app.on('before-quit', () => {
  // Stop all preview sessions. Idempotent — safe to call even if
  // mainWindow.on('close') already ran stopAll(). The force-detach timeout
  // inside stopAll() ensures this never hangs past 500ms per session.
  getPreviewSessionManager()
    .stopAll()
    .catch(() => {})

  closeAllChatDatabases()
  fsWatcher?.close()
  fsWatcher = null
  teardownGitWatchers()
  settingsService.stopWatching()
  for (const [id, term] of ptyRegistry) {
    try {
      term.kill()
    } catch {
      // already dead — ignore
    }
    ptyRegistry.delete(id)
  }
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
