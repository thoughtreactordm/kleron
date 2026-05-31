// ---------------------------------------------------------------------------
// Shared Settings Schema — single source of truth for main, preload, renderer
// ---------------------------------------------------------------------------

import type { DynamicTimerConfig } from '../wellbeing'
import type { TerminalShellId } from '../terminalShell'
import type { PreviewBuildConfig } from '../previewConfig'

// ── Tailwind palette unions ────────────────────────────────────────────────

/** Tailwind 4.2 color names available for the primary/secondary accent. */
export type TailwindColor =
  | 'red'
  | 'orange'
  | 'amber'
  | 'yellow'
  | 'lime'
  | 'green'
  | 'emerald'
  | 'teal'
  | 'cyan'
  | 'sky'
  | 'blue'
  | 'indigo'
  | 'violet'
  | 'purple'
  | 'fuchsia'
  | 'pink'
  | 'rose'
  | 'slate'
  | 'gray'
  | 'zinc'
  | 'neutral'
  | 'stone'
  | 'mist'
  | 'mauve'
  | 'taupe'
  | 'olive'

/** Tailwind 4.2 color names available for the neutral base. */
export type TailwindNeutral = TailwindColor

/** App-wide visual dressing layered on top of the authoritative color palette. */
export type AppearanceVisualStyle = 'default' | 'glass' | 'gradient' | 'cyberpunk'

// ── Settings schema interface (flat dot-notation keys) ─────────────────────

/** Every user-configurable setting, keyed by flat dot-notation path. */
export interface SettingsSchema {
  // Startup
  /** Reopen the last active project on app launch */
  'startup.reopenLastProject': boolean
  /** Automatically open the Timeline panel when a project is opened */
  'startup.openTimeline': boolean

  // General
  /** Delete files immediately without confirmation dialog */
  'general.skipDeleteConfirm': boolean
  /** Warn before checkout when working directory is dirty */
  'general.confirmBeforeCheckout': boolean

  // Editor
  /** Font stack for the code editor */
  'editor.fontFamily': string
  /** Editor font size in pixels */
  'editor.fontSize': number
  /** Monaco color theme ID (from built-in or community themes) */
  'editor.theme': string
  /** Show the minimap in the code editor */
  'editor.minimap': boolean
  /** How lines wrap in the editor */
  'editor.wordWrap': 'off' | 'on' | 'bounded'
  /** Line number display mode */
  'editor.lineNumbers': 'on' | 'off' | 'relative'
  /** Number of spaces per tab stop */
  'editor.tabSize': number
  /** Insert spaces when pressing Tab */
  'editor.insertSpaces': boolean
  /** Colorize matching bracket pairs */
  'editor.bracketPairColorization': boolean
  /** Enable font ligatures in the code editor */
  'editor.fontLigatures': boolean
  /** When to render whitespace characters */
  'editor.renderWhitespace': 'none' | 'boundary' | 'all'
  /** Editor cursor animation style */
  'editor.cursorBlinking': 'blink' | 'smooth' | 'phase' | 'expand' | 'solid'
  /** Editor cursor shape */
  'editor.cursorStyle': 'line' | 'block' | 'underline'
  /** Animate scrolling in the editor */
  'editor.smoothScrolling': boolean
  /** Show sticky scroll context headers (class/function scopes) */
  'editor.stickyScroll': boolean
  /** Show indentation guides */
  'editor.guides.indentation': boolean
  /** Show bracket pair guides */
  'editor.guides.bracketPairs': boolean
  /** Enable code folding */
  'editor.folding': boolean
  /** Edit matching HTML tags simultaneously */
  'editor.linkedEditing': boolean
  /** Auto-format files on save (requires language formatter) */
  'editor.formatOnSave': boolean
  /** Auto-format content when pasting into the editor */
  'editor.formatOnPaste': boolean
  /** Code formatter engine used by the editor */
  'editor.formatter': 'prettier' | 'biome'
  /** When to auto-save dirty files */
  'editor.autoSave': 'off' | 'afterDelay' | 'onFocusChange'
  /** Delay in ms before auto-save triggers (when afterDelay) */
  'editor.autoSaveDelay': number
  /** External editor command (e.g. "code", "cursor", "subl"). Empty = use system default via shell.openPath */
  'editor.externalCommand': string
  /** Argument template for opening files at a specific line. Use {file} and {line} as placeholders */
  'editor.externalArgs': string

  // Terminal
  /** Font stack for the terminal (separate from editor) */
  'terminal.fontFamily': string
  /** Terminal font size in pixels */
  'terminal.fontSize': number
  /** Shell to use for new terminals (auto detects platform default) */
  'terminal.defaultShell': TerminalShellId
  /** Blink the terminal cursor */
  'terminal.cursorBlink': boolean
  /** Terminal cursor shape */
  'terminal.cursorStyle': 'block' | 'underline' | 'bar'
  /** Maximum number of lines in the terminal scrollback buffer */
  'terminal.scrollback': number
  /** Automatically copy selected text to clipboard */
  'terminal.copyOnSelect': boolean
  /** Paste from clipboard on right-click */
  'terminal.rightClickPaste': boolean
  /** Send shift+enter as an escape sequence instead of plain enter */
  'terminal.shiftEnterNewline': boolean
  /** Padding in pixels around the terminal content */
  'terminal.padding': number
  /** Terminal panel position relative to side panels */
  'terminal.panelLayout': 'contain' | 'full-bottom' | 'push-explorer' | 'push-timeline'

