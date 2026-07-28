// ---------------------------------------------------------------------------
// Shared Settings Defaults — the authoritative default value for every key
// ---------------------------------------------------------------------------

import { DEFAULT_ARTIFACT_NETWORK_ALLOWLIST } from '../artifacts'
import type { SettingsSchema } from './types'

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

  // Editor
  'editor.fontFamily': 'Menlo, Monaco, Courier New, monospace',
  'editor.fontSize': 14,
  'editor.theme': 'vs-dark',
  'editor.syntaxPalette': 'ember',
  'editor.diffLayout': 'inline',
  'editor.minimap': true,
  'editor.wordWrap': 'off',
  'editor.lineNumbers': 'on',
  'editor.tabSize': 2,
  'editor.insertSpaces': true,
  'editor.bracketPairColorization': true,
  'editor.fontLigatures': false,
  'editor.renderWhitespace': 'none',
  'editor.cursorBlinking': 'blink',
  'editor.cursorStyle': 'line',
  'editor.smoothScrolling': false,
  'editor.stickyScroll': true,
  'editor.guides.indentation': true,
  'editor.guides.bracketPairs': true,
  'editor.folding': true,
  'editor.linkedEditing': false,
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
  'editor.mouseWheelZoom': false,
  'editor.formatOnType': false,
  'editor.autoClosingBrackets': 'languageDefined',
  'editor.autoClosingQuotes': 'languageDefined',
  'editor.matchBrackets': 'always',
  'editor.padding.top': 0,
  'editor.padding.bottom': 0,
  'editor.quickSuggestions': true,
  'editor.suggestOnTriggerCharacters': true,
  'editor.acceptSuggestionOnEnter': 'on',
  'editor.tabCompletion': 'off',
  'editor.snippetSuggestions': 'inline',
  'editor.wordBasedSuggestions': 'matchingDocuments',
  'editor.parameterHints': true,
  'editor.hover.enabled': true,
  'editor.hover.delay': 300,
  'editor.inlayHints': 'on',
  'editor.lsp.enabled': true,
  'editor.lsp.diagnostics': true,
  'editor.lsp.completions': true,
  'editor.lsp.hover': true,
  'editor.lsp.syncDelay': 250,
  'editor.lsp.typescript': true,
  'editor.lsp.vue': true,
  'editor.lsp.rust': true,

  // Terminal
  'terminal.fontFamily': 'Menlo, Monaco, Courier New, monospace',
  'terminal.fontSize': 14,
  'terminal.defaultShell': 'auto',
  'terminal.cursorBlink': true,
  'terminal.cursorStyle': 'block',
  'terminal.scrollback': 5000,
  'terminal.copyOnSelect': false,
  'terminal.rightClickPaste': true,
  'terminal.shiftEnterNewline': true,
  'terminal.padding': 4,

  // Appearance
  'appearance.primaryColor': 'amber',
  'appearance.secondaryColor': 'sky',
  'appearance.neutralColor': 'stone',
  'appearance.uiFont': '',
  'appearance.oledMode': false,
  'appearance.dimMode': false,
  'appearance.editorMatchUI': false,
  'appearance.terminalAnsiPalette': 'default',
  'appearance.uiScale': 1.0,
  'appearance.uiFontScale': 1,
  'appearance.uiRadius': 0.25,

  // Version Control
  'git.history.maxCommits': 200,
  'git.history.scope': 'all',
  'git.history.showRemoteRefs': true,

  // Preview
  'preview.configs': [{ name: 'Dev Server', command: 'npm run dev' }],
  'preview.activeConfig': 'Dev Server',
  'preview.captureScreenshots': false,
  'preview.autoStartOnProjectOpen': false,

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
  'layout.activePreset': 'Building',
  'layout.customLayouts': {} as Record<string, object>,
  'layout.rememberPerProject': true,
  'layout.popoutBounds': {} as Record<
    string,
    { x: number; y: number; width: number; height: number }
  >,

  // Chat
  'chat.defaultModel': 'claude-sonnet',
  'chat.showThinkingBlocks': true,
  'chat.giphyApiKey': '',
  'chat.freshMode': false,
  'chat.maxConversations': 50,
  'chat.warnOnAgentSwitch': true,
  'chat.claudeStreamInput': true,
  'chat.claudeSessionIdleTimeoutMinutes': 30,
  'chat.permissionMode': 'default',
  'chat.densityMode': 'default',
  'chat.queue.autoSend': true,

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

  // Pi Agent
  'pi.models': [
    { id: 'anthropic/claude-fable-5', label: 'Claude Fable 5', enabled: true },
    { id: 'anthropic/claude-opus-5', label: 'Claude Opus 5', enabled: true },
    { id: 'anthropic/claude-opus-4-8', label: 'Claude Opus 4.8', enabled: true },
    { id: 'anthropic/claude-opus-4-7', label: 'Claude Opus 4.7', enabled: true },
    { id: 'anthropic/claude-sonnet-4-6', label: 'Claude Sonnet 4.6', enabled: true },
    { id: 'anthropic/claude-haiku-4-5', label: 'Claude Haiku 4.5', enabled: true },
    { id: 'openai-codex/gpt-5.6-sol', label: 'GPT 5.6 Sol', enabled: true },
    { id: 'openai-codex/gpt-5.6-terra', label: 'GPT 5.6 Terra', enabled: true },
    { id: 'openai-codex/gpt-5.6-luna', label: 'GPT 5.6 Luna', enabled: true },
    { id: 'openai-codex/gpt-5.5', label: 'GPT 5.5', enabled: true },
    { id: 'openai-codex/gpt-5.4', label: 'GPT 5.4', enabled: true },
    { id: 'openai-codex/gpt-5.4-mini', label: 'GPT 5.4 Mini', enabled: true },
    { id: 'openai-codex/gpt-5.3-codex-spark', label: 'GPT 5.3 Codex Spark', enabled: false }
  ],

  // Agents — Kleron MCP bridge
  'agents.mcp.enabled': true,
  'agents.mcp.interactionTimeoutMinutes': 30,
  'agents.mcp.strictClaudeConfig': false,
  'agents.mcp.alwaysAllow': [],
  'agents.guidanceRules': {},
  'agents.planFlow.enabled': true,
  'agents.showBackgroundTasks': true,
  'agents.httpAgentic.temperature': 0.3,
  'agents.delegator.enabled': false,
  'agents.delegator.defaultDelegate': '',
  'agents.delegator.assertiveness': 'insist',
  'agents.delegator.allowBash': false,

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

  // Project Management — Professor
  'professor.enabled': true,
  'professor.reinforcement.enabled': true,
  'professor.reviews.enabled': true,
  'professor.reviews.frequencyHours': 24,
  'professor.reviews.sessionSize': 5,
  'professor.extraction.enabled': false,
  'professor.extraction.backend': 'local',
  'professor.extraction.idleDebounceMinutes': 10,
  'professor.extraction.minMessages': 2,
  'professor.extraction.maxLessonsPerRun': 8,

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

  // Dependencies / feature gating
  'dependencies.gatingEnabled': true,

  // AI / Local Models
  'ollama.baseUrl': 'http://localhost:11434',
  'ollama.model': 'llama3.2',
  'ollama.models': {},
  'ollama.numCtx': 8192,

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
