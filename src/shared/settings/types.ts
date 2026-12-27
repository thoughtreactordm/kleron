// ---------------------------------------------------------------------------
// Shared Settings Types — TypeScript shapes for main, preload, renderer
// ---------------------------------------------------------------------------

import type { DynamicTimerConfig } from '../wellbeing'
import type { TerminalShellId } from '../terminalShell'
import type {
  KanbanBoardGroupBy,
  KanbanBoardStorage,
  KanbanCardProperties,
  KanbanInspectorMode,
  KanbanListGroupBy,
  KanbanViewMode,
  WorkstreamNumberingModel
} from '../kanban'
import type { JiraAuthMode } from '../trackers'
import type { DecisionTransportId } from '../decision/types'
import type { RoutingProfiles } from '../delegate/route'
import type { SettingsSectionId } from './sections'
import type { DarkSurface, ThemeOverrides } from '../theme'
import type { ThemeColorSource } from '../theme/noctalia'
import type { ReasoningEffort } from '../modelCapabilities'
import type { SettingTier, StoredExperienceMode } from './modes'
import type { OllamaModelProfiles } from '../ollamaRuntime'
import type { AgentMemoryLimit } from '../agentMemory'
import type { WidgetDelegateMaxTier } from '../widgets'
import type { HandoffModeSetting } from '../chatHandoff'

export type { HandoffModeSetting }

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

/** Light, dark, or follow the operating system. Dim and OLED refine dark only. */
export type ColorModePreference = 'system' | 'light' | 'dark'

/** Background branding treatment rendered behind the Hub. */
export const HUB_BACKDROP_STYLES = ['halftone', 'static', 'off'] as const
export type HubBackdropStyle = (typeof HUB_BACKDROP_STYLES)[number]

/**
 * How hard the Delegator steers a Claude orchestrator toward the delegate tools.
 * `suggest` exposes the tools but injects no system prompt (description-only);
 * `encourage`/`insist` inject soft vs. imperative `--append-system-prompt`
 * guidance; `force` adds the imperative steer AND disables Claude's native
 * subagent (`Task`) tool so delegation is the only offload path.
 */
export type DelegatorAssertiveness = 'suggest' | 'encourage' | 'insist' | 'force'

/**
 * What the user's Stop does to the `kleron_delegate` jobs the conversation started.
 * - `cancel-all` — abort running jobs and drop queued ones
 * - `cancel-queued` — let running jobs finish, drop queued ones so none starts
 * - `keep` — leave every job alone
 */
export const DELEGATE_STOP_POLICIES = ['cancel-all', 'cancel-queued', 'keep'] as const
export type DelegateStopPolicy = (typeof DELEGATE_STOP_POLICIES)[number]

/**
 * Global chat transcript verbosity — how much agent activity is shown.
 * - `quiet` — messages and rich UI only (hides tool rounds and thinking)
 * - `compact` — compact tool chips; finished rounds auto-collapse into a summary chip
 * - `default` — tool-call cards (follows `chat.tools.autoExpandMode`), hides thinking
 * - `verbose` — full tool-call cards plus the agent's thinking as it arrives
 */
export const CHAT_VERBOSITY_MODES = ['quiet', 'compact', 'default', 'verbose'] as const
export type ChatVerbosityMode = (typeof CHAT_VERBOSITY_MODES)[number]

/**
 * Global chat transcript spacing density.
 * - `tight` — 1x baseline spacing
 * - `cozy` — 1.5x vertical spacing (default)
 * - `spacious` — 2x vertical spacing
 */
export const CHAT_DENSITIES = ['tight', 'cozy', 'spacious'] as const
export type ChatDensity = (typeof CHAT_DENSITIES)[number]

/**
 * Auto-expansion mode for individual tool call cards in the chat transcript.
 * - `active-only` — auto-expand while the tool call is running; auto-collapse when result arrives
 * - `never` — cards stay collapsed by default even while running
 * - `always` — cards stay expanded both while running and after completion
 */
export type ChatToolAutoExpandMode = 'active-only' | 'always' | 'never'

/**
 * What the Chat Rolodex (the quick-jump strip on a chat's right edge) can mark.
 * Each kind has its own `chat.rolodex.marks.<kind>` size setting.
 */
export const CHAT_ROLODEX_KINDS = [
  'user',
  'reply',
  'tools',
  'error',
  'plan',
  'question',
  'diff',
  'artifact',
  'image'
] as const
export type ChatRolodexKind = (typeof CHAT_ROLODEX_KINDS)[number]

/**
 * How a Rolodex mark shows: `off` hides it; small/medium/large set the dot's
 * size and priority. When the strip is crowded, small marks drop first.
 */
export const CHAT_ROLODEX_SIZES = ['off', 'small', 'medium', 'large'] as const
export type ChatRolodexSize = (typeof CHAT_ROLODEX_SIZES)[number]

/**
 * Default working directory a new chat conversation or terminal pins to.
 * - `activeRepo` — the repo the Picker currently points at (a folder or worktree)
 * - `pmRoot` — the project-management root (the opened project folder)
 * Chat pins its choice at conversation creation; a later Picker switch never
 * redirects it. Terminals pin at spawn.
 */
export type WorkingDirScope = 'activeRepo' | 'pmRoot'

/** Highest reasoning effort a chat may send (WS24-9). `unlimited` = no clamp. */
export type ChatEffortCeiling = Exclude<ReasoningEffort, 'none'> | 'unlimited'

/**
 * Sticky last-used composer agent + effort. One settings key (not three)
 * so new chats inherit the pair together. Empty `agentId` means "fall back
 * to `chat.defaultModel`"; empty `effort` means the agent's default.
 * FAFO is not stored here — it never survives a reload.
 */
export interface LastComposerSelection {
  agentId: string
  effort: string
}

// ── Settings schema interface (flat dot-notation keys) ─────────────────────

/** Every user-configurable setting, keyed by flat dot-notation path. */
export interface SettingsSchema {
  // Startup
  /** Reopen the last active project (and its workspace folders) on app launch */
  'startup.reopenLastProject': boolean

  // Onboarding
  /** Whether the first-run onboarding wizard has been completed (suppresses auto-open) */
  'onboarding.completed': boolean
  /** Whether the feature tour has run (fires once on first project open; suppresses re-fire) */
  'onboarding.tourShown': boolean

  // Experience mode (WS24)
  /** Lite / Nimble / Advanced default layer; `unset` until the onboarding gate picks one */
  'experience.mode': StoredExperienceMode

