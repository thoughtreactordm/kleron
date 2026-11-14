import { app, powerMonitor, shell } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { store } from './store'
import { registerStoreHandlers } from './ipc/storeHandlers'
import { registerSpaceHandlers } from './ipc/spaceHandlers'
import { registerGitHandlers } from './ipc/gitHandlers'
import { registerSettingsHandlers } from './ipc/settingsHandlers'
import { registerSecretsHandlers } from './ipc/secretsHandlers'
import { registerDecisionHandlers } from './ipc/decisionHandlers'
import { registerNotificationHandlers } from './ipc/notificationHandlers'
import { registerDelegatorHandlers } from './ipc/delegatorHandlers'
import { registerOllamaHandlers } from './ipc/ollamaHandlers'
import { registerUsageHandlers } from './ipc/usageHandlers'
import { registerFamiliarHandlers } from './ipc/familiarHandlers'
import { disposeFamiliarHost, installFamiliarHost } from './familiar/familiarHostMain'
import { disposeProviderUsageService } from './services/usage/providerUsageHost'
import { registerHttpAgenticHandlers } from './ipc/httpAgenticHandlers'
import { registerAntigravityHandlers } from './ipc/antigravityHandlers'
import { registerKiroHandlers } from './ipc/kiroHandlers'
import { registerSpeechHandlers } from './ipc/speechHandlers'
import { SpeechService } from './services/speech/SpeechService'
import { registerCapabilityHandlers } from './ipc/capabilityHandlers'
import { registerMcpLibraryHandlers } from './ipc/mcpLibraryHandlers'
import { registerWorktreeHandlers } from './ipc/worktreeHandlers'
import { registerSlashCommandHandlers } from './ipc/slashCommandHandlers'
import { registerPreviewSessionHandlers } from './ipc/previewSessionIpc'
import { registerPreviewInspectorHandlers } from './ipc/previewInspectorIpc'
import { registerPreviewInsightsHandlers } from './ipc/previewInsightsIpc'
import { registerEditorOpenExternalHandlers } from './ipc/editorOpenExternalIpc'
import { registerWidgetHandlers } from './ipc/widgetHandlers'
import {
  registerWidgetScheme,
  registerWidgetProtocolHandler
} from './services/widgets/widgetProtocol'
import { registerWidgetCapabilityHandlers } from './services/widgets/widgetCapabilities'
import { registerChatDbHandlers } from './ipc/chatDbHandlers'
import { registerPreviewConfigHandlers } from './ipc/previewConfigHandlers'
import { registerClaudeStreamHandlers } from './ipc/claudeStreamIpc'
import { registerKleronMcpHandlers } from './ipc/kleronMcpHandlers'
import { kleronMcpService } from './services/KleronMcpService'
import { registerKanbanHandlers, maybeAutoInitKanban } from './ipc/kanbanHandlers'
import { registerTaskBindingHandlers } from './ipc/taskBindingHandlers'
import { pruneStaleBindings } from './services/TaskWorktreeService'
import { registerWikiHandlers, maybeAutoInitWiki } from './ipc/wikiHandlers'
import { registerProseHandlers } from './ipc/proseHandlers'
import { registerArtifactHandlers } from './ipc/artifactHandlers'
import {
  registerArtifactScheme,
  registerArtifactProtocolHandler
} from './services/artifacts/artifactProtocol'
import { registerWorkstreamHandlers } from './ipc/workstreamHandlers'
import { kanbanWatcher } from './services/KanbanWatcher'
import { workstreamWatcher } from './services/WorkstreamWatcher'
import { workstreamService } from './services/WorkstreamService'
import { wikiWatcher } from './services/WikiWatcher'
import { proseConfigService } from './services/ProseConfigService'
import { FileOpsService } from './services/fileOps'
import { registerWindowHandlers } from './ipc/windowHandlers'
import { registerProjectHandlers } from './ipc/projectHandlers'
import { registerFilesystemHandlers } from './ipc/filesystemHandlers'
import { registerSearchHandlers } from './ipc/searchHandlers'
import { registerTerminalHandlers } from './ipc/terminalHandlers'
import { registerFormatterHandlers } from './formatter/formatterHandlers'
import { registerLspHandlers, syncUserServerProjectRoot } from './ipc/lspHandlers'
import { initInsightsBridge } from './preview/InsightsBridge'
import { initPreviewReadback } from './preview/previewReadback'
import { getPreviewSessionManager } from './preview/PreviewSessionManager'
import { settingsService } from './services/SettingsService'
import { getSecretsService, initSecretsService } from './services/secretsHost'
import { linuxPasswordStoreOverride } from './services/linuxPasswordStore'
import { closeAllChatDatabases } from './services/ChatDatabase'
import { closeRouteLogDatabase, pruneRouteLog } from './services/delegate/routeLogDb'
import { FileWatcherService } from './services/FileWatcherService'
import { searchService } from './services/search/SearchService'
import { ptyRegistry } from './services/ptyRegistry'
import {
  getCurrentProjectPath,
  getWorkspaceRoots,
  restoreWorkspace,
  setCurrentProjectPath
} from './services/projectState'
import { persistCurrentWorkspace, restorableWorkspace } from './services/workspacePersistence'
import {
  initProjectClaimRegistry,
  claimProject,
  releaseAllForThisProcess
} from './services/ProjectClaimRegistry'
import { languageServerManager } from './services/LanguageServerService'
import {
  createWindow,
  getMainWindow,
  setupApplicationMenu,
  refreshTray,
  showMainWindow
} from './window/WindowManager'
import {
  familiarKeepsAppRunning,
  installFamiliarUptime,
  shouldStartHidden
} from './familiar/uptime'
import { HIDDEN_FLAG } from './platform'
import { registerCloseGuard } from './window/closeGuard'
import { installNoctaliaThemeSync, stopNoctaliaThemeSync } from './theme/noctalia'
import { installWindowThemeSync } from './window/windowTheme'
import { installAppZoomSync } from './window/appZoom'
import { registerPopoutHandlers, closeAllPopoutWindows } from './window/PopoutWindowManager'
import { installMainDiagnostics, attachWindowDiagnostics } from './diagnostics/mainDiagnostics'
import { installWebContentsPolicy } from './window/webContentsPolicy'
import { registerDiagnosticsHandlers } from './ipc/diagnosticsHandlers'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'

