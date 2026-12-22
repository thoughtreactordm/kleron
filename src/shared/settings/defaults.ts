// ---------------------------------------------------------------------------
// Shared Settings Defaults — the authoritative default value for every key
// ---------------------------------------------------------------------------

import { DEFAULT_ARTIFACT_NETWORK_ALLOWLIST } from '../artifacts'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from '../delegate/commandAllowlist'
import { DEFAULT_ROUTING_PROFILE_ID, defaultRoutingProfiles } from '../delegate/route'
import { DEFAULT_KANBAN_CARD_PROPERTIES } from '../kanban'
import { DEFAULT_THEME_ID } from '../theme/themes'
import type { SettingsSchema } from './types'

/**
 * Allowed values for `appearance.uiScale` (CSS `zoom` on the root element).
 * The View menu's Zoom In / Out / Reset step through this ladder so keyboard
 * zoom and the settings dropdown always agree.
 */
export const UI_SCALE_STEPS: readonly number[] = [0.7, 0.8, 0.9, 1.0, 1.05, 1.1, 1.2, 1.3, 1.5]

/** Next ladder stop above / below `current`; clamps at the ends. */
export function stepUiScale(current: number, direction: 'in' | 'out'): number {
  const eps = 0.001
  if (direction === 'in') {
    return (
      UI_SCALE_STEPS.find((s) => s > current + eps) ?? UI_SCALE_STEPS[UI_SCALE_STEPS.length - 1]
    )
  }
  const lower = UI_SCALE_STEPS.filter((s) => s < current - eps)
  return lower.length > 0 ? lower[lower.length - 1] : UI_SCALE_STEPS[0]
}