  // General
  /** Delete files immediately without confirmation dialog */
  'general.skipDeleteConfirm': boolean
  /** Warn before checkout when working directory is dirty */
  'general.confirmBeforeCheckout': boolean
  /** Always collapse the top menu bar into a hamburger dropdown, regardless of window width */
  'general.minimalTopMenu': boolean

  // Diagnostics
  /**
   * Enable the diagnostics log (crash capture, console mirroring, renderer
   * health probes). `auto` enables it unless the build is packaged — on by
   * default in dev, off by default in production. `on`/`off` override that
   * for either build type. Takes effect the next time Kleron starts.
   */
  'diagnostics.mode': 'auto' | 'on' | 'off'
  /**
   * Mirror every main-process console.log/info/warn/error line, and the
   * renderer's forwarded console output, into the diagnostics log file. Off
   * keeps crash capture and other diagnostic records working, just without
   * the high-volume console mirroring. Only applies while diagnostics is
   * enabled; takes effect the next time Kleron starts.
   */
  'diagnostics.consoleTee': boolean

  // Bug reporting
  /** GitHub repository (`owner/repo`) where bug reports are filed */
  'bugReport.repo': string
  /** Optional local Kleron git checkout path for read-only diagnosis and isolated fix worktrees */
  'bugReport.localRepoPath': string
  /** Attach a compact Report action to unexpected error toasts */
  'bugReport.showToastAction': boolean

  // Editor
  /** Font stack for the code editor */
  'editor.fontFamily': string
  /** Editor font size in pixels */
  'editor.fontSize': number
  /** Curated syntax colour palette for the CodeMirror editor and Shiki previews */
  'editor.syntaxPalette': string
  /** How new diff tabs render before the per-tab toggle is used */
  'editor.diffLayout': 'inline' | 'sideBySide'
  /** Open a reviewable diff when something outside the editor rewrites an open file */
  'editor.reviewExternalChanges': boolean
  /** How lines wrap in the editor */
  'editor.wordWrap': 'off' | 'on'
  /** Line number display mode */
  'editor.lineNumbers': 'on' | 'off' | 'relative'
  /** Number of spaces per tab stop */
  'editor.tabSize': number
  /** Insert spaces when pressing Tab */
  'editor.insertSpaces': boolean
  /** Enable font ligatures in the code editor */
  'editor.fontLigatures': boolean
  /** When to render whitespace characters */
  'editor.renderWhitespace': 'none' | 'trailing' | 'all'
  /** Editor cursor animation style */
  'editor.cursorBlinking': 'blink' | 'solid'
  /** Show indentation guides */
  'editor.guides.indentation': boolean
  /** Colour indentation guides by nesting level */
  'editor.guides.indentationColors': boolean
  /** Enable code folding */
  'editor.folding': boolean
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
  /** How the line with the cursor is highlighted */
  'editor.renderLineHighlight': 'none' | 'gutter' | 'line' | 'all'
  /** Line height in pixels (0 = derive from font size) */
  'editor.lineHeight': number
  /** Reserve scroll space past the last line */
  'editor.scrollBeyondLastLine': boolean
  /** Auto-close brackets and quotes as you type */
  'editor.autoClosingPairs': boolean
  /** Highlight the bracket matching the one at the cursor */
  'editor.matchBrackets': boolean
  /** Padding above the first line, in pixels */
  'editor.padding.top': number
  /** Padding below the last line, in pixels */
  'editor.padding.bottom': number
  /** Show autocomplete suggestions automatically while typing */
  'editor.quickSuggestions': boolean
  /** Show suggestions when typing trigger characters (e.g. ".") */
  'editor.suggestOnTriggerCharacters': boolean
  /** Whether pressing Enter accepts the selected suggestion */
  'editor.acceptSuggestionOnEnter': boolean
  /** Whether Tab accepts the selected suggestion (otherwise Tab indents) */
  'editor.tabCompletion': boolean
  /** Offer word-based (non-semantic) completions from the current document */
  'editor.wordBasedSuggestions': boolean
  /** Show hover tooltips (types, docs) */
  'editor.hover.enabled': boolean
  /** Delay in ms before the hover tooltip appears */
  'editor.hover.delay': number

  // Language servers (LSP)
  /** Master switch for language-server features */
  'editor.lsp.enabled': boolean
  /** Underline problems the language server reports */
  'editor.lsp.diagnostics': boolean
  /** Include language-server results in the completion popup */
  'editor.lsp.completions': boolean
  /** Ask the language server for hover documentation */
  'editor.lsp.hover': boolean
  /** Ctrl-click (Cmd-click on macOS) a symbol to jump to its definition */
  'editor.lsp.clickToDefinition': boolean
  /** Quiet period in ms before an edit is sent to the language server */
  'editor.lsp.syncDelay': number
  /** Server ids switched off (e.g. 'typescript', 'vue', 'rust-analyzer') */
  'editor.lsp.disabled': string[]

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
  /** Draw the terminal with the WebGL renderer */
  'terminal.gpuAcceleration': boolean
  /** Working directory a new terminal opens in (the active repo, or the PM root) */
  'terminal.defaultCwd': WorkingDirScope

  // Appearance
  /** Light, dark, or follow the operating system */
  'appearance.colorMode': ColorModePreference
  /** Built-in theme id (see `BUILT_IN_THEMES`). An unknown id shows the default and is kept. */
  'theme.name': string
  /** Active custom theme file id in `<userData>/themes/`, or null when using a built-in theme. */
  'theme.activeCustomId': string | null
  /** Optional Linux desktop palette; saved Kleron colors remain untouched. */
  'theme.colorSource': ThemeColorSource
  /** Seed the primary color from the operating system's accent color. */
  'theme.systemAccent': boolean
  /** How deep dark surfaces sit — default, dim (one step deeper) or OLED true black. Dark only. */
  'theme.darkSurface': DarkSurface
  /** User token overrides over the selected theme, keyed by token id (see `PUBLIC_TOKENS`). */
  'theme.overrides': ThemeOverrides
  /** Master kill-switch for the managed custom CSS override layer (spec-themes-2 TH4). */
  'theme.customCssEnabled': boolean
  /** Custom CSS override stylesheet injected after base tokens and Polish when enabled. */
  'theme.customCss': string
  /** Curated ANSI color palette for the terminal */
  'appearance.terminalAnsiPalette': string
  /** UI zoom level */
  'appearance.uiScale': number
  /** Polish: soft surface shadows, grounded press settle, and recessed fields */
  'appearance.polish.depth': boolean
  /** Polish: hue-matched lit top edges, subtle tonal control shading, and focus halo */
  'appearance.polish.sheen': boolean
  /** Polish: frosted overlays and translucent window backing behind panels */
  'appearance.polish.glass': boolean
  /** Glass sub-setting: allow the window canvas behind panels to become translucent */
  'appearance.polish.glassCanvas': boolean
  /** Glass sub-setting: opacity percentage (0–100) of the themed canvas tint over the window */
  'appearance.polish.glassCanvasOpacity': number
  /** Background branding treatment behind the Hub: shimmering hex halftone, static logos, or off */
  'appearance.hubBackdrop': HubBackdropStyle
  // Explorer
  /** Hide git-ignored files and folders from the File Explorer tree outright, rather than dimming them */
  'explorer.hideIgnoredFiles': boolean
  /** Most matches a workspace search returns before it stops */
  'explorer.search.maxResults': number
  /** Seconds a deleted Explorer item can be restored with Undo before it goes to the OS trash */
  'explorer.deleteUndoSeconds': number

