import { isMac } from '@shared/platform'
import { app, BrowserWindow, powerMonitor, shell } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { store } from './store'
import { registerStoreHandlers } from './ipc/storeHandlers'
import { findSpaceNameByPath, getSpaceEntry, registerSpaceHandlers } from './ipc/spaceHandlers'
import { registerGitHandlers } from './ipc/gitHandlers'
import { registerSettingsHandlers } from './ipc/settingsHandlers'
import { registerThemeHandlers, stopThemeWatchers } from './ipc/themeHandlers'
import { registerSecretsHandlers } from './ipc/secretsHandlers'
import { registerDecisionHandlers } from './ipc/decisionHandlers'
import { registerNotificationHandlers } from './ipc/notificationHandlers'
import { registerDelegatorHandlers } from './ipc/delegatorHandlers'
import { registerOllamaHandlers } from './ipc/ollamaHandlers'
import { registerUsageHandlers } from './ipc/usageHandlers'
import { dropRetiredFamiliarData } from './familiar/retiredData'
import { disposeSquad, installSquad } from './familiar/squad/squadMain'
import { disposeProviderUsageService } from './services/usage/providerUsageHost'
import { registerHttpAgenticHandlers } from './ipc/httpAgenticHandlers'
import { registerAntigravityHandlers } from './ipc/antigravityHandlers'
import { registerMuseHandlers } from './ipc/museHandlers'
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
import {
  registerPreviewRecordingHandlers,
  disposeAllMicroRecordings
} from './ipc/previewRecordingIpc'
import { registerEditorOpenExternalHandlers } from './ipc/editorOpenExternalIpc'
import { registerWidgetHandlers } from './ipc/widgetHandlers'
import {
  registerWidgetScheme,
  registerWidgetProtocolHandler
} from './services/widgets/widgetProtocol'
import { registerWidgetCapabilityHandlers } from './services/widgets/widgetCapabilities'
import { widgetBackendManager } from './services/widgets/WidgetBackendManager'
import { installProjectModelTap } from './services/projectModel/registry'
import { installWidgetDevLog } from './services/widgets/widgetDevLog'
import { registerChatDbHandlers } from './ipc/chatDbHandlers'
import { registerPreviewConfigHandlers } from './ipc/previewConfigHandlers'
import { registerClaudeStreamHandlers } from './ipc/claudeStreamIpc'
import { registerKleronMcpHandlers } from './ipc/kleronMcpHandlers'
import { registerRemoteHandlers } from './ipc/remoteHandlers'
import { initRemoteGateway, stopRemoteGateway } from './remote'
import { kleronMcpService } from './services/KleronMcpService'
import { agentSessionService } from './services/AgentSessionService'
import { registerBroadcastTarget } from './services/windowBroadcast'
import { registerGateRouteOpener } from './services/gateHook'
import {
  registerDelegateAgentLookup,
  registerWidgetDelegateSessionOpener
} from './services/delegate'
import { registerKanbanHandlers } from './ipc/kanbanHandlers'
import {
  registerDefaultBoardStorageResolver,
  registerReviewCheckoutRelease
} from './services/KanbanService'
import { releaseChatAssignmentOnReview } from './services/TaskWorktreeService'
import { registerTaskBindingHandlers } from './ipc/taskBindingHandlers'
import { registerWikiHandlers } from './ipc/wikiHandlers'
import { registerProseHandlers } from './ipc/proseHandlers'
import { registerArtifactHandlers } from './ipc/artifactHandlers'
import {
  registerArtifactScheme,
  registerArtifactProtocolHandler
} from './services/artifacts/artifactProtocol'
import { registerWorkstreamHandlers } from './ipc/workstreamHandlers'
import { registerTrackerHandlers } from './ipc/trackerHandlers'
import { stopPmWatchers } from './services/pmWatchers'
import { workstreamService } from './services/WorkstreamService'
import { setBoardMirrorBaseDirResolver } from './services/BoardBackupService'
import { FileOpsService } from './services/fileOps'
import { registerWindowHandlers } from './ipc/windowHandlers'
import { registerProjectHandlers } from './ipc/projectHandlers'
import { restoreLiveSpacesInMain } from './ipc/spaceLifecycle'
import { registerHubDispatchHandlers } from './ipc/hubDispatchHandlers'
import { registerFilesystemHandlers } from './ipc/filesystemHandlers'
import { registerSearchHandlers } from './ipc/searchHandlers'
import { registerTerminalHandlers } from './ipc/terminalHandlers'
import { registerFormatterHandlers } from './formatter/formatterHandlers'
import { disposeLspWatchers, registerLspHandlers } from './ipc/lspHandlers'
import { initInsightsBridge } from './preview/InsightsBridge'
import { initPreviewReadback } from './preview/previewReadback'
import { getPreviewSessionManager } from './preview/PreviewSessionManager'
import { settingsService } from './services/SettingsService'
import { getSecretsService, initSecretsService } from './services/secretsHost'
import { linuxPasswordStoreOverride } from './services/linuxPasswordStore'
import { chromiumLogLevelOverride } from './services/chromiumLogLevel'
import { closeAllChatDatabases } from './services/ChatDatabase'
import { checkRunner } from './services/checks'
import { closeRouteLogDatabase, pruneRouteLog } from './services/delegate/routeLogDb'
import { FileWatcherService } from './services/FileWatcherService'
import { searchService } from './services/search/SearchService'
import { ptyRegistry } from './services/ptyRegistry'
import { getCurrentProjectPath, getWorkspaceRoots, spaceIdForPmRoot } from './services/projectState'
import { initProjectClaimRegistry, releaseAllForThisProcess } from './services/ProjectClaimRegistry'
import { languageServerManager } from './services/LanguageServerManager'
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
import { installSystemAccentSync, stopSystemAccentSync } from './theme/systemAccent'
import { installWindowThemeSync } from './window/windowTheme'
import { installAppZoomSync } from './window/appZoom'
import {
  registerPopoutHandlers,
  closeAllPopoutWindows,
  getPopoutWindows
} from './window/PopoutWindowManager'
import { installMainDiagnostics, attachWindowDiagnostics } from './diagnostics/mainDiagnostics'
import { installWebContentsPolicy } from './window/webContentsPolicy'
import { registerDiagnosticsHandlers } from './ipc/diagnosticsHandlers'
import { registerBugReportHandlers } from './ipc/bugReportHandlers'
import { registerStorageHandlers } from './ipc/storageHandlers'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'