  // Appearance
  /** Primary accent color (buttons, active states, links) */
  'appearance.primaryColor': TailwindColor
  /** Secondary accent color (alternative actions, badges) */
  'appearance.secondaryColor': TailwindColor
  /** Neutral base color (backgrounds, text, borders) */
  'appearance.neutralColor': TailwindNeutral
  /** Use true-black backgrounds for OLED displays */
  'appearance.oledMode': boolean
  /** Deepen all neutral backgrounds one shade (overrides OLED while active) */
  'appearance.dimMode': boolean
  /** Auto-derive Monaco editor colors from the UI palette */
  'appearance.editorMatchUI': boolean
  /** Curated ANSI color palette for the terminal */
  'appearance.terminalAnsiPalette': string
  /** Override the default UI font (Nunito Sans) with a custom system font */
  'appearance.uiFont': string
  /** UI zoom level */
  'appearance.uiScale': number
  /** Scale multiplier for Tailwind text-* font sizes (1 = default) */
  'appearance.uiFontScale': number
  /** Base border radius in rem (maps to --ui-radius) */
  'appearance.uiRadius': number
  /** App-wide visual dressing layered on top of the selected colors */
  'appearance.visualStyle': AppearanceVisualStyle

  // File Explorer
  /** Glob patterns to hide from the file tree */
  'explorer.excludePatterns': string[]
  /** File sort order (directories always sort first) */
  'explorer.sortOrder': 'name' | 'type' | 'modified'
  /** Collapse single-child folder chains */
  'explorer.compactFolders': boolean

  // Version Control
  /** Diff viewer layout in the review panel */
  'git.diffLayout': 'side-by-side' | 'inline'
  /** Default strategy for git pull */
  'git.defaultPullMode': 'merge' | 'rebase'
  /** Auto-fetch remote branches when opening a project */
  'git.fetchOnOpen': boolean
  /** Automatically stage file changes on save */
  'git.autoStageOnSave': boolean
  /** Maximum commits loaded in the Git panel history graph */
  'git.history.maxCommits': number
  /** Default scope for the Git history graph */
  'git.history.scope': 'all' | 'current' | 'local'
  /** Show origin/* branch decorations in the Git history graph */
  'git.history.showRemoteRefs': boolean

  // Timeline
  /** Whether the Timeline right-side panel is open */
  'timeline.panelOpen': boolean
  /** Width of the Timeline panel in pixels */
  'timeline.panelWidth': number

  // Command Palette
  /** Maximum number of results shown in the command palette */
  'commandPalette.maxResults': number
  /** Show command icons in the palette list */
  'commandPalette.showIcons': boolean

  /** User shortcut overrides keyed by ShortcutAction ID (see src/shared/shortcuts.ts) */
  shortcuts: Record<string, string>

  // Preview
  /** Named build configurations for the preview dev server */
  'preview.configs': PreviewBuildConfig[]
  /** Name of the currently active preview build config */
  'preview.activeConfig': string
  /** Capture element screenshots during picker inspections */
  'preview.captureScreenshots': boolean
  /** Automatically start the preview dev server when a project is opened */
  'preview.autoStartOnProjectOpen': boolean

  // Context Cards
  /** Maximum number of pinned context cards */
  'contextCards.maxPinned': number
  /** Automatically dismiss context cards after sending a message */
  'contextCards.autoDismissOnSend': boolean
  /** Expand the preview pane inside context cards by default */
  'contextCards.defaultPreviewExpanded': boolean

  // Panel Defaults (which panels open on launch when no saved layout exists)
  /** Show the File Explorer panel on launch */
  'panels.defaultVisible.explorer': boolean
  /** Show the Terminal panel on launch */
  'panels.defaultVisible.terminal': boolean
  /** Show the Timeline panel on launch */
  'panels.defaultVisible.timeline': boolean
  /** Show the Git panel on launch */
  'panels.defaultVisible.git': boolean
  /** Show the Editor panel on launch */
  'panels.defaultVisible.editor': boolean
  /** Show the Markdown panel on launch */
  'panels.defaultVisible.markdown': boolean
  /** Show the Preview panel on launch */
  'panels.defaultVisible.preview': boolean

  // Layout
  /** Active layout preset name */
  'layout.activePreset': string
  /** User-saved custom layout snapshots keyed by name (dockview serialization JSON) */
  'layout.customLayouts': Record<string, object>
  /** Persist the active layout per project rather than globally */
  'layout.rememberPerProject': boolean

  // Chat
  /** Default agent ID used when opening a new chat session */
  'chat.defaultModel': string
  /** Show agent thinking / reasoning blocks in the chat transcript */
  'chat.showThinkingBlocks': boolean
  /** Optional GIPHY API key for transcript-only gag GIF search */
  'chat.giphyApiKey': string
  /** Fresh Mode — every send creates a new conversation */
  'chat.freshMode': boolean
  /** Maximum number of conversations to retain in the sidebar (oldest pruned first) */
  'chat.maxConversations': number
  /** Warn before switching agents in a conversation with an active resume session */
  'chat.warnOnAgentSwitch': boolean
  /** Pass input to Claude Code via --input-format stream-json (experimental — requires billing P0 confirmation before enabling) */
  'chat.claudeStreamInput': boolean
  /** Minutes of inactivity before a Claude session is considered idle and a new session ID is issued */
  'chat.claudeSessionIdleTimeoutMinutes': number