  /** User shortcut overrides keyed by ShortcutAction ID (see src/shared/shortcuts.ts) */
  shortcuts: Record<string, string>

  // Preview / Browser
  /** Capture element screenshots during picker inspections */
  'preview.captureScreenshots': boolean
  /** Automatically start the Browser dev server when a project is opened */
  'preview.autoStartOnProjectOpen': boolean
  /** Which folder the Browser dev server targets: the active repo (Picker) or the PM root */
  'preview.defaultCwd': WorkingDirScope
  /** Page zoom new Browser sessions start at (1 = 100%) */
  'preview.defaultZoom': number
  /** Where Insights docks inside the Browser panel by default */
  'browser.insightsDefaultDock': 'bottom' | 'right'
  /** Max live Browser tabs kept warm in memory before hibernating inactive tabs */
  'browser.maxWarmTabs': number
  /** Capture rate (Hz) for Browser micro-recordings (10 or 15 fps) */
  'browser.microRecordingFps': 10 | 15
  /** Maximum capture length (seconds) for Browser micro-recordings (3–15) */
  'browser.microRecordingMaxSeconds': number

  // Context Cards
  /** Maximum number of pinned context cards */
  'contextCards.maxPinned': number
  /** Automatically dismiss context cards after sending a message */
  'contextCards.autoDismissOnSend': boolean

  // Media Panel (rich controls — WS9-8)
  /** Number of bars drawn in the audio waveform visualization */
  'media.waveformResolution': number
  /** Default playback speed multiplier applied to audio/video (0.5–2.0) */
  'media.defaultPlaybackSpeed': number

  // History Panel (commit graph — WS19-17)
  /** Which refs the commit graph walks: every ref, local branches + tags, or HEAD only */
  'git.history.scope': 'all' | 'local' | 'current'
  /** Most commits the graph loads (newest first) */
  'git.history.maxCommits': number

  // Hub (spec-hub H6, H15)
  /** The Hub's Spaces column is full width (off → folded to the strip; managed from the logo, not edited here) */
  'hub.columnExpanded': boolean
  /** The Hub's right column (Needs you, Familiar) is open (off → Familiar's glyph; managed from the column, not edited here) */
  'hub.rightColumnExpanded': boolean
  /** The Spaces strip is open in a space, across switches and restarts (managed from the logo, not edited here) */
  'hub.stripOpen': boolean
  /** Spaces whose panel grid stays mounted: the shown one and the most recently shown (spec-hub H21) */
  'hub.warmSpaces': number

  // Layout
  /** Active layout preset name (Chat Mode seed / Chat Mode active preset) */
  'layout.activePreset': string
  /**
   * Workspace mode used on first launch when no mode has been stored yet.
   * After the first session, the stored current mode wins.
   */
  'layout.defaultMode': 'chat' | 'editor'
  /** User-saved custom layout snapshots keyed by name (Chat Mode) */
  'layout.customLayouts': Record<string, object>
  /** User-saved custom layout snapshots for Editor Mode */
  'layout.editorCustomLayouts': Record<string, object>
  /** Saved popout window bounds keyed by panel ID */
  'layout.popoutBounds': Record<string, { x: number; y: number; width: number; height: number }>
  /** Offer Editor Mode (toggle, command, shortcut). Off pins the workspace to Chat Mode (WS24-3) */
  'layout.allowEditorMode': boolean
  /** Chat → Editor Mode: keep the active chat open as a panel beside the editor (Q7) */
  'workspace.chatToEditKeepChat': boolean
  /** Editor → Chat Mode: put the live or most recent chat into the chat zone (Q7) */
  'workspace.editToChatFocusLatest': boolean
  /** Whether a panel newly pinned to an edge group starts in auto-hide (hover to reveal) */
  'layout.edgeAutoHide': boolean

  // Panels — availability (WS24-2). Off removes the panel everywhere it can be opened.
  'panels.enabled.editor': boolean
  'panels.enabled.terminal': boolean
  'panels.enabled.git': boolean
  'panels.enabled.preview': boolean
  'panels.enabled.agents': boolean
  'panels.enabled.insights': boolean
  'panels.enabled.media': boolean
  'panels.enabled.wellbeing': boolean
  'panels.enabled.widget': boolean

  // Workspaces
  /** Allow multi-folder workspaces (add/remove folders, switch active repo, workspace files) (WS24-10) */
  'workspaces.enabled': boolean