export const SETTINGS_DEFAULTS: SettingsSchema = {
  // Startup
  'startup.reopenLastProject': true,

  // Onboarding
  'onboarding.completed': false,
  'onboarding.tourShown': false,

  // Experience mode
  'experience.mode': 'unset',

  // General
  'general.skipDeleteConfirm': false,
  'general.confirmBeforeCheckout': true,
  'general.minimalTopMenu': false,

  // Diagnostics
  'diagnostics.mode': 'auto',
  'diagnostics.consoleTee': true,

  // Bug reporting
  'bugReport.repo': 'thoughtreactordm/kleron',
  'bugReport.localRepoPath': '',
  'bugReport.showToastAction': true,

  // Editor
  'editor.fontFamily': 'Menlo, Courier New, monospace',
  'editor.fontSize': 14,
  'editor.syntaxPalette': 'ember',
  'editor.diffLayout': 'inline',
  'editor.reviewExternalChanges': true,
  'editor.wordWrap': 'off',
  'editor.lineNumbers': 'on',
  'editor.tabSize': 2,
  'editor.insertSpaces': true,
  'editor.fontLigatures': false,
  'editor.renderWhitespace': 'none',
  'editor.cursorBlinking': 'blink',
  'editor.guides.indentation': true,
  'editor.guides.indentationColors': false,
  'editor.folding': true,
  'editor.formatOnSave': false,
  'editor.formatOnPaste': false,
  'editor.formatter': 'prettier',
  'editor.autoSave': 'off',
  'editor.autoSaveDelay': 1000,
  'editor.externalCommand': '',
  'editor.externalArgs': '-g {file}:{line}',
  'editor.renderLineHighlight': 'line',
  'editor.lineHeight': 0,
  'editor.scrollBeyondLastLine': true,
  'editor.autoClosingPairs': true,
  'editor.matchBrackets': true,
  'editor.padding.top': 0,
  'editor.padding.bottom': 0,
  'editor.quickSuggestions': true,
  'editor.suggestOnTriggerCharacters': true,
  'editor.acceptSuggestionOnEnter': true,
  'editor.tabCompletion': false,
  'editor.wordBasedSuggestions': true,
  'editor.hover.enabled': true,
  'editor.hover.delay': 300,
  'editor.lsp.enabled': true,
  'editor.lsp.diagnostics': true,
  'editor.lsp.completions': true,
  'editor.lsp.hover': true,
  'editor.lsp.clickToDefinition': true,
  'editor.lsp.syncDelay': 250,
  'editor.lsp.disabled': [],

  // Terminal
  'terminal.fontFamily': 'Menlo, Courier New, monospace',
  'terminal.fontSize': 14,
  'terminal.defaultShell': 'auto',
  'terminal.cursorBlink': true,
  'terminal.cursorStyle': 'block',
  'terminal.scrollback': 5000,
  'terminal.copyOnSelect': false,
  'terminal.rightClickPaste': false,
  'terminal.shiftEnterNewline': true,
  'terminal.padding': 4,
  'terminal.gpuAcceleration': false,
  'terminal.defaultCwd': 'activeRepo',

  // Appearance
  'appearance.colorMode': 'dark',
  'theme.name': DEFAULT_THEME_ID,
  'theme.activeCustomId': null,
  'theme.colorSource': 'kleron',
  'theme.systemAccent': false,
  'theme.darkSurface': 'default',
  'theme.overrides': {},
  'theme.customCssEnabled': false,
  'theme.customCss': '',
  'appearance.terminalAnsiPalette': 'default',
  'appearance.uiScale': 1.0, // one of UI_SCALE_STEPS
  // All off is the flat look Kleron ships with by default (spec-themes-2 TH5).
  'appearance.polish.depth': false,
  'appearance.polish.sheen': false,
  'appearance.polish.glass': false,
  'appearance.polish.glassCanvas': true,
  'appearance.polish.glassCanvasOpacity': 70,
  'appearance.hubBackdrop': 'halftone',

  // Explorer
  'explorer.hideIgnoredFiles': false,
  'explorer.search.maxResults': 2000,
  'explorer.deleteUndoSeconds': 8,

  // Preview / Browser
  'preview.captureScreenshots': false,
  'preview.autoStartOnProjectOpen': false,
  'preview.defaultCwd': 'activeRepo',
  'preview.defaultZoom': 1,
  'browser.insightsDefaultDock': 'bottom',
  'browser.maxWarmTabs': 4,
  'browser.microRecordingFps': 10,
  'browser.microRecordingMaxSeconds': 10,

  // Context Cards
  'contextCards.maxPinned': 5,
  'contextCards.autoDismissOnSend': true,

  // Media Panel (rich controls — WS9-8)
  'media.waveformResolution': 96,
  'media.defaultPlaybackSpeed': 1,

  // History Panel (commit graph — WS19-17)
  'git.history.scope': 'all',
  'git.history.maxCommits': 500,

  // Shortcuts
  shortcuts: {},

  // Layout
  'hub.columnExpanded': true,
  'hub.rightColumnExpanded': true,
  'hub.stripOpen': false,
  'hub.warmSpaces': 3,

  'layout.activePreset': 'Orchestration',
  'layout.defaultMode': 'chat' as const,
  'layout.customLayouts': {} as Record<string, object>,
  'layout.editorCustomLayouts': {} as Record<string, object>,
  'layout.popoutBounds': {} as Record<
    string,
    { x: number; y: number; width: number; height: number }
  >,
  'layout.allowEditorMode': true,
  'workspace.chatToEditKeepChat': false,
  'workspace.editToChatFocusLatest': true,
  'layout.edgeAutoHide': false,

  // Panels — availability
  'panels.enabled.editor': true,
  'panels.enabled.terminal': true,
  'panels.enabled.git': true,
  'panels.enabled.preview': true,
  'panels.enabled.agents': true,
  'panels.enabled.insights': true,
  'panels.enabled.media': true,
  'panels.enabled.wellbeing': true,
  'panels.enabled.widget': true,

  // Workspaces
  'workspaces.enabled': true,

  // Chat — fallback model when no composer selection is saved. If its CLI is
  // absent on a machine, runtime fallbacks (`pickFallbackBrand` and the
  // composer picker) select an available installed provider instead.
  'chat.defaultModel': 'claude-sonnet',
  'chat.defaultCwd': 'activeRepo',
  'chat.autoTitleRemote': true,
  'chat.hud.providerUsage': true,
  'chat.hud.bottomBarUsage': true,
  'chat.compaction.driftWarningCount': 3,
  'chat.compaction.httpEnabled': true,
  'chat.compaction.httpTriggerRatio': 0.78,
  'chat.compaction.httpKeepToolTurns': 4,
  'usage.readLogin.claude': true,
  'usage.readLogin.codex': true,
  'usage.readLogin.antigravity': true,
  'chat.maxConversations': 50,
  'chat.messageWindowSize': 50,
  'chat.warnOnAgentSwitch': true,
  'chat.claudeStreamInput': true,
  'chat.claudeStreamReplies': true,
  'chat.claudeSessionIdleTimeoutMinutes': 30,
  'chat.permissionMode': 'default',
  'chat.lastComposerSelection': { agentId: '', effort: '' },
  'chat.verbosityMode': 'default',
  'chat.density': 'cozy',
  'chat.queue.autoSend': true,
  'chat.subagents.expandByDefault': false,
  'chat.tools.autoExpandMode': 'active-only',
  'chat.tools.maxVisibleCalls': 4,
  'chat.rolodex.enabled': true,
  'chat.rolodex.marks.user': 'medium',
  'chat.rolodex.marks.reply': 'small',
  'chat.rolodex.marks.tools': 'off',
  'chat.rolodex.marks.error': 'large',
  'chat.rolodex.marks.plan': 'medium',
  'chat.rolodex.marks.question': 'medium',
  'chat.rolodex.marks.diff': 'small',
  'chat.rolodex.marks.artifact': 'small',
  'chat.rolodex.marks.image': 'off',
  'chat.allowMultipleChats': true,
  'chat.showGroupIconOnTabs': true,
  'chat.showSpinOffActions': true,
  'chat.allowFafo': true,
  'chat.showEffortPicker': true,
  'chat.effortCeiling': 'unlimited',
  'chat.allowAutoPermission': true,

  // Chat — Artifacts
  'artifacts.enabled': true,
  'artifacts.networkAllowlist': [...DEFAULT_ARTIFACT_NETWORK_ALLOWLIST],
  'artifacts.refineExecutor': 'local-agent',
  'artifacts.refineAgent': '',
  'artifacts.codexCloudEnvId': '',

  // Chat — Speech (TTS/STT)
  'chat.speech.enabled': false,
  'chat.speech.tts.enabled': false,
  'chat.speech.tts.provider': 'piper',
  'chat.speech.tts.voice': '',
  'chat.speech.tts.rate': 1.0,
  'chat.speech.stt.enabled': false,
  'chat.speech.stt.provider': 'whisper',
  'chat.speech.stt.language': 'auto',
  'chat.speech.stt.model': 'base',
  'chat.speech.stt.binaryPath': '',
  'chat.speech.stt.modelPath': '',

  // Agents — Kleron MCP bridge
  'agents.mcp.enabled': true,
  'agents.mcp.interactionTimeoutMinutes': 30,
  'agents.mcp.interactionAckSeconds': 45,
  'agents.mcp.strictClaudeConfig': false,
  'agents.mcp.alwaysAllow': [],
  'agents.planFlow.enabled': true,
  'agents.showBackgroundTasks': true,
  'agents.memoryLimit': 'auto',
  'agents.tableColumns': {},
  'agents.httpAgentic.temperature': 0.3,
  'agents.delegator.enabled': false,
  'agents.delegator.defaultDelegate': '',
  'agents.delegator.assertiveness': 'insist',
  'agents.delegator.playbookWikiDoc': '',
  'agents.delegator.allowBash': false,
  'agents.delegator.commandAllowlist': [...DEFAULT_DELEGATE_COMMAND_ALLOWLIST],
  'agents.delegator.timeoutMinutes': 30,
  'agents.delegator.idleTimeoutSeconds': 300,
  'agents.delegator.maxIterations': 10,
  'agents.delegator.onStop': 'cancel-all',
  'agents.delegator.router.enabled': false,
  'agents.delegator.router.profiles': defaultRoutingProfiles(),
  'agents.delegator.router.activeProfile': DEFAULT_ROUTING_PROFILE_ID,
  'agents.delegator.router.sessionBudgetUsd': 0,
  'agents.delegator.router.dailyBudgetUsd': 0,
  'agents.delegator.router.exposePreviewTool': false,
  'agents.preview.control': true,
  'agents.preview.allowEvaluate': false,
  'agents.preview.allowInput': false,

  // Agents — Codex
  'chat.codexMultiTurn': true,
  'chat.codexSandbox': false,
  'chat.cursorSandbox': false,

  // Project Management — Kanban
  'kanban.enabled': true,
  'kanban.autoInitBoard': false,
  'kanban.showTriageSection': true,
  'kanban.confirmCardDelete': true,
  'kanban.autoDoneOnMerge': true,
  'kanban.moveToInProgressOnKickoff': true,
  'kanban.cardProperties': { ...DEFAULT_KANBAN_CARD_PROPERTIES },
  'kanban.hiddenColumns': [],
  'kanban.collapsedColumns': [],
  'kanban.boardGroupBy': 'none',
  'kanban.listGroupBy': 'status',
  'kanban.viewMode': 'board',
  'kanban.inspectorMode': 'bottom',
  'kanban.inspectorBottomSize': 42,
  'kanban.inspectorBodySplitSize': 66,
  'kanban.suggestChecks': true,
  'kanban.checksSuggestionDismissed': [],
  'kanban.defaultBoardStorage': 'exclude',
  'kanban.localBoardBannerDismissed': [],

  // Prose panel
  'prose.rails.navigator': true,
  'prose.rails.toc': true,
  'prose.openIn': 'prose',
  'prose.autosave': true,
  'prose.autosaveDelayMs': 1000,
  'prose.navigator.showAssets': false,
  'prose.ai.enabled': true,

  // Project Management — Wiki
  'wiki.enabled': true,
  'wiki.autoCreateVault': false,
  'wiki.kickoffLinkExpansionLimit': 8192,
  'wiki.defaultMode': 'read',
  'wiki.showToc': true,
  'wiki.showMeta': false,
  'wiki.showBacklinks': true,

  // Project Management — Workstreams
  'workstreams.enabled': false,
  'workstreams.typeName': 'Workstream',
  'workstreams.typeInitial': '',
  'workstreams.numberingModel': 'alpha',
  'workstreams.forceAssignment': false,
  'workstreams.allowProjectOverride': true,
  'workstreams.streamsCollapsed': [],

  // Project Management — External Trackers
  'trackers.enabled': true,
  'trackers.jira.baseUrl': '',
  'trackers.jira.authMode': 'cloud',
  'trackers.jira.email': '',
  'trackers.jira.token': '',
  'trackers.github.token': '',
  'trackers.linear.apiKey': '',

  // Project Management — Archive (.arch/ soft-delete)
  'archive.wiki': true,
  'archive.kanban': true,

  // Dependencies / feature gating
  'dependencies.gatingEnabled': true,

  // Model picker preferences
  'models.favorites': [],
  'models.recent': [],
  'models.brandOrder': [],
  'models.hiddenBrands': [],

  // AI / Local Models
  'ollama.baseUrl': 'http://localhost:11434',
  'ollama.model': 'gemma3:4b',
  'ollama.models': {},
  'ollama.numCtx': 16384,
  'ollama.keepAlive': 'default',
  'ollama.modelProfiles': {},

  // Remote HTTP-agentic providers
  'openrouter.apiKey': '',
  'anthropic.apiKey': '',
  'openrouter.baseUrl': 'https://openrouter.ai/api/v1',
  'openrouter.referer': '',
  'openrouter.title': 'Kleron',
  'vercelGateway.apiKey': '',
  'vercelGateway.baseUrl': 'https://ai-gateway.vercel.sh/v1',
  'typesafe.apiKey': '',
  'antigravity.enabled': false,
  'antigravity.turnTimeoutMs': 120_000,
  'antigravity.suspendTimeoutDuringTools': true,
  'antigravity.taskLogMaxMb': 10,
  'antigravity.apiAuth': 'google',
  'antigravity.geminiApiKey': '',
  'kiro.turnTimeoutMs': 120_000,
  'kiro.idleTimeoutMinutes': 30,
  'muse.turnTimeoutMs': 120_000,
  'muse.suspendTimeoutDuringTools': true,
  'muse.idleTimeoutMinutes': 30,
  'secrets.allowPlaintextFallback': false,

  // Decision service
  'decision.transports': ['vercel-gateway', 'typesafe', 'openrouter'],
  'decision.model': 'jev-latest',
  'decision.timeoutMs': 1500,

  // Wellbeing
  'wellbeing.enabled': false,
  'wellbeing.hydration.enabled': false,
  'wellbeing.hydration.intervalMinutes': 30,
  'wellbeing.hydration.brutalMode': false,
  'wellbeing.posture.enabled': false,
  'wellbeing.posture.intervalMinutes': 30,
  'wellbeing.posture.brutalMode': false,
  'wellbeing.getUp.enabled': false,
  'wellbeing.getUp.intervalMinutes': 60,
  'wellbeing.getUp.brutalMode': false,
  'wellbeing.extremeUsage.enabled': false,
  'wellbeing.extremeUsage.maxHours': 8,
  'wellbeing.extremeUsage.brutalMode': false,
  'wellbeing.dynamicTimers': {},

  // Notifications
  'notifications.toastPosition': 'bottom-right',
  'notifications.os.enabled': true,
  'notifications.os.when': 'unfocused',
  'notifications.os.attention': true,
  'notifications.os.turnComplete': true,
  'notifications.os.turnError': true,
  'notifications.os.familiar': true,
  'notifications.os.wellbeing': true,
  'notifications.ntfy.enabled': false,
  'notifications.ntfy.when': 'away',
  'notifications.ntfy.attention': true,
  'notifications.ntfy.turnComplete': true,
  'notifications.ntfy.turnError': true,
  'notifications.ntfy.familiar': true,
  'notifications.ntfy.wellbeing': false,
  'notifications.ntfy.server': '',
  'notifications.ntfy.topic': '',
  'notifications.ntfy.token': '',

  // Insights
  'insights.defaultTab': 'console',

  // Widgets
  'widgets.enabled': {},
  'widgets.devMode': false,
  'widgets.allowBackends': true,
  'widgets.delegateMaxTier': 'cheap',

  // Familiar
  'familiar.enabled': false,
  'familiar.squad.maxDomains': 10,
  'familiar.squad.maxConcurrent': 2,
  'familiar.squad.allowanceUsdPerWeek': 5,
  'familiar.squad.quotaReserve': 0.8,
  'familiar.squad.maxTries': 3,
  'familiar.squad.routingConfidence': 0.67,
  'familiar.squad.threadTokenBudget': 30000,
  'familiar.squad.queueWhilePaused': false,
  'familiar.avatarGaze': true,
  'familiar.squad.defaultAgent': 'claude-sonnet',
  'familiar.squad.defaultEffort': 'medium',
  'familiar.squad.smartRouting': true,
  // U32: only "needs you" pings unless you switch the rest on.
  'familiar.notify.needsYou': true,
  'familiar.notify.brief': false,
  'familiar.notify.done': false,
  'familiar.notify.stuck': false,
  'familiar.closeToTray': true,
  'familiar.startAtLogin': false,
  'familiar.keepAwake': true,
  'familiar.connector.enabled': false,
  'familiar.connector.provider': 'discord',
  'familiar.connector.answerAsks': true,
  'familiar.connector.discord.token': '',
  'storage.historyRetentionDays': 90,

  // Kleron Remote — off by default; it exposes agent control over the network
  'remote.enabled': false,
  'remote.port': 47821,
  'remote.pinTailnetUser': true
}