// Isolate dev builds into a separate userData directory so running electron-vite
// dev alongside a packaged instance doesn't cause Chromium profile lock contention.
if (is.dev) {
  app.setPath('userData', `${app.getPath('userData')}-dev`)
}

// One Kleron per userData (spec-familiar D10), so a login start and a manual
// start never both run. A second launch hands over to the first and exits.
// Dev and packaged builds have separate userData and still run side by side;
// §14.4's claim check covers that case. Chromium strips switches such as
// --hidden from the argv `second-instance` receives, so the flag rides in the
// lock's additionalData instead.
if (!app.requestSingleInstanceLock({ hidden: process.argv.includes(HIDDEN_FLAG) })) {
  app.exit(0)
}
app.on('second-instance', (_event, _argv, _cwd, data) => {
  // A second login start changes nothing; any other launch brings the window up.
  if ((data as { hidden?: boolean } | null)?.hidden) return
  if (app.isReady()) showMainWindow()
})

// Diagnostics log (userData/logs/diagnostics.jsonl): main console tee, process
// crash hooks, and later every window's console + renderer reports. Installed
// right after userData is final and before anything else can fail. Also
// resolves the `diagnostics.mode` / `diagnostics.consoleTee` settings against
// `app.isPackaged` (off by default once packaged) — settingsService.load()
// hasn't run yet this early (see its call further down, inside
// app.whenReady()), so installMainDiagnostics() loads it itself first. The
// packaged-build crash dialog (dialog.showErrorBox on uncaughtException)
// keeps working even when this resolves to "off".
installMainDiagnostics()

// safeStorage's Linux backend is fixed at app-ready. Chromium only detects a
// keyring on GNOME-family and KDE desktops, so point everything else at the
// Secret Service (see linuxPasswordStore.ts). An explicit --password-store wins.
const passwordStore = linuxPasswordStoreOverride(process.platform, process.env)
if (passwordStore && !app.commandLine.hasSwitch('password-store')) {
  app.commandLine.appendSwitch('password-store', passwordStore)
}

// Chromium locks its scheme registry at startup, so the privileged
// `kleron-artifact://` scheme must be declared here — before app-ready — even
// though its handler is installed further down.
registerArtifactScheme()
// External widgets load from the privileged `kleron-widget://` origin (WS3-3);
// its scheme must likewise be declared before app-ready.
registerWidgetScheme()

const fileWatcherService = new FileWatcherService()
const fileOps = new FileOpsService({
  roots: getWorkspaceRoots,
  trashDir: path.join(app.getPath('userData'), 'explorer-trash'),
  trashItem: (abs) => shell.trashItem(abs)
})