  // Chat
  /** Default agent ID used when opening a new chat session */
  'chat.defaultModel': string
  /** Working directory a new conversation pins at creation (the active repo, or the PM root) */
  'chat.defaultCwd': WorkingDirScope
  'chat.autoTitleRemote': boolean
  /** Show the provider's plan windows (session / weekly / per-model quota / credits) in the chat HUD */
  'chat.hud.providerUsage': boolean
  /** Show plan usage (windows or credit balance) per signed-in provider on the bottom bar, polled in the background */
  'chat.hud.bottomBarUsage': boolean
  /** Compactions in one chat before the HUD nudges toward a fresh chat (spec-chat-compaction CC3) */
  'chat.compaction.driftWarningCount': number
  /** Prune old tool output and fold old turns into a checkpoint summary on HTTP and local Ollama chats (spec-chat-compaction CC5) */
  'chat.compaction.httpEnabled': boolean
  /** Share of the context window at which an HTTP/Ollama chat folds old turns into a checkpoint (0.5–0.95) */
  'chat.compaction.httpTriggerRatio': number
  /** Recent tool rounds whose full output an HTTP/Ollama chat keeps when it prunes old tool output */
  'chat.compaction.httpKeepToolTurns': number
  /**
   * Run `claude auth status` and `claude -p /usage` for Claude's plan usage, and check
   * the plan name against the account profile in `.claude.json`. Off: none of it happens.
   */
  'usage.readLogin.claude': boolean
  /**
   * Run `codex login status` and read Codex's session logs for its plan usage.
   * Off: neither happens.
   */
  'usage.readLogin.codex': boolean
  /**
   * Run `agy usage --json` (agy's own Google login) for Antigravity's plan usage.
   * Off: agy is never run for usage.
   */
  'usage.readLogin.antigravity': boolean
  /** Maximum number of conversations to retain in the sidebar (oldest pruned first) */
  'chat.maxConversations': number
  /**
   * How many recent messages to hydrate and render per conversation (WS20-9).
   * Only this many mount on open; a "Show earlier messages" affordance fetches
   * older pages of the same size on demand. Also the DB read page size.
   */
  'chat.messageWindowSize': number
  /** Automatically carry conversation context when switching agents mid-chat */
  'chat.handoff.enabled': boolean
  /** How context is carried on mid-chat agent switch: auto, verbatim, or summary */
  'chat.handoff.mode': HandoffModeSetting
  /** Max estimated tokens to inject verbatim before switching to a summarized brief and recent tail */
  'chat.handoff.verbatimTokenBudget': number
  /** Number of most recent turns kept verbatim when a handoff is summarized */
  'chat.handoff.keepRecentTurns': number
  /** Pass input to Claude Code via --input-format stream-json (experimental — requires billing P0 confirmation before enabling) */
  'chat.claudeStreamInput': boolean
  /** Show Claude replies in the chat as they are written; the parser decides per content block, so it applies to live sessions */
  'chat.claudeStreamReplies': boolean
  /** Minutes of inactivity before a Claude session is considered idle and a new session ID is issued */
  'chat.claudeSessionIdleTimeoutMinutes': number
  /** Sticky default permission mode for Claude stream chats (composer Default/Auto/Plan toggle) */
  'chat.permissionMode': 'default' | 'auto' | 'plan'
  /**
   * Last composer agent + effort. New chats inherit this instead of resetting
   * to `chat.defaultModel`. Empty `agentId` falls back to `chat.defaultModel`;
   * empty `effort` means the agent's default. FAFO is intentionally omitted —
   * it never survives a reload.
   */
  'chat.lastComposerSelection': LastComposerSelection
  /** Global chat transcript verbosity (tool/thinking visibility) */
  'chat.verbosityMode': ChatVerbosityMode
  /** Global chat transcript spacing density (tight = 1x, cozy = 1.5x, spacious = 2x) */
  'chat.density': ChatDensity
  /** Send queued messages automatically when a turn finishes (off = hold them until pushed) */
  'chat.queue.autoSend': boolean
  /** Open subagent cards in the transcript expanded (prompt, activity, result) instead of collapsed */
  'chat.subagents.expandByDefault': boolean
  /** Auto-expansion mode for tool-call cards (active-only = expand while running, collapse on result) */
  'chat.tools.autoExpandMode': ChatToolAutoExpandMode
  /** Most recent tool calls shown per message round; earlier ones fold behind a toggle (Kleron calls never fold) */
  'chat.tools.maxVisibleCalls': number
  /** Show the Chat Rolodex: a strip of jump-to dots on the chat's right edge */
  'chat.rolodex.enabled': boolean
  /** Rolodex mark size per content kind (off hides the kind) */
  'chat.rolodex.marks.user': ChatRolodexSize
  'chat.rolodex.marks.reply': ChatRolodexSize
  'chat.rolodex.marks.tools': ChatRolodexSize
  'chat.rolodex.marks.error': ChatRolodexSize
  'chat.rolodex.marks.plan': ChatRolodexSize
  'chat.rolodex.marks.question': ChatRolodexSize
  'chat.rolodex.marks.diff': ChatRolodexSize
  'chat.rolodex.marks.artifact': ChatRolodexSize
  'chat.rolodex.marks.image': ChatRolodexSize
  /** Allow more than one open chat; off swaps the chat zone's conversation instead (WS24-3) */
  'chat.allowMultipleChats': boolean
  /** Display a chat group's icon and subtle color tint on open chat tabs from that group */
  'chat.showGroupIconOnTabs': boolean
  /** Offer "Spin off side chat" on replies, tool results, errors and code blocks (WS65-3) */
  'chat.showSpinOffActions': boolean
  /** Offer FAFO (run in the checkout). Off forces every chat into a worktree (WS24-9) */
  'chat.allowFafo': boolean
  /** Show the composer effort picker. Hidden → chats send `chat.effortCeiling` (WS24-9) */
  'chat.showEffortPicker': boolean
  /** Highest effort any send path may use, clamped per brand (WS24-9) */
  'chat.effortCeiling': ChatEffortCeiling
  /** Offer the Auto permission mode. Off → a stored `auto` resolves to `default` (WS24-9) */
  'chat.allowAutoPermission': boolean

  // Chat — Artifacts (.kleron/artifacts/ agent-authored documents)
  /** Expose the `kleron_create_artifact` tool / `create_artifact` marker verb and the Artifact panel */
  'artifacts.enabled': boolean
  /**
   * Hosts an HTML artifact may load from. Everything not listed is cancelled,
   * and `file://` / localhost are refused regardless of what is listed here.
   */
  'artifacts.networkAllowlist': string[]
  /** Executor the artifact "Refine with…" action opens on (a `EXECUTOR_IDS` value) */
  'artifacts.refineExecutor': string
  /** Model that executor refines with — a catalog agent id, or `<brand>:<model>` for a delegate */
  'artifacts.refineAgent': string
  /**
   * Codex Cloud environment id for `codex cloud exec --env` when Refine runs
   * on the codex-cloud executor. Discover via interactive `codex cloud`.
   */
  'artifacts.codexCloudEnvId': string

  // Chat — Speech (TTS/STT)
  /** Master toggle — all chat speech features are disabled when false */
  'chat.speech.enabled': boolean
  /** Enable reading assistant messages aloud */
  'chat.speech.tts.enabled': boolean
  /** Text-to-speech provider (`system` = Web Speech, `piper` = bundled offline engine) */
  'chat.speech.tts.provider': 'system' | 'piper'
  /** Selected voice id (provider-native; empty = provider default) */
  'chat.speech.tts.voice': string
  /** Normalized speech playback rate (0.5–2.0) */
  'chat.speech.tts.rate': number
  /** Enable dictating chat prompts via speech-to-text */
  'chat.speech.stt.enabled': boolean
  /** Speech-to-text provider (`system` = Web Speech, `whisper` = bundled offline engine) */
  'chat.speech.stt.provider': 'system' | 'whisper'
  /** Spoken language for transcription (`auto` or a language code like `en`) */
  'chat.speech.stt.language': string
  /** Whisper model id (e.g. `tiny`, `base`, `small.en`) */
  'chat.speech.stt.model': string
  /** Escape hatch: path to a user-provided whisper-cli binary (empty = bundled) */
  'chat.speech.stt.binaryPath': string
  /** Escape hatch: path to a user-provided GGML model file (empty = managed download) */
  'chat.speech.stt.modelPath': string

