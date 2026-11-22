// ---------------------------------------------------------------------------
// Shared Settings Defaults — the authoritative default value for every key
// ---------------------------------------------------------------------------

import { DEFAULT_ARTIFACT_NETWORK_ALLOWLIST } from '../artifacts'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from '../delegate/commandAllowlist'
import { DEFAULT_ROUTING_PROFILE_ID, defaultRoutingProfiles } from '../delegate/route'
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
  'theme.colorSource': 'kleron',
  'theme.darkSurface': 'default',
  'theme.overrides': {},
  'appearance.terminalAnsiPalette': 'default',
  'appearance.uiScale': 1.0, // one of UI_SCALE_STEPS

  // Explorer
  'explorer.hideIgnoredFiles': false,
  'explorer.search.maxResults': 2000,
  'explorer.deleteUndoSeconds': 8,

  // Preview
  'preview.captureScreenshots': false,
  'preview.autoStartOnProjectOpen': false,
  'preview.defaultCwd': 'activeRepo',
  'preview.defaultZoom': 1,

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

  // Chat
  'chat.defaultModel': 'claude-sonnet',
  'chat.defaultCwd': 'activeRepo',
  'chat.freshMode': false,
  'chat.hud.providerUsage': true,
  'chat.hud.bottomBarUsage': true,
  'chat.maxConversations': 50,
  'chat.messageWindowSize': 50,
  'chat.warnOnAgentSwitch': true,
  'chat.claudeStreamInput': true,
  'chat.claudeStreamReplies': true,
  'chat.claudeSessionIdleTimeoutMinutes': 30,
  'chat.permissionMode': 'default',
  'chat.lastComposerSelection': { agentId: '', effort: '' },
  'chat.densityMode': 'default',
  'chat.queue.autoSend': true,
  'chat.subagents.expandByDefault': false,
  'chat.tools.autoExpandMode': 'active-only',
  'chat.tools.maxVisibleCalls': 4,
  'chat.allowMultipleChats': true,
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
  'agents.tableColumns': {},
  'agents.httpAgentic.temperature': 0.3,
  'agents.delegator.enabled': false,
  'agents.delegator.defaultDelegate': '',
  'agents.delegator.assertiveness': 'insist',
  'agents.delegator.allowBash': false,
  'agents.delegator.commandAllowlist': [...DEFAULT_DELEGATE_COMMAND_ALLOWLIST],
  'agents.delegator.timeoutMinutes': 30,
  'agents.delegator.idleTimeoutSeconds': 300,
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

  // Project Management — Kanban
  'kanban.enabled': true,
  'kanban.autoInitBoard': false,
  'kanban.showTriageSection': true,
  'kanban.triageAutoOpen': false,
  'kanban.confirmCardDelete': true,
  'kanban.autoDoneOnMerge': true,
  'kanban.moveToInProgressOnKickoff': true,
  'kanban.cardDensity': 'comfortable',
  'kanban.hiddenColumns': [],
  'kanban.viewMode': 'board',
  'kanban.sidePanelWidth': 380,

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
  'workstreams.typeInitial': 'W',
  'workstreams.numberingModel': 'alpha',
  'workstreams.forceAssignment': false,
  'workstreams.allowProjectOverride': true,
  'workstreams.streamsColumns': {},
  'workstreams.streamsSort': {},
  'workstreams.streamsPinning': {},
  'workstreams.streamsCollapsed': [],

  // Project Management — Archive (.arch/ soft-delete)
  'archive.wiki': true,
  'archive.kanban': true,

  // Dependencies / feature gating
  'dependencies.gatingEnabled': true,

  // AI / Local Models
  'ollama.baseUrl': 'http://localhost:11434',
  'ollama.model': 'llama3.2',
  'ollama.models': {},
  'ollama.numCtx': 8192,

  // Remote HTTP-agentic providers
  'openrouter.apiKey': '',
  'anthropic.apiKey': '',
  'openrouter.baseUrl': 'https://openrouter.ai/api/v1',
  'openrouter.referer': '',
  'openrouter.title': 'Kleron',
  'vercelGateway.apiKey': '',
  'vercelGateway.baseUrl': 'https://ai-gateway.vercel.sh/v1',
  'typesafe.apiKey': '',
  'kimi.apiKey': '',
  'kimi.baseUrl': 'https://api.moonshot.cn/v1',
  'antigravity.overrideIdeVersion': '',
  'antigravity.turnTimeoutMs': 120_000,
  'antigravity.backgroundWaitMaxSeconds': 900,
  'antigravity.endCommandsOnClose': false,
  'antigravity.transport': 'auto',
  'kiro.turnTimeoutMs': 120_000,
  'kiro.idleTimeoutMinutes': 30,
  'secrets.allowPlaintextFallback': true,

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

  // Familiar
  'familiar.enabled': false,
  'familiar.name': '',
  'familiar.role': '',
  'familiar.maxConcurrentRuns': 2,
  'familiar.defaultDailyCapUsd': 1,
  'familiar.runTimeoutMinutes': 10,
  'familiar.approvalExpiryHours': 48,
  'familiar.maxApprovalResumes': 3,
  'familiar.chain.checkTimeoutMinutes': 15,
  'familiar.chain.retries': 1,
  'familiar.chain.maxCoordinatorTurns': 3,
  'familiar.squad.maxDomains': 10,
  'familiar.squad.maxConcurrent': 2,
  'familiar.squad.allowanceUsdPerWeek': 5,
  'familiar.squad.quotaReserve': 0.8,
  'familiar.squad.maxTries': 3,
  'familiar.squad.jobTimeoutMinutes': 30,
  'familiar.squad.routingConfidence': 0.7,
  'familiar.squad.threadTokenBudget': 30000,
  'familiar.closeToTray': true,
  'familiar.startAtLogin': false,
  'familiar.keepAwake': true,
  'familiar.brief.enabled': true,
  'familiar.brief.time': '08:00',
  'familiar.brief.weekdays': ['mon', 'tue', 'wed', 'thu', 'fri'],
  'familiar.catalogRefresh.enabled': true,
  'familiar.linkPreviews.enabled': false,
  'familiar.timeline.liveDefault': true,
  'familiar.summary.hostFallback': true,
  'familiar.summary.quietMinutes': 15,
  'familiar.filing.timeoutMs': 8000,
  'familiar.events.dailyCap': 10,
  'familiar.githubToken': '',
  'familiar.connector.enabled': false,
  'familiar.connector.provider': 'discord',
  'familiar.connector.detail': 'summaries',
  'familiar.connector.allowApprove': true,
  'familiar.connector.approval': true,
  'familiar.connector.parked': true,
  'familiar.connector.finished': true,
  'familiar.connector.brief': true,
  'familiar.connector.discord.token': '',
  'familiar.connector.telegram.token': ''
}