// The packaged build's userData, taken before the dev suffix below. The project
// claim registry lives here for both builds: a claim only guards anything if
// the dev build and the packaged one read the same file (H28).
const claimRegistryDir = app.getPath('userData')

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

// Under Wayland Chromium floods stderr with compositor timing errors ("Frame
// latency is negative") on every animated frame; keep its native logs to
// FATAL there (see chromiumLogLevel.ts). KLERON_CHROMIUM_LOGS=1, an explicit
// --log-level or a forced X11 backend leave Chromium's default.
const chromiumLogLevel = chromiumLogLevelOverride(process.platform, process.env)
if (
  chromiumLogLevel &&
  !app.commandLine.hasSwitch('log-level') &&
  app.commandLine.getSwitchValue('ozone-platform') !== 'x11'
) {
  app.commandLine.appendSwitch('log-level', chromiumLogLevel)
}

// Chromium locks its scheme registry at startup, so the privileged
// `kleron-artifact://` scheme must be declared here — before app-ready — even
// though its handler is installed further down.
registerArtifactScheme()
// External widgets load from the privileged `kleron-widget://` origin (WS3-3);
// its scheme must likewise be declared before app-ready.
registerWidgetScheme()

// Late-bound seams that would otherwise be runtime import cycles (WS47-2;
// `npm run lint` runs audit:cycles). Wired before any window or session exists.
registerBroadcastTarget(function* () {
  yield getMainWindow()
  for (const [, entry] of getPopoutWindows()) yield entry.win
})
registerGateRouteOpener((handler) => kleronMcpService.openGate(handler))
registerWidgetDelegateSessionOpener((opts) => kleronMcpService.issueWidgetDelegateSession(opts))
registerDelegateAgentLookup((conversationId) => agentSessionService.getAgent(conversationId))
registerReviewCheckoutRelease(releaseChatAssignmentOnReview)
registerDefaultBoardStorageResolver(() => settingsService.get('kanban.defaultBoardStorage'))

