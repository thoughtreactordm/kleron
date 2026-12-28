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
import {
  registerBindingInvalidator,
  releaseChatAssignmentOnReview
} from './services/TaskWorktreeService'
import { invalidateBoundTaskCache } from './kleron-tools/conversation'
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
import {
  installMainDiagnostics,
  attachWindowDiagnostics,
  flushIpcFailureRepeats
} from './diagnostics/mainDiagnostics'
import { recordDiagnostic } from './diagnostics/record'
import { installWebContentsPolicy } from './window/webContentsPolicy'
import { registerDiagnosticsHandlers } from './ipc/diagnosticsHandlers'
import { registerBugReportHandlers } from './ipc/bugReportHandlers'
import { registerStorageHandlers } from './ipc/storageHandlers'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'

// The packaged build's userData, taken before the dev suffix below. The project claim registry
// lives here for both builds: a claim only guards anything if the dev build and the packaged one
// read the same file.
const claimRegistryDir = app.getPath('userData')

// Isolate dev builds into a separate userData directory so running electron-vite dev alongside a
// packaged instance doesn't cause Chromium profile lock contention.
if (is.dev) {
  app.setPath('userData', `${app.getPath('userData')}-dev`)
}

// One Kleron per userData, so a login start and a manual start never both run.
// Chromium strips switches such as --hidden from the argv `second-instance` receives, so the
// flag rides in additionalData.
if (!app.requestSingleInstanceLock({ hidden: process.argv.includes(HIDDEN_FLAG) })) {
  app.exit(0)
}
app.on('second-instance', (_event, _argv, _cwd, data) => {
  if ((data as { hidden?: boolean } | null)?.hidden) return
  if (app.isReady()) showMainWindow()
})

installMainDiagnostics()

// safeStorage's Linux backend is fixed at app-ready. Chromium only detects a keyring on
// GNOME-family and KDE desktops, so point everything else at the Secret Service (see
// linuxPasswordStore.ts). An explicit --password-store wins.
const passwordStore = linuxPasswordStoreOverride(process.platform, process.env)
const explicitPasswordStore = app.commandLine.hasSwitch('password-store')
if (passwordStore && !explicitPasswordStore) {
  app.commandLine.appendSwitch('password-store', passwordStore)
}
if (process.platform === 'linux') {
  recordDiagnostic({
    level: 'info',
    tag: 'secrets:backend',
    msg: 'linux password store selected',
    data: {
      passwordStore: explicitPasswordStore
        ? app.commandLine.getSwitchValue('password-store') || null
        : passwordStore,
      source: explicitPasswordStore ? 'switch' : passwordStore ? 'override' : 'chromium',
      desktop: process.env.XDG_CURRENT_DESKTOP ?? null
    }
  })
}

// Under Wayland Chromium floods stderr with "Frame latency is negative" on every animated frame,
// so its native logs stay at FATAL there.
const chromiumLogLevel = chromiumLogLevelOverride(process.platform, process.env)
if (
  chromiumLogLevel &&
  !app.commandLine.hasSwitch('log-level') &&
  app.commandLine.getSwitchValue('ozone-platform') !== 'x11'
) {
  app.commandLine.appendSwitch('log-level', chromiumLogLevel)
}

// Chromium locks its scheme registry at startup, so the privileged `kleron-artifact://` scheme
// must be declared here — before app-ready — even though its handler is installed further down.
registerArtifactScheme()

registerWidgetScheme()

registerBroadcastTarget(function* () {
  yield getMainWindow()
  for (const [, entry] of getPopoutWindows()) yield entry.win
})
registerGateRouteOpener((handler) => kleronMcpService.openGate(handler))
registerWidgetDelegateSessionOpener((opts) => kleronMcpService.issueWidgetDelegateSession(opts))
registerDelegateAgentLookup((conversationId) => agentSessionService.getAgent(conversationId))
registerReviewCheckoutRelease(releaseChatAssignmentOnReview)
registerBindingInvalidator(invalidateBoundTaskCache)
registerDefaultBoardStorageResolver(() => settingsService.get('kanban.defaultBoardStorage'))

const fileWatcherService = new FileWatcherService({
  appFocused: () => BrowserWindow.getFocusedWindow() !== null
})