  // Agents — Kleron MCP bridge (runtime adapter)
  /** Attach Kleron's internal MCP server to agent CLI sessions (parity + app tools) */
  'agents.mcp.enabled': boolean
  /** Minutes a blocking agent question (kleron_ask_user etc.) waits for a user response */
  'agents.mcp.interactionTimeoutMinutes': number
  /** Seconds before a blocking question releases the agent's tool call (must stay under its MCP client timeout) */
  'agents.mcp.interactionAckSeconds': number
  /** Pass --strict-mcp-config to Claude so only Kleron's MCP server loads (hermetic runs) */
  'agents.mcp.strictClaudeConfig': boolean
  /** Tool names auto-approved without a permission card (gated kleron_* domain tools) */
  'agents.mcp.alwaysAllow': string[]
  /** Generalize plan mode to non-Claude brands via prompt discipline + kleron_propose_plan */
  'agents.planFlow.enabled': boolean
  /** Show a live list of the agent's in-flight background tasks on Agents-panel run cards */
  'agents.showBackgroundTasks': boolean
  /** Per-agent memory cap on Linux (systemd user scope); 'auto' uses 25% of RAM, 'off' disables containment */
  'agents.memoryLimit': AgentMemoryLimit
  /** Agents wide table: which row values get their own column when there's room (toolbar-managed, not edited here) */
  'agents.tableColumns': Record<string, boolean>
  /** Sampling temperature for the in-process HTTP-agentic chat loop (ollama/openrouter/kimi) */
  'agents.httpAgentic.temperature': number
  /** Expose the Delegator tools (kleron_delegate*) so orchestrators can delegate bounded subtasks to other or smart-routed models */
  'agents.delegator.enabled': boolean
  /** Default delegate model as a brand-qualified id (e.g. "ollama:qwen3:8b" or "claude:haiku"); per-call model overrides it */
  'agents.delegator.defaultDelegate': string
  /** How hard to steer orchestrators (Claude, Antigravity, Kiro) toward the delegate tools */
  'agents.delegator.assertiveness': DelegatorAssertiveness
  /**
   * Optional wiki document name (e.g. "delegation-playbook") containing local
   * delegation rules. When set and present in the project wiki (and wiki is
   * enabled), Kleron steers orchestrators to read it before delegating.
   */
  'agents.delegator.playbookWikiDoc': string
  /** What the user's Stop does to the conversation's running and queued delegate jobs */
  'agents.delegator.onStop': DelegateStopPolicy
  /** Let delegates run shell commands (`bash`); off → refused. Writes/edits are always allowed, confined to the project root */
  'agents.delegator.allowBash': boolean
  /** Commands a delegate shell may run (token-boundary prefixes). Hard denials (git, rm, curl, interpreters, package installs) and the no-metacharacter / in-project-path rules still apply on top */
  'agents.delegator.commandAllowlist': string[]
  /** Wall-clock ceiling for one delegate job, in minutes. A shorter per-call `timeoutSeconds` still wins */
  'agents.delegator.timeoutMinutes': number
  /** Stop a delegate that shows no activity (tokens, tool calls, CLI events) for this many seconds; 0 = off. HTTP-agentic delegates pause it while a tool runs */
  'agents.delegator.idleTimeoutSeconds': number
  /** Tool rounds an Ollama, OpenRouter or Vercel Gateway delegate may take before it must answer from what it has */
  'agents.delegator.maxIterations': number
  /** Auto-route `kleron_delegate` calls that omit `model` through the tier ladder (WS23-8) */
  'agents.delegator.router.enabled': boolean
  /** Routing profiles keyed by id: each a tier ladder plus its tuning knobs */
  'agents.delegator.router.profiles': RoutingProfiles
  /** Id of the profile a call routes through when it names none */
  'agents.delegator.router.activeProfile': string
  /** Per-conversation delegate spend (USD) after which auto-routing clamps to ≤ cheap; 0 = off */
  'agents.delegator.router.sessionBudgetUsd': number
  /** Delegate spend (USD) across projects since local midnight after which auto-routing clamps to ≤ cheap; 0 = off */
  'agents.delegator.router.dailyBudgetUsd': number
  /** Expose the diagnostic kleron_delegate_route MCP tool (what the router would pick, without running). Default off (WS23-12) */
  'agents.delegator.router.exposePreviewTool': boolean
  /** Let agents observe/drive the live preview — navigate it within the dev-server origin, screenshot it, read its console/network (WS18) */
  'agents.preview.control': boolean
  /** Let agents run arbitrary JS in the preview page (kleron_preview_evaluate). Triple-gated: needs preview.control on, this on, and a per-session grant. Default off (WS18-3) */
  'agents.preview.allowEvaluate': boolean
  /** Let agents click/type/press/hover/scroll in the preview (kleron_preview_click/type/press/hover/scroll). Triple-gated: needs preview.control on, this on, and its own per-session input grant. Default off (WS18-4) */
  'agents.preview.allowInput': boolean

  // Agents — Codex
  /** Multi-turn Codex chat via `codex exec resume` (off → one-shot per message) */
  'chat.codexMultiTurn': boolean
  /**
   * Run Codex chat turns in Codex's workspace-write sandbox instead of
   * `--dangerously-bypass-approvals-and-sandbox` (provider terms audit §7 item 8).
   */
  'chat.codexSandbox': boolean
  /** Add `--sandbox enabled` to Cursor chat turns, which run with `--force`. */
  'chat.cursorSandbox': boolean