const fileWatcherService = new FileWatcherService({
  appFocused: () => BrowserWindow.getFocusedWindow() !== null
})
// Ticks the backup git poll skipped while the app sat behind another one.
app.on('browser-window-focus', () => fileWatcherService.catchUpGitPoll())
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
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.kleron.app')

  // Default popup policy for every webContents and permission grants scoped to
  // Kleron's own windows (WS33-8). Before any window or view is created.
  installWebContentsPolicy()
  // Widget dev mode's console capture (WS3-21): it hooks each webContents as it is created.
  installWidgetDevLog()

  // Clean up screenshot temp files from previous sessions
  const screenshotDir = path.join(os.tmpdir(), 'kleron-screenshots')
  fs.rm(screenshotDir, { recursive: true, force: true }, () => {})

  // One-time cleanup of the removed Professor feature's orphaned global store
  // (userData/professor/professor.db). Best-effort; safe to run every launch.
  const professorDir = path.join(app.getPath('userData'), 'professor')
  fs.rm(professorDir, { recursive: true, force: true }, () => {})

  // Clean up leftover speech (TTS/STT) temp audio from previous sessions
  SpeechService.sweepTempFiles()

  // Token-bearing MCP config files a crash left behind (WS38-4)
  void kleronMcpService.sweepStaleConfigFiles()

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
    attachWindowDiagnostics(window)
  })

  registerWindowHandlers()
  registerDiagnosticsHandlers()
  registerBugReportHandlers()

  registerStoreHandlers()
  registerSpaceHandlers()
  registerStorageHandlers()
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
  installSystemAccentSync()
  installWindowThemeSync()
  installAppZoomSync(() => getPreviewSessionManager().reapplyBounds())
  registerSettingsHandlers(() => getMainWindow())
  registerThemeHandlers(() => getMainWindow())
  registerSecretsHandlers()
  // safeStorage is async-only from Electron 46, and a Linux keyring can take
  // seconds to answer, so boot doesn't wait: secret readers await secretsReady()
  // (WS48-2). Keys saved as plaintext before a keyring was reachable then move
  // to ciphertext.
  void initSecretsService().then(() => getSecretsService().encryptPlaintextSecrets())
  registerDecisionHandlers()
  registerDelegatorHandlers()
  registerOllamaHandlers()
  registerUsageHandlers()
  registerNotificationHandlers()
  // The old Familiar (WS31) no longer starts; its data goes (WS37-15, U11).
  dropRetiredFamiliarData()
  // Close to tray, start hidden, tray items and the login item.
  installFamiliarUptime()
  registerHttpAgenticHandlers()
  registerAntigravityHandlers()
  registerMuseHandlers()
  registerKiroHandlers()
  registerSpeechHandlers()
  registerCapabilityHandlers()
  registerMcpLibraryHandlers()
  registerSlashCommandHandlers()
  registerPreviewSessionHandlers(() => getMainWindow())
  registerPreviewInspectorHandlers(() => getMainWindow())
  initInsightsBridge(() => getMainWindow())
  registerPreviewRecordingHandlers(() => getMainWindow())
  initPreviewReadback()
  registerPreviewInsightsHandlers()
  registerEditorOpenExternalHandlers()
  registerWidgetHandlers()
  registerWidgetProtocolHandler()
  registerWidgetCapabilityHandlers()
  registerChatDbHandlers()
  registerPreviewConfigHandlers(
    () => getCurrentProjectPath(),
    () => getMainWindow()
  )
  registerClaudeStreamHandlers()
  registerKleronMcpHandlers()
  registerRemoteHandlers()
  // Kleron Remote (spec-kleron-remote D12): off unless `remote.enabled` is on,
  // and it reconciles itself from settings, so this is the only call site.
  // Registered after the handlers above because a paired device reaches them.
  initRemoteGateway()
  registerKanbanHandlers()
  registerTaskBindingHandlers(() => getCurrentProjectPath())
  registerWikiHandlers()
  installProjectModelTap()
  registerProseHandlers()
  registerArtifactHandlers(() => getMainWindow())
  registerArtifactProtocolHandler()
  registerWorkstreamHandlers()
  registerTrackerHandlers()
  // Git-immune local board mirror under `<userData>/board-mirrors` so branch
  // checkouts / merges can never wipe locally-excluded boards or workstreams.
  setBoardMirrorBaseDirResolver(() => path.join(app.getPath('userData'), 'board-mirrors'))
  // Resolve the effective workstream config from the live `workstreams.*`
  // settings (WorkstreamService stays settings-free; main owns the wiring).
  workstreamService.setGlobalConfigResolver(() => ({
    typeName: settingsService.get('workstreams.typeName'),
    typeInitial: settingsService.get('workstreams.typeInitial'),
    numberingModel: settingsService.get('workstreams.numberingModel'),
    forceAssignment: settingsService.get('workstreams.forceAssignment'),
    allowProjectOverride: settingsService.get('workstreams.allowProjectOverride')
  }))
  workstreamService.setProjectNameResolver((pmRoot) => {
    const spaceId = spaceIdForPmRoot(pmRoot)
    if (spaceId) {
      const entry = getSpaceEntry(spaceId)
      if (entry?.name?.trim()) return entry.name
    }
    return findSpaceNameByPath(pmRoot)
  })

  registerProjectHandlers(fileWatcherService)
  // Hub chats dispatch into spaces through the main window (WS35-24).
  registerHubDispatchHandlers()
  registerTerminalHandlers()
  registerFilesystemHandlers(fileOps)
  registerSearchHandlers()
  // Staged deletes left by a quit that didn't finish flushing, or a crash.
  void fileOps.flushAll('orphaned')
  registerFormatterHandlers()
  registerLspHandlers(() => getMainWindow())
  registerPopoutHandlers()

  // Cross-instance project claims — records which live instance owns which
  // project, and which build it is, so a second launch never restores a
  // project already open elsewhere and a refusal can name the holder. The
  // change callback nudges this instance's own renderer to re-query.
  initProjectClaimRegistry(
    claimRegistryDir,
    () => {
      const win = getMainWindow()
      if (win && !win.isDestroyed()) {
        try {
          win.webContents.send('project:claims-changed')
        } catch {
          // Window is tearing down (e.g. during quit) — nothing to notify.
        }
      }
    },
    is.dev ? 'dev' : 'packaged'
  )

  setupApplicationMenu()
  // A login start boots with no window on screen; the host and tray start as usual.
  createWindow({ hidden: shouldStartHidden() })
  const mainWindow = getMainWindow()

  // Work the first paint doesn't need runs once the renderer is loading in its
  // own process (WS48-2). It stays in this tick, so every IPC handler below is
  // registered, and every restored space is open, before the renderer's first
  // invoke is handled.
  //
  // Bring back the spaces that were live at the last quit (WS35-18, H26) when
  // the setting allows it. Read from settings.json — the old electron-store
  // key was migrated there on first launch and is no longer written.
  restoreLiveSpacesInMain(settingsService.get('startup.reopenLastProject') ?? true)
  // Familiar squad (WS37): the roster and the job host, while `familiar.enabled`.
  // It starts once secrets are decrypted (the chat app token).
  installSquad()
  // Delegate route log (WS23-9): drop rows past storage.historyRetentionDays.
  pruneRouteLog()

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
  disposeSquad()
  // Ends every device stream and closes the listener (§4 kill switch path).
  void stopRemoteGateway('app quit')
  disposeProviderUsageService()

  closeAllPopoutWindows()

  // Stop all preview sessions. Idempotent — safe to call even if
  // mainWindow.on('close') already ran stopAll().
  getPreviewSessionManager()
    .stopAll()
    .catch(() => {
      // the app is quitting; sessions that fail to stop die with the process anyway
    })

  // Before the databases close: kills running check trees (their own process
  // groups would outlive the app) and stops run records being written.
  checkRunner.shutdown()
  closeAllChatDatabases()
  closeRouteLogDatabase()
  fileWatcherService.stop()
  searchService.disposeAll()
  stopPmWatchers()
  // Best-effort: trashItem is async and quit won't wait. Whatever is left is
  // swept into the OS trash at next launch.
  void fileOps.flushAll('own')
  stopNoctaliaThemeSync()
  stopSystemAccentSync()
  settingsService.stopWatching()
  stopThemeWatchers()
  disposeLspWatchers()
  languageServerManager.shutdownAll()
  widgetBackendManager.stopAll('app-quit').catch(() => {
    // the app is quitting; companion processes die with the app anyway
  })
  kleronMcpService.stopAll().catch(() => {
    // the app is quitting; MCP endpoints die with the process anyway
  })
  for (const [id, term] of ptyRegistry) {
    try {
      term.kill()
    } catch {
      // already dead — ignore
    }
    ptyRegistry.delete(id)
  }
})

// Backstop agent teardown at will-quit: by then every window has actually
// closed, so no close prompt can still cancel the quit. (Stopping sessions
// in before-quit instead would kill them even when the user cancels the
// unapplied-changes prompt and keeps working.) The window-close handler
// normally stops sessions first; this covers a quit whose window was
// already destroyed and never ran that handler. Idempotent: stopped
// sessions are gone from the registries.
app.on('will-quit', () => {
  disposeAllMicroRecordings()
  agentSessionService.stopAll()
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q. While Familiar keeps the app running it stays up in
// the tray (§5.9).
app.on('window-all-closed', () => {
  if (!isMac() && !familiarKeepsAppRunning()) {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