// PTY registry now lives in src/main/services/ptyRegistry.ts so other
// main-process services (e.g. PreviewSessionManager) can register their own
// PTYs in the same map and inherit the global cleanup loops.

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.kleron.app')

  // Default popup policy for every webContents and permission grants scoped to
  // Kleron's own windows (WS33-8). Before any window or view is created.
  installWebContentsPolicy()

  // Clean up screenshot temp files from previous sessions
  const screenshotDir = path.join(os.tmpdir(), 'kleron-screenshots')
  fs.rm(screenshotDir, { recursive: true, force: true }, () => {})

  // One-time cleanup of the removed Professor feature's orphaned global store
  // (userData/professor/professor.db). Best-effort; safe to run every launch.
  const professorDir = path.join(app.getPath('userData'), 'professor')
  fs.rm(professorDir, { recursive: true, force: true }, () => {})

  // Delegate route log (WS23-9): drop rows past the 90-day retention window.
  pruneRouteLog()

  // Clean up leftover speech (TTS/STT) temp audio from previous sessions
  SpeechService.sweepTempFiles()

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
    attachWindowDiagnostics(window)
  })

  registerWindowHandlers()
  registerDiagnosticsHandlers()

  registerStoreHandlers()
  registerSpaceHandlers()
  registerGitHandlers()
  registerWorktreeHandlers()
  registerCloseGuard(getMainWindow)

  // Initialize SettingsService before window creation
  settingsService.migrateFromStore(
    (key) => store.get(key),
    (key) => store.delete(key)
  )
  settingsService.load()
  settingsService.watchFile()
  installNoctaliaThemeSync()
  installWindowThemeSync()
  installAppZoomSync(() => getPreviewSessionManager().reapplyBounds())
  registerSettingsHandlers(() => getMainWindow())
  registerSecretsHandlers()
  // safeStorage is async-only from Electron 46: decrypt every secret into
  // SecretsService's cache before anything below can read one.
  await initSecretsService()
  // Keys saved as plaintext before a keyring was reachable move to ciphertext.
  void getSecretsService().encryptPlaintextSecrets()
  registerDecisionHandlers()
  registerDelegatorHandlers()
  registerOllamaHandlers()
  registerUsageHandlers()
  registerNotificationHandlers()
  registerFamiliarHandlers()
  // Familiar (WS31): starts its host now if `familiar.enabled`, then follows the flag.
  installFamiliarHost()
  // Close to tray, start hidden, tray items, login item and the quit prompt.
  installFamiliarUptime()
  registerHttpAgenticHandlers()
  registerAntigravityHandlers()
  registerKiroHandlers()
  registerSpeechHandlers()
  registerCapabilityHandlers()
  registerMcpLibraryHandlers()
  registerSlashCommandHandlers()
  registerPreviewSessionHandlers(() => getMainWindow())
  registerPreviewInspectorHandlers(() => getMainWindow())
  initInsightsBridge(() => getMainWindow())
  initPreviewReadback()
  registerPreviewInsightsHandlers()
  registerEditorOpenExternalHandlers()
  registerWidgetHandlers()
  registerWidgetProtocolHandler()
  registerWidgetCapabilityHandlers()
  registerChatDbHandlers(() => getCurrentProjectPath())
  registerPreviewConfigHandlers(
    () => getCurrentProjectPath(),
    () => getMainWindow()
  )
  registerClaudeStreamHandlers()
  registerKleronMcpHandlers()
  registerKanbanHandlers()
  registerTaskBindingHandlers(() => getCurrentProjectPath())
  registerWikiHandlers()
  registerProseHandlers()
  registerArtifactHandlers(() => getMainWindow())
  registerArtifactProtocolHandler()
  registerWorkstreamHandlers()
  // Resolve the effective workstream config from the live `workstreams.*`
  // settings (WorkstreamService stays settings-free; main owns the wiring).
  workstreamService.setGlobalConfigResolver(() => ({
    typeName: settingsService.get('workstreams.typeName'),
    typeInitial: settingsService.get('workstreams.typeInitial'),
    numberingModel: settingsService.get('workstreams.numberingModel'),
    forceAssignment: settingsService.get('workstreams.forceAssignment'),
    allowProjectOverride: settingsService.get('workstreams.allowProjectOverride')
  }))

  registerProjectHandlers(fileWatcherService)
  registerTerminalHandlers()
  registerFilesystemHandlers(fileWatcherService, fileOps)
  registerSearchHandlers()
  // Staged deletes left by a quit that didn't finish flushing, or a crash.
  void fileOps.flushAll('orphaned')
  registerFormatterHandlers()
  registerLspHandlers(() => getMainWindow())
  registerPopoutHandlers()

  // Cross-instance project claims — records which live instance owns which
  // project so a second launch never restores a project already open elsewhere.
  // The change callback nudges this instance's own renderer (e.g. the welcome
  // recents list) to re-query.
  initProjectClaimRegistry(app.getPath('userData'), () => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      try {
        win.webContents.send('project:claims-changed')
      } catch {
        // Window is tearing down (e.g. during quit) — nothing to notify.
      }
    }
  })

  // Startup: auto-reopen last project if enabled and path exists
  const activeProject = store.get('activeProject') as string | null
  // Read from settings.json — the old electron-store key was migrated there on
  // first launch and is no longer written, so reading it ignored the toggle.
  const reopenLastProject = settingsService.get('startup.reopenLastProject') ?? true
  if (reopenLastProject && activeProject) {
    try {
      if (!fs.existsSync(activeProject)) {
        store.set('activeProject', null)
      } else if (claimProject(activeProject)) {
        // Restore the persisted multi-folder workspace for this PM root if one
        // was saved (WS19-16), so added folders survive a reboot; otherwise open
        // the implicit single-folder workspace. restoreWorkspace claims the extra
        // folders (activeProject itself is already claimed just above).
        const persisted = restorableWorkspace(activeProject)
        if (persisted) {
          restoreWorkspace(activeProject, persisted, claimProject)
          persistCurrentWorkspace()
        } else {
          setCurrentProjectPath(activeProject)
        }
        // The LSP handlers registered above seeded a null project root (the
        // project wasn't set yet). Re-seed now so this project's lsp.json servers
        // load on launch, not only after an unrelated config edit.
        syncUserServerProjectRoot(activeProject)
        // getGit() resolves lazily through the active repo now (WS19-13) — the
        // workspace built above by setCurrentProjectPath is all it needs.
        // Single-folder startup is a one-root workspace; start() still takes the
        // full root list so multi-root reopen works unchanged (WS19-10).
        fileWatcherService.start(getWorkspaceRoots())
        kanbanWatcher.start(activeProject)
        workstreamWatcher.start(activeProject)
        wikiWatcher.start(activeProject)
        proseConfigService.start(activeProject)
        maybeAutoInitKanban()
        maybeAutoInitWiki()
        // Drop bindings whose worktree was deleted while the app was closed.
        void pruneStaleBindings(activeProject)
      } else {
        // Another live instance already owns this project — open to a fresh
        // (welcome) state instead of double-opening. Leave the persisted pointer
        // untouched: it's the global "last project", still valid for that other
        // instance and for the next cold start once it's free.
        console.log(
          '[claim] last project is open in another instance; starting fresh:',
          activeProject
        )
      }
    } catch {
      store.set('activeProject', null)
    }
  }

  setupApplicationMenu()
  // A login start boots with no window on screen; the host and tray start as usual.
  createWindow({ hidden: shouldStartHidden() })
  const mainWindow = getMainWindow()

  refreshTray()

  // Startup project is now pulled by the renderer via project:getStartupProject
  // instead of pushed via did-finish-load, eliminating the race condition where
  // the renderer's IPC listener wasn't registered before the event fired.

  app.on('activate', (_event, hasVisibleWindows) => {
    // On macOS, clicking the dock icon with no window on screen brings the main
    // window back: re-created if it was closed, shown if it is in the tray.
    if (!hasVisibleWindows) showMainWindow()
  })

  // Release project claims before the OS ends the process. powerMonitor's
  // 'shutdown' only fires on Linux and macOS; on Windows the window's
  // 'session-end' is the signal for shutdown, restart and log-off.
  powerMonitor.on('shutdown', () => {
    releaseAllForThisProcess()
  })
  mainWindow?.on('session-end', () => {
    releaseAllForThisProcess()
  })
})