  // Project Management — Kanban (.kleron/ store)
  /** Expose the git-tracked kanban store and its `kleron_kanban_*` agent tools */
  'kanban.enabled': boolean
  /** Create `.kleron/board.json` automatically when a project without one is opened */
  'kanban.autoInitBoard': boolean
  /** Show the triage section in the Kanban panel (cards with status=triage) */
  'kanban.showTriageSection': boolean
  /** Confirm before deleting a kanban card */
  'kanban.confirmCardDelete': boolean
  /** Move a card's bound worktree merge → its card to `done` automatically */
  'kanban.autoDoneOnMerge': boolean
  /** Move a card to `in-progress` automatically when it is kicked off */
  'kanban.moveToInProgressOnKickoff': boolean
  /** Which metadata properties each kanban card surfaces on the board */
  'kanban.cardProperties': KanbanCardProperties
  /** Column IDs hidden from the board view (toggled from the toolbar's Columns menu) */
  'kanban.hiddenColumns': string[]
  /** Column IDs collapsed to slim vertical rails on the board */
  'kanban.collapsedColumns': string[]
  /** Optional in-column grouping on the board */
  'kanban.boardGroupBy': KanbanBoardGroupBy
  /** Grouping mode for the fluid List view (`status` or `workstream`) */
  'kanban.listGroupBy': KanbanListGroupBy
  /** Active Kanban layout — board columns or fluid grouped list */
  'kanban.viewMode': KanbanViewMode
  /** How the card inspector docks inside the Kanban panel (`bottom` split or `push` full-canvas) */
  'kanban.inspectorMode': KanbanInspectorMode
  /** Persisted percentage height of the bottom inspector pane in vertical USplitter */
  'kanban.inspectorBottomSize': number
  /** Persisted percentage width of the editorial pane inside the horizontal inspector USplitter */
  'kanban.inspectorBodySplitSize': number
  'kanban.suggestChecks': boolean
  'kanban.checksSuggestionDismissed': string[]
  /** Block configured `.kleron/checks.json` commands in the agent's shell while working a card (C7) */
  'kanban.blockShellChecks': boolean
  /** Default git storage mode for newly initialized boards (spec-kanban-v2 V6) */
  'kanban.defaultBoardStorage': KanbanBoardStorage
  /** Projects whose "Keep this board local?" migration banner was dismissed */
  'kanban.localBoardBannerDismissed': string[]

  // Prose panel (WS27)
  /** Show the Prose navigator rail (left column) */
  'prose.rails.navigator': boolean
  /** Show the Prose table-of-contents rail (right column) */
  'prose.rails.toc': boolean
  /** Where `.md` files outside pinned folders and the wiki vault open */
  'prose.openIn': 'prose' | 'editor'
  /** Write Prose docs automatically after an idle pause, on blur and on tab switch */
  'prose.autosave': boolean
  /** Idle time in ms before a Prose autosave */
  'prose.autosaveDelayMs': number
  /** List `assets/` folders (pasted and dropped images) in the Prose navigator */
  'prose.navigator.showAssets': boolean
  /** Offer inline AI actions (rewrite, expand, summarize, continue) in Prose docs */
  'prose.ai.enabled': boolean

  // Project Management — Wiki (.kleron/wiki/ vault)
  /** Enable the wiki vault and its `kleron_wiki_*` agent tools */
  'wiki.enabled': boolean
  /** Lazy-create `.kleron/wiki/` on first write (never on read) */
  'wiki.autoCreateVault': boolean
  /** Per-doc char cap when expanding wikilinks into card kickoff payloads */
  'wiki.kickoffLinkExpansionLimit': number
  /** View mode a wiki doc opens in by default (WikiPanel) */
  'wiki.defaultMode': 'read' | 'edit'
  /** Show the table-of-contents rail in the wiki read view */
  'wiki.showToc': boolean
  /** Show the frontmatter metadata rail in the wiki read view */
  'wiki.showMeta': boolean
  /** Show the backlinks footer in the wiki read view */
  'wiki.showBacklinks': boolean

  // Project Management — Workstreams (.kleron/workstreams.json registry)
  /** Enable workstreams — higher-order grouping buckets that give cards a stable tag (e.g. WA-12) */
  'workstreams.enabled': boolean
  /** Display noun for a workstream (e.g. Workstream, Phase, Epic) */
  'workstreams.typeName': string
  /** Tag prefix prepended to a workstream's generated suffix (e.g. "W" → WA) */
  'workstreams.typeInitial': string
  /** How a workstream's tag suffix is generated (alpha base-26, integer, or decimal) */
  'workstreams.numberingModel': WorkstreamNumberingModel
  /** Require every card to be assigned to a workstream */
  'workstreams.forceAssignment': boolean
  /** Allow individual projects to override these global workstream defaults via .kleron/workstreams.json */
  'workstreams.allowProjectOverride': boolean
  /** Collapsed group keys in the List view (header/toolbar-managed, not edited here) */
  'workstreams.streamsCollapsed': string[]

  // Project Management — External Trackers (spec-kanban-v2 §5, §9)
  /** Enable pull-only external tracker intake (Jira, GitHub Issues, Linear, Link-only) */
  'trackers.enabled': boolean
  /** Jira site base URL (e.g. https://company.atlassian.net or a Server/DC host) */
  'trackers.jira.baseUrl': string
  /** Jira auth flavor: Cloud REST v3 (email + API token) or Server/DC PAT */
  'trackers.jira.authMode': JiraAuthMode
  /** Account email paired with Jira Cloud API token */
  'trackers.jira.email': string
  /** Jira Cloud API token or Server/DC Personal Access Token (encrypted at rest) */
  'trackers.jira.token': string
  /** Optional GitHub PAT fallback when gh CLI auth is unavailable (encrypted at rest) */
  'trackers.github.token': string
  /** Personal Linear API key for read-only GraphQL queries (encrypted at rest) */
  'trackers.linear.apiKey': string

  // Project Management — Archive (.arch/ soft-delete)
  /** Soft-delete wiki docs into `.kleron/wiki/.arch/` instead of unlinking */
  'archive.wiki': boolean
  /** Soft-delete kanban cards into `.kleron/board/.arch/` instead of unlinking */
  'archive.kanban': boolean

  // Dependencies / feature gating
  /**
   * When true (default), agent brands and speech engines whose CLI/binary is
   * not detected on this machine are shown disabled with an install hint. When
   * false, dependency detection is ignored and every option is enabled.
   */
  'dependencies.gatingEnabled': boolean

  // Model picker preferences (WS58)
  /** Ordered list of composite agent/model IDs starred in the model picker */
  'models.favorites': string[]
  /** MRU list of recently selected agent/model IDs (max 5 persisted) */
  'models.recent': string[]
  /** Custom brand key order for the model picker rail */
  'models.brandOrder': string[]
  /** Brand keys hidden from the model picker rail and default search */
  'models.hiddenBrands': string[]