  // Pi Agent
  /** User-managed list of Pi model entries in provider/model format */
  'pi.models': Array<{ id: string; label: string; enabled: boolean }>

  // AI / Local Models
  /** Base URL for the Ollama API */
  'ollama.baseUrl': string
  /** Default Ollama model for all features */
  'ollama.model': string
  /** Per-feature model overrides */
  'ollama.models': Record<string, string>

  // Wellbeing
  /** Master toggle — all wellbeing features are disabled when false */
  'wellbeing.enabled': boolean
  /** Enable hydration reminder */
  'wellbeing.hydration.enabled': boolean
  /** Hydration reminder interval in minutes (10–90) */
  'wellbeing.hydration.intervalMinutes': number
  /** Enable brutal mode for hydration reminder */
  'wellbeing.hydration.brutalMode': boolean
  /** Enable posture check reminder */
  'wellbeing.posture.enabled': boolean
  /** Posture check interval in minutes (5–120) */
  'wellbeing.posture.intervalMinutes': number
  /** Enable brutal mode for posture check */
  'wellbeing.posture.brutalMode': boolean
  /** Enable get-up reminder */
  'wellbeing.getUp.enabled': boolean
  /** Get-up reminder interval in minutes (15–240) */
  'wellbeing.getUp.intervalMinutes': number
  /** Enable brutal mode for get-up reminder */
  'wellbeing.getUp.brutalMode': boolean
  /** Enable extreme usage alert */
  'wellbeing.extremeUsage.enabled': boolean
  /** Cumulative hours threshold before extreme usage alert fires (2–16) */
  'wellbeing.extremeUsage.maxHours': number
  /** Enable brutal mode for extreme usage alert */
  'wellbeing.extremeUsage.brutalMode': boolean
  /** Screen position for wellbeing toast notifications */
  'wellbeing.toastPosition':
    | 'top-left'
    | 'top-center'
    | 'top-right'
    | 'bottom-left'
    | 'bottom-center'
    | 'bottom-right'
  /** User-defined dynamic timers (max 5) */
  'wellbeing.dynamicTimers': Record<string, DynamicTimerConfig>

  // Insights
  /** Which tab opens by default in the Insights panel */
  'insights.defaultTab': 'console' | 'network' | 'storage'
  /** Show timestamps on console entries */
  'insights.console.showTimestamps': boolean
  /** Keep console entries across navigations */
  'insights.console.preserveLog': boolean
  /** Keep network entries across navigations */
  'insights.network.preserveLog': boolean

  // Widgets
  /** Per-widget enabled state. Widgets default to enabled unless explicitly set to false. */
  'widgets.enabled': Record<string, boolean>
}

// ── Defaults ───────────────────────────────────────────────────────────────

export const SETTINGS_DEFAULTS: SettingsSchema = {
  // Startup
  'startup.reopenLastProject': true,
  'startup.openTimeline': false,

  // General
  'general.skipDeleteConfirm': false,
  'general.confirmBeforeCheckout': true,

  // Editor
  'editor.fontFamily': 'Menlo, Monaco, Courier New, monospace',
  'editor.fontSize': 14,
  'editor.theme': 'vs-dark',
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
  'terminal.panelLayout': 'full-bottom',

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
  'appearance.visualStyle': 'default',

  // File Explorer
  'explorer.excludePatterns': ['node_modules', '.git'],
  'explorer.sortOrder': 'name',
  'explorer.compactFolders': true,

  // Version Control
  'git.diffLayout': 'side-by-side',
  'git.defaultPullMode': 'merge',
  'git.fetchOnOpen': true,
  'git.autoStageOnSave': false,
  'git.history.maxCommits': 200,
  'git.history.scope': 'all',
  'git.history.showRemoteRefs': true,

  // Timeline
  'timeline.panelOpen': false,
  'timeline.panelWidth': 320,

  // Command Palette
  'commandPalette.maxResults': 10,
  'commandPalette.showIcons': true,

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
  'panels.defaultVisible.timeline': false,
  'panels.defaultVisible.git': false,
  'panels.defaultVisible.editor': false,
  'panels.defaultVisible.markdown': false,
  'panels.defaultVisible.preview': false,

  // Shortcuts
  shortcuts: {},

  // Layout
  'layout.activePreset': 'Building',
  'layout.customLayouts': {} as Record<string, object>,
  'layout.rememberPerProject': true,

  // Chat
  'chat.defaultModel': 'claude-sonnet',
  'chat.showThinkingBlocks': true,
  'chat.giphyApiKey': '',
  'chat.freshMode': false,
  'chat.maxConversations': 50,
  'chat.warnOnAgentSwitch': true,
  'chat.claudeStreamInput': false,
  'chat.claudeSessionIdleTimeoutMinutes': 30,

  // Pi Agent
  'pi.models': [
    { id: 'anthropic/claude-opus-4-8', label: 'Claude Opus 4.8', enabled: true },
    { id: 'anthropic/claude-opus-4-7', label: 'Claude Opus 4.7', enabled: true },
    { id: 'anthropic/claude-sonnet-4-6', label: 'Claude Sonnet 4.6', enabled: true },
    { id: 'anthropic/claude-haiku-4-5', label: 'Claude Haiku 4.5', enabled: true },
    { id: 'openai/gpt-5.5', label: 'GPT 5.5', enabled: true },
    { id: 'openai/gpt-5.4-pro', label: 'GPT 5.4 Pro', enabled: true },
    { id: 'openai/gpt-5.4', label: 'GPT 5.4', enabled: true },
    { id: 'openai/chat-latest', label: 'ChatGPT Latest (floating)', enabled: false },
    { id: 'openai/o4-mini', label: 'o4-mini', enabled: true },
    { id: 'google-gemini-cli/gemini-3-pro-preview', label: 'Gemini 3 Pro', enabled: true },
    { id: 'google-gemini-cli/gemini-2.5-flash', label: 'Gemini 2.5 Flash', enabled: true }
  ],

  // AI / Local Models
  'ollama.baseUrl': 'http://localhost:11434',
  'ollama.model': 'llama3.2',
  'ollama.models': {},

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
  'insights.console.showTimestamps': true,
  'insights.console.preserveLog': false,
  'insights.network.preserveLog': false,

  // Widgets
  'widgets.enabled': {}
}