// Kill all live PTY processes and file watcher before quitting
app.on('before-quit', () => {
  // Release this instance's project claims first, so a crash later in teardown
  // can't strand a lock (a SIGKILL is covered by the PID-liveness prune instead).
  releaseAllForThisProcess()
  disposeFamiliarHost()
  disposeProviderUsageService()

  closeAllPopoutWindows()

  // Stop all preview sessions. Idempotent — safe to call even if
  // mainWindow.on('close') already ran stopAll().
  getPreviewSessionManager()
    .stopAll()
    .catch(() => {})

  closeAllChatDatabases()
  closeRouteLogDatabase()
  fileWatcherService.stop()
  searchService.disposeAll()
  kanbanWatcher.stop()
  workstreamWatcher.stop()
  wikiWatcher.stop()
  proseConfigService.stop()
  // Best-effort: trashItem is async and quit won't wait. Whatever is left is
  // swept into the OS trash at next launch.
  void fileOps.flushAll('own')
  stopNoctaliaThemeSync()
  settingsService.stopWatching()
  languageServerManager.shutdownAll()
  kleronMcpService.stopAll().catch(() => {})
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
// explicitly with Cmd + Q. While Familiar keeps the app running it stays up in
// the tray (§5.9).
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !familiarKeepsAppRunning()) {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