  // AI / Local Models
  /** Base URL for the Ollama API */
  'ollama.baseUrl': string
  /** Default Ollama model for all features */
  'ollama.model': string
  /** Per-feature model overrides */
  'ollama.models': Record<string, string>
  /** Context window (num_ctx) for the agentic chat loop — larger keeps multi-turn history */
  'ollama.numCtx': number
  /** How long Ollama keeps a model loaded after a request (`keep_alive`); 'default' leaves it to Ollama */
  'ollama.keepAlive': string
  /** Per-model runtime profiles (context, GPU layers, reasoning, sampling), keyed by model name */
  'ollama.modelProfiles': OllamaModelProfiles

  // Remote HTTP-agentic providers (WS2-8). apiKey values are encrypted at rest
  // via SecretsService — the renderer only ever sees a redacted empty string.
  /** OpenRouter API key (encrypted at rest) */
  'openrouter.apiKey': string
  /** Anthropic API key Familiar runs bill Claude to, never chats (encrypted at rest) */
  'anthropic.apiKey': string
  /** OpenRouter API base URL */
  'openrouter.baseUrl': string
  /** Optional HTTP-Referer for OpenRouter app attribution */
  'openrouter.referer': string
  /** Optional X-Title / app title for OpenRouter app attribution */
  'openrouter.title': string
  /** Vercel AI Gateway API key (encrypted at rest) */
  'vercelGateway.apiKey': string
  /** Vercel AI Gateway base URL */
  'vercelGateway.baseUrl': string
  /** TypeSafe API key for the Jev decision model (encrypted at rest) */
  'typesafe.apiKey': string
  /**
   * Informed opt-in for Antigravity (WS40-2, WS40-5). Off hides the brand and
   * never spawns `agy`.
   */
  'antigravity.enabled': boolean
  /** How long (ms) an `agy acp` turn may go without progress before it is cancelled. */
  'antigravity.turnTimeoutMs': number
  /**
   * Suspend the turn inactivity timeout while an Antigravity tool call or
   * background task is actively running, so long builds/scans/subagents are
   * not cancelled mid-flight.
   */
  'antigravity.suspendTimeoutDuringTools': boolean
  /**
   * Cap (MB) on any Antigravity background task log (`task-*.log`) before Kleron
   * cancels the turn to guard against Antigravity's log-rewrite SSD wear bug.
   * 0 disables the check.
   */
  'antigravity.taskLogMaxMb': number
  /**
   * How Kleron signs `agy acp` in (WS40-3, WS40-5): the Google sign-in `agy`
   * already has (a subscription: chat only), a Gemini API key, or Vertex
   * (Application Default Credentials). Only the last two run delegates.
   */
  'antigravity.apiAuth': 'google' | 'api-key' | 'vertex'
  /** Gemini API key for `agy acp` (encrypted at rest). */
  'antigravity.geminiApiKey': string
  /**
   * Stall watchdog (ms) for a Kiro ACP prompt that never settles while the
   * process stays alive. The turn is cancelled and surfaced as an error.
   */
  'kiro.turnTimeoutMs': number
  /** Minutes a Kiro conversation's ACP process may sit idle before it is reaped (resumed on the next send). */
  'kiro.idleTimeoutMinutes': number
  /**
   * Stall watchdog (ms) for a Muse ACP prompt that never settles while the
   * process stays alive. The turn is cancelled and surfaced as an error.
   */
  'muse.turnTimeoutMs': number
  /**
   * Suspend the turn inactivity timeout while a Muse tool call is running,
   * so a long shell command, build or test run is not cancelled at the
   * timeout just because the agent sends nothing until the tool returns.
   */
  'muse.suspendTimeoutDuringTools': boolean
  /** Minutes a Muse conversation's ACP process may sit idle before it is reaped (resumed on the next send). */
  'muse.idleTimeoutMinutes': number
  /**
   * When OS encryption (Electron safeStorage / keyring) is unavailable, store
   * provider API keys as prefixed plaintext in settings.json. Off → refuse to save.
   */
  'secrets.allowPlaintextFallback': boolean

  // Decision service (WS23-2) — Jev typed decisions via TypeSafe / Vercel / OpenRouter
  /** Transport order; only transports with a key are tried */
  'decision.transports': DecisionTransportId[]
  /** Logical decision model id, mapped per transport */
  'decision.model': string
  /** Per-transport-attempt timeout (ms) */
  'decision.timeoutMs': number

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
  /** User-defined dynamic timers (max 5) */
  'wellbeing.dynamicTimers': Record<string, DynamicTimerConfig>

  // Notifications (WS34) — toast placement and the app-wide OS channel
  /** Screen position for every in-app toast */
  'notifications.toastPosition':
    'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right'
  /** Raise OS notifications for background events */
  'notifications.os.enabled': boolean
  /** Only while no Kleron window is focused, or always */
  'notifications.os.when': 'unfocused' | 'always'
  /** A permission prompt, ask_user, or a Familiar approval or parked run waits on you */
  'notifications.os.attention': boolean
  /** A chat turn finished */
  'notifications.os.turnComplete': boolean
  /** A chat turn ended in an agent error */
  'notifications.os.turnError': boolean
  /** Other Familiar notices (the brief) */
  'notifications.os.familiar': boolean
  /** Wellbeing reminders and timers */
  'notifications.os.wellbeing': boolean
  /** Push events to an ntfy-compatible relay (N3); content follows N7 */
  'notifications.ntfy.enabled': boolean
  /** Push while away (locked or idle), while no Kleron window is focused, or always */
  'notifications.ntfy.when': 'away' | 'unfocused' | 'always'
  'notifications.ntfy.attention': boolean
  'notifications.ntfy.turnComplete': boolean
  'notifications.ntfy.turnError': boolean
  'notifications.ntfy.familiar': boolean
  'notifications.ntfy.wellbeing': boolean
  /** The relay's server URL; empty is https://ntfy.sh (secret) */
  'notifications.ntfy.server': string
  /** The ntfy topic to publish to (secret) */
  'notifications.ntfy.topic': string
  /** Optional access token for the relay (secret) */
  'notifications.ntfy.token': string

  // Insights
  /** Which tab opens by default in the Insights panel */
  'insights.defaultTab': 'console' | 'network' | 'storage' | 'a11y'

  // Widgets
  /** Per-widget enabled state. Widgets default to enabled unless explicitly set to false. */
  'widgets.enabled': Record<string, boolean>
  /**
   * Widget dev mode (WS3-21): record each custom widget's console, errors and
   * unhandled rejections, turn on `kleron.log`, and give agents the
   * `kleron_widget_reload` and `kleron_widget_logs` tools.
   */
  'widgets.devMode': boolean
  /**
   * Global kill switch for widget companion backends (WS55). Per-widget consent
   * is still required; turning this off stops and blocks all companion backends.
   */
  'widgets.allowBackends': boolean
  /**
   * Global ceiling on model tier for read-only widget delegate runs (WS55).
   * Clamps any higher `maxTier` requested by a widget manifest.
   */
  'widgets.delegateMaxTier': WidgetDelegateMaxTier

