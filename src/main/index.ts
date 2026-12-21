// index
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

const claimRegistryDir = app.getPath('userData')

if (is.dev) {
  app.setPath('userData', `${app.getPath('userData')}-dev`)
}

if (!app.requestSingleInstanceLock({ hidden: process.argv.includes(HIDDEN_FLAG) })) {
  app.exit(0)
}
app.on('second-instance', (_event, _argv, _cwd, data) => {
  if ((data as { hidden?: boolean } | null)?.hidden) return
  if (app.isReady()) showMainWindow()
})

installMainDiagnostics()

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

const chromiumLogLevel = chromiumLogLevelOverride(process.platform, process.env)
if (
  chromiumLogLevel &&
  !app.commandLine.hasSwitch('log-level') &&
  app.commandLine.getSwitchValue('ozone-platform') !== 'x11'
) {
  app.commandLine.appendSwitch('log-level', chromiumLogLevel)
}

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

  powerMonitor.on('shutdown', () => {
    releaseAllForThisProcess()
  })
  mainWindow?.on('session-end', () => {
    releaseAllForThisProcess()
  })
})

app.on('before-quit', () => {
  flushIpcFailureRepeats()
  releaseAllForThisProcess()
  disposeSquad()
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

app.on('will-quit', () => {
  disposeAllMicroRecordings()
  agentSessionService.stopAll()
})

app.on('window-all-closed', () => {
  if (!isMac() && !familiarKeepsAppRunning()) {
    app.quit()
  }
})
