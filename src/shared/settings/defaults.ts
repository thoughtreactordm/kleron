// ---------------------------------------------------------------------------
// Shared Settings Defaults — the authoritative default value for every key
// ---------------------------------------------------------------------------

import { DEFAULT_ARTIFACT_NETWORK_ALLOWLIST } from '../artifacts'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from '../delegate/commandAllowlist'
import { DEFAULT_ROUTER_CONFIDENCE_THRESHOLD } from '../delegate/route'
import type { SettingsSchema } from './types'

/**
 * Allowed values for `appearance.uiScale` (CSS `zoom` on the root element).
 * The View menu's Zoom In / Out / Reset step through this ladder so keyboard
 * zoom and the settings dropdown always agree.
 */
export const UI_SCALE_STEPS: readonly number[] = [0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.5]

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
  'startup.openAgents': false,

  // Onboarding
  'onboarding.completed': false,
  'onboarding.tourShown': false,

  // General
  'general.skipDeleteConfirm': false,
  'general.confirmBeforeCheckout': true,
  'general.minimalTopMenu': false,
  'workspace.restoreLast': true,

  // Diagnostics
  'diagnostics.mode': 'auto',
  'diagnostics.consoleTee': true,

  // Editor
  'editor.fontFamily': 'Menlo, Courier New, monospace',
  'editor.fontSize': 14,
  'editor.syntaxPalette': 'ember',
  'editor.diffLayout': 'inline',
  'editor.wordWrap': 'off',
  'editor.lineNumbers': 'on',
  'editor.tabSize': 2,
  'editor.insertSpaces': true,
  'editor.fontLigatures': false,
  'editor.renderWhitespace': 'none',
  'editor.cursorBlinking': 'blink',
  'editor.guides.indentation': true,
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
  'terminal.rightClickPaste': true,
  'terminal.shiftEnterNewline': true,
  'terminal.padding': 4,
  'terminal.defaultCwd': 'activeRepo',

  // Appearance
  'appearance.colorMode': 'dark',
  'appearance.primaryColor': 'amber',
  'appearance.secondaryColor': 'sky',
  'appearance.neutralColor': 'stone',
  'appearance.uiFont': '',
  'appearance.oledMode': false,
  'appearance.dimMode': false,
  'appearance.terminalAnsiPalette': 'default',
  'appearance.uiScale': 1.0, // one of UI_SCALE_STEPS
  'appearance.uiFontScale': 1,
  'appearance.uiRadius': 0.25,

  // Version Control
  'git.history.maxCommits': 200,
  'git.history.scope': 'all',
  'git.history.showRemoteRefs': true,

  // Explorer
  'explorer.hideIgnoredFiles': false,

  // Preview
  'preview.configs': [{ name: 'Dev Server', command: 'npm run dev' }],
  'preview.activeConfig': 'Dev Server',
  'preview.captureScreenshots': false,
  'preview.autoStartOnProjectOpen': false,
  'preview.defaultCwd': 'activeRepo',
  'preview.defaultZoom': 1,

  // Context Cards
  'contextCards.maxPinned': 5,
  'contextCards.autoDismissOnSend': true,
  'contextCards.defaultPreviewExpanded': false,

  // Panel Defaults
  'panels.defaultVisible.explorer': true,
  'panels.defaultVisible.terminal': true,
  'panels.defaultVisible.agents': false,
  'panels.defaultVisible.git': false,
  'panels.defaultVisible.editor': false,
  'panels.defaultVisible.markdown': false,
  'panels.defaultVisible.preview': false,

  // Media Panel (rich controls — WS9-8)
  'media.waveformResolution': 96,
  'media.defaultPlaybackSpeed': 1,

  // Shortcuts
  shortcuts: {},

  // Layout
  'layout.activePreset': 'Orchestration',
  'layout.defaultMode': 'chat' as const,
  'layout.customLayouts': {} as Record<string, object>,
  'layout.editorCustomLayouts': {} as Record<string, object>,
  'layout.rememberPerProject': true,
  'layout.popoutBounds': {} as Record<
    string,
    { x: number; y: number; width: number; height: number }
  >,

  // Chat
  'chat.defaultModel': 'claude-sonnet',
  'chat.defaultCwd': 'activeRepo',
  'chat.showThinkingBlocks': true,
  'chat.giphyApiKey': '',
  'chat.freshMode': false,
  'chat.maxConversations': 50,
  'chat.messageWindowSize': 50,
  'chat.warnOnAgentSwitch': true,
  'chat.claudeStreamInput': true,
  'chat.claudeSessionIdleTimeoutMinutes': 30,
  'chat.permissionMode': 'default',
  'chat.lastComposerSelection': { agentId: '', effort: '' },
  'chat.densityMode': 'default',
  'chat.queue.autoSend': true,
  'chat.subagents.expandByDefault': false,
  'chat.tools.autoExpandMode': 'active-only',
  'chat.tools.maxVisibleCalls': 4,

  // Chat — Artifacts
  'artifacts.enabled': true,
  'artifacts.networkAllowlist': [...DEFAULT_ARTIFACT_NETWORK_ALLOWLIST],
  'artifacts.refineExecutor': 'local-agent',
  'artifacts.refineAgent': '',

  // Chat — Speech (TTS/STT)
  'chat.speech.enabled': false,
  'chat.speech.tts.enabled': false,
  'chat.speech.tts.provider': 'piper',
  'chat.speech.tts.voice': '',
  'chat.speech.tts.rate': 1.0,
  'chat.speech.tts.autoSpeak': false,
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
  'agents.httpAgentic.temperature': 0.3,
  'agents.delegator.enabled': false,
  'agents.delegator.defaultDelegate': '',
  'agents.delegator.assertiveness': 'insist',
  'agents.delegator.allowBash': false,
  'agents.delegator.commandAllowlist': [...DEFAULT_DELEGATE_COMMAND_ALLOWLIST],
  'agents.delegator.router.enabled': false,
  'agents.delegator.router.ladder': { local: [], cheap: [], standard: [], strong: [] },
  'agents.delegator.router.confidenceThreshold': DEFAULT_ROUTER_CONFIDENCE_THRESHOLD,
  'agents.delegator.router.preferLocal': true,
  'agents.delegator.router.peerCap': true,
  'agents.delegator.router.escalateOnFailure': true,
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
  'kanban.confirmCardDelete': true,
  'kanban.autoDoneOnMerge': true,
  'kanban.moveToInProgressOnKickoff': true,
  'kanban.swarmConcurrency': 3,
  'kanban.cardDensity': 'comfortable',
  'kanban.hiddenColumns': [],
  'kanban.viewMode': 'board',
  'kanban.sidePanelWidth': 380,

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
  'secrets.allowPlaintextFallback': true,

  // Decision service
  'decision.transports': ['vercel-gateway', 'typesafe', 'openrouter'],
  'decision.model': 'jev-latest',
  'decision.timeoutMs': 1500,

  // Ouro
  'ouro.maxIterations': 10,
  'ouro.tokenBudget': 0,
  'ouro.costBudgetUsd': 0,
  'ouro.judgeModel': '',
  'ouro.notify.enabled': true,
  'ouro.notify.channel': 'toast',
  'ouro.alarm.enabled': true,
  'ouro.alarm.playSound': true,
  'ouro.codexCloudEnvId': '',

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
  'wellbeing.toastPosition': 'bottom-right',
  'wellbeing.dynamicTimers': {},

  // Insights
  'insights.defaultTab': 'console',

  // Widgets
  'widgets.enabled': {}
}