app.on('browser-window-focus', () => fileWatcherService.catchUpGitPoll())
const fileOps = new FileOpsService({
  roots: getWorkspaceRoots,
  trashDir: path.join(app.getPath('userData'), 'explorer-trash'),
  trashItem: (abs) => shell.trashItem(abs)
})

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.kleron.app')

  installWebContentsPolicy()

  installWidgetDevLog()

  const screenshotDir = path.join(os.tmpdir(), 'kleron-screenshots')
  fs.rm(screenshotDir, { recursive: true, force: true }, () => {})

  const professorDir = path.join(app.getPath('userData'), 'professor')
  fs.rm(professorDir, { recursive: true, force: true }, () => {})

  SpeechService.sweepTempFiles()

  void kleronMcpService.sweepStaleConfigFiles()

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

  // safeStorage is async-only from Electron 46, and a Linux keyring can take seconds to answer, so
  // boot doesn't wait: secret readers await secretsReady(). Keys saved as plaintext before a
  // keyring was reachable then move to ciphertext.
  void initSecretsService().then(() => getSecretsService().encryptPlaintextSecrets())
  registerDecisionHandlers()
  registerDelegatorHandlers()
  registerOllamaHandlers()
  registerUsageHandlers()
  registerNotificationHandlers()

  dropRetiredFamiliarData()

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

  setBoardMirrorBaseDirResolver(() => path.join(app.getPath('userData'), 'board-mirrors'))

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

  registerHubDispatchHandlers()
  registerTerminalHandlers()
  registerFilesystemHandlers(fileOps)
  registerSearchHandlers()

  void fileOps.flushAll('orphaned')
  registerFormatterHandlers()
  registerLspHandlers(() => getMainWindow())
  registerPopoutHandlers()

  initProjectClaimRegistry(
    claimRegistryDir,
    () => {
      const win = getMainWindow()
      if (win && !win.isDestroyed()) {
        try {
          win.webContents.send('project:claims-changed')
        } catch (err) {
          recordDiagnostic({
            level: 'debug',
            tag: 'startup:quit',
            msg: 'notifying windows of claim changes failed',
            data: { error: err instanceof Error ? err.message : String(err) }
          })
        }
      }
    },
    is.dev ? 'dev' : 'packaged'
  )

  setupApplicationMenu()

  createWindow({ hidden: shouldStartHidden() })
  const mainWindow = getMainWindow()

  restoreLiveSpacesInMain(settingsService.get('startup.reopenLastProject') ?? true)

  installSquad()

  pruneRouteLog()

  refreshTray()

  app.on('activate', (_event, hasVisibleWindows) => {
    if (!hasVisibleWindows) showMainWindow()
  })

  // Release project claims before the OS ends the process. powerMonitor's 'shutdown' only fires on
  // Linux and macOS; on Windows the window's 'session-end' is the signal for shutdown, restart and
  // log-off.
  powerMonitor.on('shutdown', () => {
    releaseAllForThisProcess()
  })
  mainWindow?.on('session-end', () => {
    releaseAllForThisProcess()
  })
})

app.on('before-quit', () => {
  flushIpcFailureRepeats()
  // Release this instance's project claims first, so a crash later in teardown can't strand a lock
  // (a SIGKILL is covered by the PID-liveness prune instead).
  releaseAllForThisProcess()
  disposeSquad()
  // Ends every device stream and closes the listener (§4 kill switch path).
  void stopRemoteGateway('app quit')
  disposeProviderUsageService()

  closeAllPopoutWindows()

  getPreviewSessionManager()
    .stopAll()
    .catch((err) => {
      recordDiagnostic({
        level: 'debug',
        tag: 'startup:quit',
        msg: 'stopping preview sessions on quit failed',
        data: { error: err instanceof Error ? err.message : String(err) }
      })
    })

  // Before the databases close: kills running check trees (their own process groups would outlive
  // the app) and stops run records being written.
  checkRunner.shutdown()
  closeAllChatDatabases()
  closeRouteLogDatabase()
  fileWatcherService.stop()
  searchService.disposeAll()
  stopPmWatchers()

  void fileOps.flushAll('own')
  stopNoctaliaThemeSync()
  stopSystemAccentSync()
  settingsService.stopWatching()
  stopThemeWatchers()
  disposeLspWatchers()
  languageServerManager.shutdownAll()
  widgetBackendManager.stopAll('app-quit').catch((err) => {
    recordDiagnostic({
      level: 'debug',
      tag: 'startup:quit',
      msg: 'stopping widget backends on quit failed',
      data: { error: err instanceof Error ? err.message : String(err) }
    })
  })
  kleronMcpService.stopAll().catch((err) => {
    recordDiagnostic({
      level: 'debug',
      tag: 'startup:quit',
      msg: 'stopping MCP endpoints on quit failed',
      data: { error: err instanceof Error ? err.message : String(err) }
    })
  })
  for (const [id, term] of ptyRegistry) {
    try {
      term.kill()
    } catch (err) {
      recordDiagnostic({
        level: 'debug',
        tag: 'startup:quit',
        msg: 'killing a terminal on quit failed',
        data: { error: err instanceof Error ? err.message : String(err) }
      })
    }
    ptyRegistry.delete(id)
  }
})

// Stop agents at will-quit, not before-quit: there the user can still cancel the quit at the
// unapplied-changes prompt and keep working.
// The window-close handler normally does this first; this covers a quit whose window was already
// destroyed.
app.on('will-quit', () => {
  disposeAllMicroRecordings()
  agentSessionService.stopAll()
})

app.on('window-all-closed', () => {
  if (!isMac() && !familiarKeepsAppRunning()) {
    app.quit()
  }
})