// ── Setting groups ─────────────────────────────────────────────────────────

export type SettingsGroup =
  | 'startup'
  | 'general'
  | 'editor'
  | 'terminal'
  | 'appearance'
  | 'explorer'
  | 'git'
  | 'layout'
  | 'preview'
  | 'contextCards'
  | 'panels'
  | 'shortcuts'
  | 'ai'
  | 'chat'
  | 'insights'
  | 'wellbeing'
  | 'widgets'

// ── Per-key metadata (drives validation + UI generation) ───────────────────

export type SettingValueType = 'boolean' | 'string' | 'number' | 'string[]' | 'record'

export interface SettingMetadata {
  key: keyof SettingsSchema
  valueType: SettingValueType
  default: SettingsSchema[keyof SettingsSchema]
  description: string
  group: SettingsGroup
  enum?: readonly string[]
  min?: number
  max?: number
}

export const SETTINGS_METADATA: readonly SettingMetadata[] = [
  // ── Startup ──────────────────────────────────────────────────────────────
  {
    key: 'startup.reopenLastProject',
    valueType: 'boolean',
    default: true,
    description: 'Reopen the last active project on app launch',
    group: 'startup'
  },
  {
    key: 'startup.openTimeline',
    valueType: 'boolean',
    default: false,
    description: 'Automatically open the Timeline panel when a project is opened',
    group: 'startup'
  },

  // ── General ──────────────────────────────────────────────────────────────
  {
    key: 'general.skipDeleteConfirm',
    valueType: 'boolean',
    default: false,
    description: 'Delete files immediately without confirmation dialog',
    group: 'general'
  },
  {
    key: 'general.confirmBeforeCheckout',
    valueType: 'boolean',
    default: true,
    description: 'Warn before checkout when working directory is dirty',
    group: 'general'
  },

  // ── Editor ───────────────────────────────────────────────────────────────
  {
    key: 'editor.fontFamily',
    valueType: 'string',
    default: 'Menlo, Monaco, Courier New, monospace',
    description: 'Font stack for the code editor',
    group: 'editor'
  },
  {
    key: 'editor.fontSize',
    valueType: 'number',
    default: 14,
    description: 'Editor font size in pixels',
    group: 'editor',
    min: 8,
    max: 32
  },
  {
    key: 'editor.theme',
    valueType: 'string',
    default: 'vs-dark',
    description: 'Monaco color theme ID (from built-in or community themes)',
    group: 'editor'
  },
  {
    key: 'editor.minimap',
    valueType: 'boolean',
    default: true,
    description: 'Show the minimap in the code editor',
    group: 'editor'
  },
  {
    key: 'editor.wordWrap',
    valueType: 'string',
    default: 'off',
    description: 'How lines wrap in the editor',
    group: 'editor',
    enum: ['off', 'on', 'bounded']
  },
  {
    key: 'editor.lineNumbers',
    valueType: 'string',
    default: 'on',
    description: 'Line number display mode',
    group: 'editor',
    enum: ['on', 'off', 'relative']
  },
  {
    key: 'editor.tabSize',
    valueType: 'number',
    default: 2,
    description: 'Number of spaces per tab stop',
    group: 'editor',
    min: 1,
    max: 8
  },
  {
    key: 'editor.insertSpaces',
    valueType: 'boolean',
    default: true,
    description: 'Insert spaces when pressing Tab',
    group: 'editor'
  },
  {
    key: 'editor.bracketPairColorization',
    valueType: 'boolean',
    default: true,
    description: 'Colorize matching bracket pairs',
    group: 'editor'
  },
  {
    key: 'editor.fontLigatures',
    valueType: 'boolean',
    default: false,
    description: 'Enable font ligatures (requires a ligature-capable font)',
    group: 'editor'
  },
  {
    key: 'editor.renderWhitespace',
    valueType: 'string',
    default: 'none',
    description: 'When to render whitespace characters',
    group: 'editor',
    enum: ['none', 'boundary', 'all']
  },
  {
    key: 'editor.cursorBlinking',
    valueType: 'string',
    default: 'blink',
    description: 'Editor cursor animation style',
    group: 'editor',
    enum: ['blink', 'smooth', 'phase', 'expand', 'solid']
  },
  {
    key: 'editor.cursorStyle',
    valueType: 'string',
    default: 'line',
    description: 'Editor cursor shape',
    group: 'editor',
    enum: ['line', 'block', 'underline']
  },
  {
    key: 'editor.smoothScrolling',
    valueType: 'boolean',
    default: false,
    description: 'Animate scrolling in the editor',
    group: 'editor'
  },
  {
    key: 'editor.stickyScroll',
    valueType: 'boolean',
    default: true,
    description: 'Show sticky scroll context headers (class/function scopes)',
    group: 'editor'
  },
  {
    key: 'editor.guides.indentation',
    valueType: 'boolean',
    default: true,
    description: 'Show indentation guides',
    group: 'editor'
  },
  {
    key: 'editor.guides.bracketPairs',
    valueType: 'boolean',
    default: true,
    description: 'Show bracket pair guides',
    group: 'editor'
  },
  {
    key: 'editor.folding',
    valueType: 'boolean',
    default: true,
    description: 'Enable code folding',
    group: 'editor'
  },
  {
    key: 'editor.linkedEditing',
    valueType: 'boolean',
    default: false,
    description: 'Edit matching HTML tags simultaneously',
    group: 'editor'
  },
  {
    key: 'editor.formatOnSave',
    valueType: 'boolean',
    default: false,
    description: 'Auto-format files on save (requires language formatter)',
    group: 'editor'
  },
  {
    key: 'editor.formatOnPaste',
    valueType: 'boolean',
    default: false,
    description: 'Auto-format content when pasting into the editor',
    group: 'editor'
  },
  {
    key: 'editor.formatter',
    valueType: 'string',
    default: 'prettier',
    description: 'Code formatter engine used by the editor (Prettier or Biome)',
    group: 'editor',
    enum: ['prettier', 'biome']
  },
  {
    key: 'editor.autoSave',
    valueType: 'string',
    default: 'off',
    description: 'When to auto-save dirty files',
    group: 'editor',
    enum: ['off', 'afterDelay', 'onFocusChange']
  },
  {
    key: 'editor.autoSaveDelay',
    valueType: 'number',
    default: 1000,
    description: 'Delay in ms before auto-save triggers (when afterDelay)',
    group: 'editor',
    min: 100,
    max: 60000
  },
  {
    key: 'editor.externalCommand',
    valueType: 'string',
    default: '',
    description:
      'Command used to open files in an external editor (e.g. "code", "cursor", "subl"). Leave blank to use the system default via shell.openPath.',
    group: 'editor'
  },
  {
    key: 'editor.externalArgs',
    valueType: 'string',
    default: '-g {file}:{line}',
    description:
      'Argument template for opening a file at a specific line. Use {file} for the file path and {line} for the line number.',
    group: 'editor'
  },

  // ── Terminal ─────────────────────────────────────────────────────────────
  {
    key: 'terminal.fontFamily',
    valueType: 'string',
    default: 'Menlo, Monaco, Courier New, monospace',
    description: 'Font stack for the terminal (separate from editor)',
    group: 'terminal'
  },
  {
    key: 'terminal.fontSize',
    valueType: 'number',
    default: 14,
    description: 'Terminal font size in pixels',
    group: 'terminal',
    min: 8,
    max: 24
  },
  {
    key: 'terminal.defaultShell',
    valueType: 'string',
    default: 'auto',
    description: 'Shell to use for new terminals (auto detects platform default)',
    group: 'terminal',
    enum: ['auto', 'pwsh', 'powershell', 'zsh', 'bash', 'fish', 'sh']
  },
  {
    key: 'terminal.cursorBlink',
    valueType: 'boolean',
    default: true,
    description: 'Blink the terminal cursor',
    group: 'terminal'
  },
  {
    key: 'terminal.cursorStyle',
    valueType: 'string',
    default: 'block',
    description: 'Terminal cursor shape',
    group: 'terminal',
    enum: ['block', 'underline', 'bar']
  },
  {
    key: 'terminal.scrollback',
    valueType: 'number',
    default: 5000,
    description: 'Maximum number of lines in the terminal scrollback buffer',
    group: 'terminal',
    min: 100,
    max: 100000
  },
  {
    key: 'terminal.copyOnSelect',
    valueType: 'boolean',
    default: false,
    description: 'Automatically copy selected text to clipboard',
    group: 'terminal'
  },
  {
    key: 'terminal.rightClickPaste',
    valueType: 'boolean',
    default: true,
    description: 'Paste from clipboard on right-click',
    group: 'terminal'
  },
  {
    key: 'terminal.shiftEnterNewline',
    valueType: 'boolean',
    default: true,
    description:
      'Send Shift+Enter as a newline escape sequence (for Claude Code and similar CLI apps)',
    group: 'terminal'
  },
  {
    key: 'terminal.padding',
    valueType: 'number',
    default: 4,
    description: 'Padding in pixels around the terminal content',
    group: 'terminal',
    min: 0,
    max: 32
  },
  {
    key: 'terminal.panelLayout',
    valueType: 'string',
    default: 'full-bottom',
    description: 'Terminal panel position relative to side panels',
    group: 'terminal',
    enum: ['contain', 'full-bottom', 'push-explorer', 'push-timeline']
  },

  // ── Appearance ───────────────────────────────────────────────────────────
  {
    key: 'appearance.primaryColor',
    valueType: 'string',
    default: 'amber',
    description: 'Primary accent color (buttons, active states, links)',
    group: 'appearance',
    enum: [
      'red',
      'orange',
      'amber',
      'yellow',
      'lime',
      'green',
      'emerald',
      'teal',
      'cyan',
      'sky',
      'blue',
      'indigo',
      'violet',
      'purple',
      'fuchsia',
      'pink',
      'rose',
      'slate',
      'gray',
      'zinc',
      'neutral',
      'stone',
      'mist',
      'mauve',
      'taupe',
      'olive'
    ]
  },
  {
    key: 'appearance.secondaryColor',
    valueType: 'string',
    default: 'sky',
    description: 'Secondary accent color (alternative actions, badges)',
    group: 'appearance',
    enum: [
      'red',
      'orange',
      'amber',
      'yellow',
      'lime',
      'green',
      'emerald',
      'teal',
      'cyan',
      'sky',
      'blue',
      'indigo',
      'violet',
      'purple',
      'fuchsia',
      'pink',
      'rose',
      'slate',
      'gray',
      'zinc',
      'neutral',
      'stone',
      'mist',
      'mauve',
      'taupe',
      'olive'
    ]
  },
  {
    key: 'appearance.neutralColor',
    valueType: 'string',
    default: 'stone',
    description: 'Neutral base color (backgrounds, text, borders)',
    group: 'appearance',
    enum: [
      'red',
      'orange',
      'amber',
      'yellow',
      'lime',
      'green',
      'emerald',
      'teal',
      'cyan',
      'sky',
      'blue',
      'indigo',
      'violet',
      'purple',
      'fuchsia',
      'pink',
      'rose',
      'slate',
      'gray',
      'zinc',
      'neutral',
      'stone',
      'mist',
      'mauve',
      'taupe',
      'olive'
    ]
  },
  {
    key: 'appearance.uiFont',
    valueType: 'string',
    default: '',
    description: 'Override the default UI font (Nunito Sans) with a custom system font',
    group: 'appearance'
  },
  {
    key: 'appearance.oledMode',
    valueType: 'boolean',
    default: false,
    description: 'Use true-black backgrounds for OLED displays',
    group: 'appearance'
  },
  {
    key: 'appearance.dimMode',
    valueType: 'boolean',
    default: false,
    description: 'Deepen all neutral backgrounds one shade (overrides OLED while active)',
    group: 'appearance'
  },
  {
    key: 'appearance.editorMatchUI',
    valueType: 'boolean',
    default: false,
    description: 'Auto-derive Monaco editor colors from the UI palette',
    group: 'appearance'
  },
  {
    key: 'appearance.terminalAnsiPalette',
    valueType: 'string',
    default: 'default',
    description: 'Curated ANSI color palette for the terminal',
    group: 'appearance'
  },
  {
    key: 'appearance.uiScale',
    valueType: 'number',
    default: 1.0,
    description: 'UI zoom level',
    group: 'appearance',
    enum: ['0.8', '0.9', '1.0', '1.1', '1.2']
  },
  {
    key: 'appearance.uiFontScale',
    valueType: 'number',
    default: 1,
    description: 'Scale multiplier for UI text sizes (1x = default Tailwind sizes)',
    group: 'appearance',
    enum: ['1', '1.1', '1.15', '1.25', '1.5', '2', '3', '4']
  },
  {
    key: 'appearance.uiRadius',
    valueType: 'number',
    default: 0.25,
    description: 'Base border radius in rem (maps to --ui-radius)',
    group: 'appearance',
    min: 0,
    max: 1
  },
  {
    key: 'appearance.visualStyle',
    valueType: 'string',
    default: 'default',
    description: 'App-wide visual dressing layered on top of the selected colors',
    group: 'appearance',
    enum: ['default', 'glass', 'gradient', 'cyberpunk']
  },

  // ── File Explorer ────────────────────────────────────────────────────────
  {
    key: 'explorer.excludePatterns',
    valueType: 'string[]',
    default: ['node_modules', '.git'],
    description: 'Glob patterns to hide from the file tree',
    group: 'explorer'
  },
  {
    key: 'explorer.sortOrder',
    valueType: 'string',
    default: 'name',
    description: 'File sort order (directories always sort first)',
    group: 'explorer',
    enum: ['name', 'type', 'modified']
  },
  {
    key: 'explorer.compactFolders',
    valueType: 'boolean',
    default: true,
    description: 'Collapse single-child folder chains',
    group: 'explorer'
  },

  // ── Version Control ──────────────────────────────────────────────────────
  {
    key: 'git.diffLayout',
    valueType: 'string',
    default: 'side-by-side',
    description: 'Diff viewer layout in the review panel',
    group: 'git',
    enum: ['side-by-side', 'inline']
  },
  {
    key: 'git.defaultPullMode',
    valueType: 'string',
    default: 'merge',
    description: 'Default strategy for git pull',
    group: 'git',
    enum: ['merge', 'rebase']
  },
  {
    key: 'git.fetchOnOpen',
    valueType: 'boolean',
    default: true,
    description: 'Auto-fetch remote branches when opening a project',
    group: 'git'
  },
  {
    key: 'git.autoStageOnSave',
    valueType: 'boolean',
    default: false,
    description: 'Automatically stage file changes on save',
    group: 'git'
  },
  {
    key: 'git.history.maxCommits',
    valueType: 'number',
    default: 200,
    description: 'Maximum commits loaded in the Git panel history graph',
    group: 'git',
    min: 50,
    max: 1000
  },
  {
    key: 'git.history.scope',
    valueType: 'string',
    default: 'all',
    description: 'Default scope for the Git history graph',
    group: 'git',
    enum: ['all', 'current', 'local']
  },
  {
    key: 'git.history.showRemoteRefs',
    valueType: 'boolean',
    default: true,
    description: 'Show origin/* branch decorations in the Git history graph',
    group: 'git'
  },

  // ── Timeline ────────────────────────────────────────────────────────────
  {
    key: 'timeline.panelOpen',
    valueType: 'boolean',
    default: false,
    description: 'Whether the Timeline right-side panel is open',
    group: 'general'
  },
  {
    key: 'timeline.panelWidth',
    valueType: 'number',
    default: 320,
    description: 'Width of the Timeline panel in pixels',
    group: 'general',
    min: 200,
    max: 600
  },

  // ── Command Palette ──────────────────────────────────────────────────────
  {
    key: 'commandPalette.maxResults',
    valueType: 'number',
    default: 10,
    description: 'Maximum number of results shown in the command palette',
    group: 'general',
    min: 5,
    max: 50
  },
  {
    key: 'commandPalette.showIcons',
    valueType: 'boolean',
    default: true,
    description: 'Show command icons in the palette list',
    group: 'general'
  },

  // ── Preview ─────────────────────────────────────────────────────────────
  {
    key: 'preview.configs',
    valueType: 'record',
    default: [{ name: 'Dev Server', command: 'npm run dev' }],
    description: 'Named build configurations for the preview dev server',
    group: 'preview'
  },
  {
    key: 'preview.activeConfig',
    valueType: 'string',
    default: 'Dev Server',
    description: 'Name of the currently active preview build config',
    group: 'preview'
  },
  {
    key: 'preview.captureScreenshots',
    valueType: 'boolean',
    default: false,
    description: 'Automatically capture element screenshots during inspection',
    group: 'preview'
  },
  {
    key: 'preview.autoStartOnProjectOpen',
    valueType: 'boolean',
    default: false,
    description: 'Automatically start the preview dev server when a project is opened',
    group: 'preview'
  },

  // ── Context Cards ──────────────────────────────────────────────────────
  {
    key: 'contextCards.maxPinned',
    valueType: 'number',
    default: 5,
    description: 'Maximum number of pinned context cards',
    group: 'contextCards',
    min: 1,
    max: 20
  },
  {
    key: 'contextCards.autoDismissOnSend',
    valueType: 'boolean',
    default: true,
    description: 'Automatically dismiss context cards after sending a message',
    group: 'contextCards'
  },
  {
    key: 'contextCards.defaultPreviewExpanded',
    valueType: 'boolean',
    default: false,
    description: 'Expand the preview pane inside context cards by default',
    group: 'contextCards'
  },

  // ── Panel Defaults ─────────────────────────────────────────────────────
  {
    key: 'panels.defaultVisible.explorer',
    valueType: 'boolean',
    default: true,
    description: 'Show the File Explorer panel on launch when no saved layout exists',
    group: 'panels'
  },
  {
    key: 'panels.defaultVisible.terminal',
    valueType: 'boolean',
    default: true,
    description: 'Show the Terminal panel on launch when no saved layout exists',
    group: 'panels'
  },
  {
    key: 'panels.defaultVisible.timeline',
    valueType: 'boolean',
    default: false,
    description: 'Show the Timeline panel on launch when no saved layout exists',
    group: 'panels'
  },
  {
    key: 'panels.defaultVisible.git',
    valueType: 'boolean',
    default: false,
    description: 'Show the Git panel on launch when no saved layout exists',
    group: 'panels'
  },
  {
    key: 'panels.defaultVisible.editor',
    valueType: 'boolean',
    default: false,
    description: 'Show the Editor panel on launch when no saved layout exists',
    group: 'panels'
  },
  {
    key: 'panels.defaultVisible.markdown',
    valueType: 'boolean',
    default: false,
    description: 'Show the Markdown panel on launch when no saved layout exists',
    group: 'panels'
  },
  {
    key: 'panels.defaultVisible.preview',
    valueType: 'boolean',
    default: false,
    description: 'Show the Preview panel on launch when no saved layout exists',
    group: 'panels'
  },

  // ── Shortcuts (placeholder — WS-D) ──────────────────────────────────────
  {
    key: 'shortcuts',
    valueType: 'record',
    default: {},
    description: 'User shortcut overrides keyed by action ID',
    group: 'shortcuts'
  },

  // ── Layout ───────────────────────────────────────────────────────────────────
  {
    key: 'layout.activePreset',
    valueType: 'string',
    default: 'Building',
    description: 'Active layout preset name (built-in or custom)',
    group: 'layout'
  },
  {
    key: 'layout.customLayouts',
    valueType: 'record',
    default: {},
    description: 'User-saved custom layout snapshots keyed by name',
    group: 'layout'
  },
  {
    key: 'layout.rememberPerProject',
    valueType: 'boolean',
    default: true,
    description: 'Remember the active layout preset separately for each project',
    group: 'layout'
  },

  // ── Chat ─────────────────────────────────────────────────────────────────────
  {
    key: 'chat.defaultModel',
    valueType: 'string',
    default: 'claude-sonnet',
    description: 'Default agent used when opening a new chat session',
    group: 'chat'
  },
  {
    key: 'chat.showThinkingBlocks',
    valueType: 'boolean',
    default: true,
    description: 'Show agent thinking / reasoning blocks in the chat transcript',
    group: 'chat'
  },
  {
    key: 'chat.giphyApiKey',
    valueType: 'string',
    default: '',
    description: 'Optional GIPHY API key used for transcript-only gag GIF search',
    group: 'chat'
  },
  {
    key: 'chat.freshMode',
    valueType: 'boolean',
    default: false,
    description: 'Every send creates a new conversation (Fresh Mode)',
    group: 'chat'
  },
  {
    key: 'chat.maxConversations',
    valueType: 'number',
    default: 50,
    description: 'Maximum conversations retained in the sidebar (oldest pruned first)',
    group: 'chat',
    min: 5,
    max: 500
  },
  {
    key: 'chat.warnOnAgentSwitch',
    valueType: 'boolean',
    default: true,
    description: 'Show a warning when switching agents would break an active resume session',
    group: 'chat'
  },
  {
    key: 'chat.claudeStreamInput',
    valueType: 'boolean',
    default: false,
    description:
      'Pass prompts to Claude Code via --input-format stream-json (experimental — keep off until billing P0 is confirmed)',
    group: 'chat'
  },
  {
    key: 'chat.claudeSessionIdleTimeoutMinutes',
    valueType: 'number',
    default: 30,
    description:
      'Minutes of inactivity before a Claude session is considered idle and a new session ID is issued on the next send',
    group: 'chat',
    min: 1,
    max: 480
  },

  // ── Pi Agent ─────────────────────────────────────────────────────────────
  {
    key: 'pi.models',
    valueType: 'record',
    default: [],
    description:
      'Pi agent model registry — models available as Pi agent entries in the chat model picker',
    group: 'ai'
  },

  // ── AI / Local Models ─────────────────────────────────────────────────────
  {
    key: 'ollama.baseUrl',
    valueType: 'string',
    default: 'http://localhost:11434',
    description: 'Base URL for the Ollama API',
    group: 'ai'
  },
  {
    key: 'ollama.model',
    valueType: 'string',
    default: 'llama3.2',
    description: 'Default Ollama model for all features',
    group: 'ai'
  },
  {
    key: 'ollama.models',
    valueType: 'record',
    default: {},
    description: 'Per-feature model overrides (insights, tabNaming, commitDraft)',
    group: 'ai'
  },

  // ── Wellbeing ───────────────────────────────────────────────────────────────
  {
    key: 'wellbeing.enabled',
    valueType: 'boolean',
    default: false,
    description: 'Enable wellbeing features (reminders, alerts, timers)',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.hydration.enabled',
    valueType: 'boolean',
    default: false,
    description: 'Enable hydration reminders',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.hydration.intervalMinutes',
    valueType: 'number',
    default: 30,
    description: 'Hydration reminder interval in minutes',
    group: 'wellbeing',
    min: 10,
    max: 90
  },
  {
    key: 'wellbeing.hydration.brutalMode',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when hydration reminder fires',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.posture.enabled',
    valueType: 'boolean',
    default: false,
    description: 'Enable posture check reminders',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.posture.intervalMinutes',
    valueType: 'number',
    default: 30,
    description: 'Posture check interval in minutes',
    group: 'wellbeing',
    min: 5,
    max: 120
  },
  {
    key: 'wellbeing.posture.brutalMode',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when posture check fires',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.getUp.enabled',
    valueType: 'boolean',
    default: false,
    description: 'Enable get-up and move reminders',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.getUp.intervalMinutes',
    valueType: 'number',
    default: 60,
    description: 'Get-up reminder interval in minutes',
    group: 'wellbeing',
    min: 15,
    max: 240
  },
  {
    key: 'wellbeing.getUp.brutalMode',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when get-up reminder fires',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.extremeUsage.enabled',
    valueType: 'boolean',
    default: false,
    description: 'Alert after cumulative hours of daily usage',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.extremeUsage.maxHours',
    valueType: 'number',
    default: 8,
    description: 'Hours of cumulative daily usage before alert fires',
    group: 'wellbeing',
    min: 2,
    max: 16
  },
  {
    key: 'wellbeing.extremeUsage.brutalMode',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when extreme usage alert fires',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.toastPosition',
    valueType: 'string',
    default: 'bottom-right',
    description: 'Screen position for wellbeing toast notifications',
    group: 'wellbeing',
    enum: ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right']
  },
  {
    key: 'wellbeing.dynamicTimers',
    valueType: 'record',
    default: {},
    description: 'User-defined custom wellbeing timers (max 5)',
    group: 'wellbeing'
  },

  // ── Insights ───────────────────────────────────────────────────────────────
  {
    key: 'insights.defaultTab',
    valueType: 'string',
    default: 'console',
    description: 'Which tab opens by default in the Insights panel',
    group: 'insights',
    enum: ['console', 'network', 'storage']
  },
  {
    key: 'insights.console.showTimestamps',
    valueType: 'boolean',
    default: true,
    description: 'Show timestamps on console entries',
    group: 'insights'
  },
  {
    key: 'insights.console.preserveLog',
    valueType: 'boolean',
    default: false,
    description: 'Keep console entries across navigations',
    group: 'insights'
  },
  {
    key: 'insights.network.preserveLog',
    valueType: 'boolean',
    default: false,
    description: 'Keep network entries across navigations',
    group: 'insights'
  },

  // ── Widgets ────────────────────────────────────────────────────────────────
  {
    key: 'widgets.enabled',
    valueType: 'record',
    default: {},
    description: 'Per-widget enabled/disabled state. Widgets not listed here default to enabled.',
    group: 'widgets'
  }
] as const