  // Familiar (WS37) — the squad: each Familiar owns a domain
  /** Run the Familiar squad (WS37): its roster, jobs and schedules */
  'familiar.enabled': boolean
  // Familiar squad (WS37, spec-familiar-squad §5): defaults with no ceilings (R7)
  /** Most domains switched on at once */
  'familiar.squad.maxDomains': number
  /** Most jobs running at once across the squad */
  'familiar.squad.maxConcurrent': number
  /** Shared weekly spend for API-billed brands, in USD */
  'familiar.squad.allowanceUsdPerWeek': number
  /** Nothing new starts once a subscription window is this full (0–1) */
  'familiar.squad.quotaReserve': number
  /** Attempts a job gets before it is stuck */
  'familiar.squad.maxTries': number
  /** Jev routes a card on its own above this confidence (0–1); below it, it asks */
  'familiar.squad.routingConfidence': number
  /** A Familiar's Hub thread is compacted past this many tokens (R25) */
  'familiar.squad.threadTokenBudget': number
  /** Queue scheduled triggers and Agent To Do cards while paused (SH3) */
  'familiar.squad.queueWhilePaused': boolean
  /** Let Familiar avatars subtly tilt and look toward your cursor when nearby */
  'familiar.avatarGaze': boolean
  /** Default agent/model id for Familiar Squad jobs & threads (SH5, SH6) */
  'familiar.squad.defaultAgent': string
  /** Default reasoning effort for Familiar Squad jobs & threads, or null for provider default (SH5, SH7) */
  'familiar.squad.defaultEffort': ReasoningEffort | null
  /** Route Familiar Squad jobs through Smart Routing between Card and Familiar Default (SH5) */
  'familiar.squad.smartRouting': boolean
  // Squad events off-desk (WS37-25, spec-familiar-squad §8, U32): one set for ntfy and the chat app
  /** A Familiar asks you something */
  'familiar.notify.needsYou': boolean
  /** Orin's morning pass is ready */
  'familiar.notify.brief': boolean
  /** A job finished */
  'familiar.notify.done': boolean
  /** A job ran out of tries */
  'familiar.notify.stuck': boolean
  /** Closing the window hides it to the tray while Familiar is on (Linux, Windows) */
  'familiar.closeToTray': boolean
  /** Start Kleron hidden at login while Familiar is on */
  'familiar.startAtLogin': boolean
  /** Hold off idle sleep while plugged in, a run is active, or a schedule is due soon */
  'familiar.keepAwake': boolean
  /** Talk to Familiar from a chat app: its notices go there, and you can answer back */
  'familiar.connector.enabled': boolean
  /** Which chat app the connector uses */
  'familiar.connector.provider': 'discord' | 'telegram'
  /** Let the chat app's buttons answer the squad's asks */
  'familiar.connector.answerAsks': boolean
  /** The Discord bot's token (secret) */
  'familiar.connector.discord.token': string
  /** Days finished history (delegate route log, squad jobs and asks) is kept before it is pruned */
  'storage.historyRetentionDays': number
}

// ── Setting groups ─────────────────────────────────────────────────────────

/** The Settings tab a setting renders on (see SETTINGS_SECTIONS). */
export type SettingsGroup = SettingsSectionId

// ── Per-key metadata (drives validation + UI generation) ───────────────────

export type SettingValueType = 'boolean' | 'string' | 'number' | 'string[]' | 'record'

/**
 * Declarative UI control hint for Settings fields (`SettingMetadata.uiControl`).
 * When omitted, `resolveSettingControl` picks a default from `valueType`, `min`/`max`,
 * and `enum`/option labels.
 */
export type SettingUiControl = 'slider' | 'segmented' | 'select' | 'input'

/**
 * How an AI agent may interact with this setting via `kleron_get_settings` and
 * `kleron_change_settings` (WS64-4 / Q8–Q9):
 * - `'hidden'` — API keys, provider tokens, credentials, and secret endpoints;
 *   never returned by `kleron_get_settings` and never writable.
 * - `'read'` — security, permission-relaxing, external-endpoint, process-spawning,
 *   destructive, or internal-state settings; readable (with `writableByAgent: false`
 *   and a Settings tab breadcrumb) so the agent can guide the user, but rejected on write.
 * - `'write-gated'` — safe UX, theme, editor, layout, model-preference, and
 *   experience-mode keys; writable via `kleron_change_settings`, always routed
 *   through the user approval card (`gateOr`).
 */
export type SettingAgentAccess = 'hidden' | 'read' | 'write-gated'

export interface SettingMetadata {
  key: keyof SettingsSchema
  /** Short name shown on the settings control and matched by settings search. */
  label: string
  valueType: SettingValueType
  /** When true, `null` is accepted alongside values matching `valueType`. */
  nullable?: boolean
  default: SettingsSchema[keyof SettingsSchema]
  description: string
  group: SettingsGroup
  /**
   * Explicit agent access classification for `kleron_get_settings` and
   * `kleron_change_settings`. Every key declares this explicitly so new
   * settings cannot silently become writable by agents.
   */
  agentAccess: SettingAgentAccess
  /**
   * Internal state with no control on the Settings screen (toolbar toggles,
   * saved layouts, resize widths). Excluded from settings search.
   */
  hidden?: boolean
  enum?: readonly string[]
  /** Explicit UI control override; omitted means auto-select from bounds / enum options. */
  uiControl?: SettingUiControl
  min?: number
  max?: number
  /** Numeric increment for slider/number controls (e.g. 0.1 for temperature). */
  step?: number
  /** Short display unit suffix for numeric readouts (e.g. 'px', 'ms', '%', 's', 'min', '×'). */
  unit?: string
  /**
   * When true, the value is a secret (API key). Renderer get/getAll/changed
   * redact it to ''; writes go through SecretsService, not settings:set.
   */
  secret?: boolean
  /**
   * How this key behaves across experience modes (WS24). Required on feature
   * flags (`*.enabled`, `panels.enabled.*`, `chat.allow*`, `chat.show*`) —
   * see the governance test in `__tests__/modes.test.ts`.
   */
  tier?: SettingTier
  /**
   * The collection row this key is edited in, when its section shows it inside an
   * `InventoryList` row (e.g. `'posture'` for `wellbeing.posture.intervalMinutes`). Search
   * lists that row and deep links open it, since a closed row's fields aren't rendered.
   */
  item?: string
}
