// TypeScript shapes for the settings shared by the main, preload and renderer processes.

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
import type { OllamaModelProfiles } from '../ollamaRuntime'
import type { EvalBestBy } from '../catalog/evalPlan'
import type { AgentMemoryLimit } from '../agentMemory'
import type { WidgetDelegateMaxTier } from '../widgets'
import type { HandoffModeSetting } from '../chatHandoff'

export type { HandoffModeSetting }

/** Light, dark, or follow the operating system. Dim and OLED refine dark only. */
export type ColorModePreference = 'system' | 'light' | 'dark'

/** Background branding treatment rendered behind the Hub. */
export const HUB_BACKDROP_STYLES = ['halftone', 'static', 'off'] as const
export type HubBackdropStyle = (typeof HUB_BACKDROP_STYLES)[number]

/**
 * `suggest` exposes the tools with no system prompt; `encourage` and `insist` inject soft or
 * imperative `--append-system-prompt` guidance; `force` adds the imperative steer and disables
 * Claude's native subagent (`Task`) tool, so delegation is the only offload path.
 */
export type DelegatorAssertiveness = 'suggest' | 'encourage' | 'insist' | 'force'

/**
 * What the user's Stop does to the `kleron_delegate` jobs the conversation started: `cancel-all`
 * aborts running jobs and drops queued ones; `cancel-queued` lets running jobs finish and drops
 * queued ones so none starts; `keep` leaves every job alone.
 */
export const DELEGATE_STOP_POLICIES = ['cancel-all', 'cancel-queued', 'keep'] as const
export type DelegateStopPolicy = (typeof DELEGATE_STOP_POLICIES)[number]

/**
 * Transcript verbosity: `quiet` shows messages and rich UI only, without tool rounds or thinking;
 * `compact` shows tool chips and folds finished rounds into a summary chip; `default` shows
 * tool-call cards (per `chat.tools.autoExpandMode`) and hides thinking; `verbose` also shows
 * thinking as it arrives.
 */
export const CHAT_VERBOSITY_MODES = ['quiet', 'compact', 'default', 'verbose'] as const
export type ChatVerbosityMode = (typeof CHAT_VERBOSITY_MODES)[number]

/**
 * Global chat transcript spacing: `tight` is 1x baseline spacing, `cozy` is 1.5x vertical spacing
 * (default), and `spacious` is 2x vertical spacing.
 */
export const CHAT_DENSITIES = ['tight', 'cozy', 'spacious'] as const
export type ChatDensity = (typeof CHAT_DENSITIES)[number]

/**
 * Tool-call card auto-expansion: `active-only` expands while the call runs and collapses when the
 * result arrives; `never` keeps cards collapsed by default, even while running; `always` keeps
 * them expanded while running and after completion.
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
 * Default working directory for a new chat or terminal: `activeRepo` is the repo (folder or
 * worktree) the Picker points at, and `pmRoot` is the project-management root. Chat pins its
 * choice at creation, so a later Picker switch never redirects it; terminals pin at spawn.
 */
export type WorkingDirScope = 'activeRepo' | 'pmRoot'

/** Highest reasoning effort a chat may send. `unlimited` means no clamp. */
export type ChatEffortCeiling = Exclude<ReasoningEffort, 'none'> | 'unlimited'

/**
 * Last-used composer agent and effort, kept as one key so new chats inherit the pair together.
 * Empty `agentId` falls back to `chat.defaultModel`; empty `effort` means the agent's default.
 * FAFO is never stored and does not survive a reload.
 */
export interface LastComposerSelection {
  agentId: string
  effort: string
}

/** Every user-configurable setting, keyed by flat dot-notation path. */
export interface SettingsSchema {
  /** Reopen the last active project (and its workspace folders) on app launch */
  'startup.reopenLastProject': boolean

  /** Whether the first-run onboarding wizard has been completed (suppresses auto-open) */
  'onboarding.completed': boolean
  /** Whether the feature tour has run (fires once on first project open; suppresses re-fire) */
  'onboarding.tourShown': boolean

  /** Delete files immediately without confirmation dialog */
  'general.skipDeleteConfirm': boolean
  /** Warn before checkout when working directory is dirty */
  'general.confirmBeforeCheckout': boolean
  /** Always collapse the top menu bar into a hamburger dropdown, regardless of window width */
  'general.minimalTopMenu': boolean

  /**
   * Enables the diagnostics log (crash capture, console mirroring, renderer health probes). `auto`
   * enables it unless the build is packaged; `on` or `off` overrides that for either build type.
   * Takes effect at the next start.
   */
  'diagnostics.mode': 'auto' | 'on' | 'off'
  /**
   * Mirrors every main-process console.log/info/warn/error line, plus the renderer's forwarded
   * console output, into the diagnostics log file. Off keeps crash capture and other diagnostic
   * records without the high-volume mirroring. Only applies while diagnostics is enabled; takes
   * effect at the next start.
   */
  'diagnostics.consoleTee': boolean

  /** GitHub repository (`owner/repo`) where bug reports are filed */
  'bugReport.repo': string
  /** Optional local Kleron git checkout path for read-only diagnosis and isolated fix worktrees */
  'bugReport.localRepoPath': string
  /** Attach a compact Report action to unexpected error toasts */
  'bugReport.showToastAction': boolean

  'editor.fontFamily': string
  /** Editor font size in pixels */
  'editor.fontSize': number
  /** Curated syntax colour palette for the CodeMirror editor and Shiki previews */
  'editor.syntaxPalette': string
  /** How new diff tabs render before the per-tab toggle is used */
  'editor.diffLayout': 'inline' | 'sideBySide'
  /** Open a reviewable diff when something outside the editor rewrites an open file */
  'editor.reviewExternalChanges': boolean
  'editor.wordWrap': 'off' | 'on'
  'editor.lineNumbers': 'on' | 'off' | 'relative'
  'editor.tabSize': number
  'editor.insertSpaces': boolean
  'editor.fontLigatures': boolean
  'editor.renderWhitespace': 'none' | 'trailing' | 'all'
  'editor.cursorBlinking': 'blink' | 'solid'
  'editor.guides.indentation': boolean
  'editor.guides.indentationColors': boolean
  'editor.folding': boolean
  /** Auto-format files on save (requires language formatter) */
  'editor.formatOnSave': boolean
  'editor.formatOnPaste': boolean
  'editor.formatter': 'prettier' | 'biome'
  'editor.autoSave': 'off' | 'afterDelay' | 'onFocusChange'
  /** Delay in ms before auto-save triggers (when afterDelay) */
  'editor.autoSaveDelay': number
  /** External editor command (e.g. "code", "cursor", "subl"). Empty = use system default via shell.openPath */
  'editor.externalCommand': string
  /** Argument template for opening files at a specific line. Use {file} and {line} as placeholders */
  'editor.externalArgs': string
  'editor.renderLineHighlight': 'none' | 'gutter' | 'line' | 'all'
  /** Line height in pixels (0 = derive from font size) */
  'editor.lineHeight': number
  'editor.scrollBeyondLastLine': boolean
  'editor.autoClosingPairs': boolean
  'editor.matchBrackets': boolean
  /** Padding above the first line, in pixels */
  'editor.padding.top': number
  /** Padding below the last line, in pixels */
  'editor.padding.bottom': number
  'editor.quickSuggestions': boolean
  'editor.suggestOnTriggerCharacters': boolean
  'editor.acceptSuggestionOnEnter': boolean
  /** Whether Tab accepts the selected suggestion (otherwise Tab indents) */
  'editor.tabCompletion': boolean
  /** Offer word-based (non-semantic) completions from the current document */
  'editor.wordBasedSuggestions': boolean
  'editor.hover.enabled': boolean
  /** Delay in ms before the hover tooltip appears */
  'editor.hover.delay': number

  'editor.lsp.enabled': boolean
  'editor.lsp.diagnostics': boolean
  'editor.lsp.completions': boolean
  'editor.lsp.hover': boolean
  /** Ctrl-click (Cmd-click on macOS) a symbol to jump to its definition */
  'editor.lsp.clickToDefinition': boolean
  /** Quiet period in ms before an edit is sent to the language server */
  'editor.lsp.syncDelay': number
  /** Server ids switched off (e.g. 'typescript', 'vue', 'rust-analyzer') */
  'editor.lsp.disabled': string[]

  /** Font stack for the terminal (separate from editor) */
  'terminal.fontFamily': string
  /** Terminal font size in pixels */
  'terminal.fontSize': number
  /** Shell to use for new terminals (auto detects platform default) */
  'terminal.defaultShell': TerminalShellId
  'terminal.cursorBlink': boolean
  'terminal.cursorStyle': 'block' | 'underline' | 'bar'
  /** Maximum number of lines in the terminal scrollback buffer */
  'terminal.scrollback': number
  'terminal.copyOnSelect': boolean
  'terminal.rightClickPaste': boolean
  /** Send shift+enter as an escape sequence instead of plain enter */
  'terminal.shiftEnterNewline': boolean
  /** Padding in pixels around the terminal content */
  'terminal.padding': number
  /** Draw the terminal with the WebGL renderer */
  'terminal.gpuAcceleration': boolean
  /** Working directory a new terminal opens in (the active repo, or the PM root) */
  'terminal.defaultCwd': WorkingDirScope

  'appearance.colorMode': ColorModePreference
  /** Built-in theme id (see `BUILT_IN_THEMES`). An unknown id shows the default and is kept. */
  'theme.name': string
  /** Active custom theme file id in `<userData>/themes/`, or null when using a built-in theme. */
  'theme.activeCustomId': string | null
  /** Optional Linux desktop palette; saved Kleron colors remain untouched. */
  'theme.colorSource': ThemeColorSource
  'theme.systemAccent': boolean
  /** How deep dark surfaces sit — default, dim (one step deeper) or OLED true black. Dark only. */
  'theme.darkSurface': DarkSurface
  /** User token overrides over the selected theme, keyed by token id (see `PUBLIC_TOKENS`). */
  'theme.overrides': ThemeOverrides
  /** Master kill-switch for the managed custom CSS override layer. */
  'theme.customCssEnabled': boolean
  /** Custom CSS override stylesheet injected after base tokens and Polish when enabled. */
  'theme.customCss': string
  'appearance.terminalAnsiPalette': string
  'appearance.uiScale': number
  /** Reduce non-essential UI animations and transitions regardless of the OS motion preference */
  'appearance.reduceMotion': boolean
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
  /** Hide git-ignored files and folders from the File Explorer tree outright, rather than dimming them */
  'explorer.hideIgnoredFiles': boolean
  /** Most matches a workspace search returns before it stops */
  'explorer.search.maxResults': number
  /** Seconds a deleted Explorer item can be restored with Undo before it goes to the OS trash */
  'explorer.deleteUndoSeconds': number

  /** User shortcut overrides keyed by ShortcutAction ID (see src/shared/shortcuts.ts) */
  shortcuts: Record<string, string>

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
  /** Bypass the HTTP cache in Browser tabs via CDP Network.setCacheDisabled */
  'browser.disableCache': boolean
  /** Capture rate (Hz) for Browser micro-recordings (10 or 15 fps) */
  'browser.microRecordingFps': 10 | 15
  /** Maximum capture length (seconds) for Browser micro-recordings (3–15) */
  'browser.microRecordingMaxSeconds': number

  'contextCards.maxPinned': number
  'contextCards.autoDismissOnSend': boolean

  /** Number of bars drawn in the audio waveform visualization */
  'media.waveformResolution': number
  /** Default playback speed multiplier applied to audio/video (0.5–2.0) */
  'media.defaultPlaybackSpeed': number

  /** Which refs the commit graph walks: every ref, local branches + tags, or HEAD only */
  'git.history.scope': 'all' | 'local' | 'current'
  /** Most commits the graph loads (newest first) */
  'git.history.maxCommits': number

  /** The Hub's Spaces column is full width (off → folded to the strip; managed from the logo, not edited here) */
  'hub.columnExpanded': boolean
  /** The Hub's right column (Needs you, Familiar) is open (off → Familiar's glyph; managed from the column, not edited here) */
  'hub.rightColumnExpanded': boolean
  /** The Spaces strip is open in a space, across switches and restarts (managed from the logo, not edited here) */
  'hub.stripOpen': boolean
  /** Spaces whose panel grid stays mounted: the shown one and the most recently shown. */
  'hub.warmSpaces': number
  /** Show provider plan usage readouts in the expanded Hub left strip. */
  'hub.showUsageInStrip': boolean

  /** Enable auto-resume by default on new Hub Missions */
  'missions.defaultAutoResume': boolean
  /** Maximum consecutive automatic turns a Mission takes before pausing auto-resume (1–50) */
  'missions.maxAutoTurns': number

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
  /** Offer Editor Mode (toggle, command, shortcut). Off pins the workspace to Chat Mode. */
  'layout.allowEditorMode': boolean
  /** Chat to Editor Mode: keep the active chat open as a panel beside the editor. */
  'workspace.chatToEditKeepChat': boolean
  /** Editor to Chat Mode: put the live or most recent chat into the chat zone. */
  'workspace.editToChatFocusLatest': boolean
  /** Whether a panel newly pinned to an edge group starts in auto-hide (hover to reveal) */
  'layout.edgeAutoHide': boolean

  // Panel availability. Off removes the panel everywhere it can be opened.
  'panels.enabled.editor': boolean
  'panels.enabled.terminal': boolean
  'panels.enabled.git': boolean
  'panels.enabled.preview': boolean
  'panels.enabled.agents': boolean
  'panels.enabled.insights': boolean
  'panels.enabled.media': boolean
  'panels.enabled.wellbeing': boolean
  'panels.enabled.widget': boolean

  /** Allow multi-folder workspaces (add/remove folders, switch active repo, workspace files). */
  'workspaces.enabled': boolean

  /** Default agent ID used when opening a new chat session */
  'chat.defaultModel': string
  /** Working directory a new conversation pins at creation (the active repo, or the PM root) */
  'chat.defaultCwd': WorkingDirScope
  'chat.autoTitleRemote': boolean
  /** Show the provider's plan windows (session / weekly / per-model quota / credits) in the chat HUD */
  'chat.hud.providerUsage': boolean
  /** Show plan usage (windows or credit balance) per signed-in provider on the bottom bar, polled in the background */
  'chat.hud.bottomBarUsage': boolean
  /** Compactions in one chat before the HUD nudges toward a fresh chat. */
  'chat.compaction.driftWarningCount': number
  /**
   * Prune old tool output and fold old turns into a checkpoint summary on HTTP and local Ollama
   * chats.
   */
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
   * How many recent messages to hydrate and render per conversation. Only this many mount on open;
   * a "Show earlier messages" affordance fetches older pages of the same size on demand. Also the
   * DB read page size.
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
   * Last composer agent and effort, inherited by new chats instead of resetting to
   * `chat.defaultModel`. Empty `agentId` falls back to `chat.defaultModel`; empty `effort` means
   * the agent's default. FAFO is never stored and does not survive a reload.
   */
  'chat.lastComposerSelection': LastComposerSelection
  'chat.verbosityMode': ChatVerbosityMode
  /** Global chat transcript spacing density (tight = 1x, cozy = 1.5x, spacious = 2x) */
  'chat.density': ChatDensity
  /** Send queued messages automatically when a turn finishes (off = hold them until pushed) */
  'chat.queue.autoSend': boolean
  'chat.autoContinue.enabled': boolean
  'chat.retry.keepAnswers': boolean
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
  /** Allow more than one open chat; off swaps the chat zone's conversation instead. */
  'chat.allowMultipleChats': boolean
  /** Display a chat group's icon and subtle color tint on open chat tabs from that group */
  'chat.showGroupIconOnTabs': boolean
  /** Offer "Spin off side chat" on replies, tool results, errors and code blocks. */
  'chat.showSpinOffActions': boolean
  'chat.showRewindAction': boolean
  /** Offer FAFO (run in the checkout). Off forces every chat into a worktree. */
  'chat.allowFafo': boolean
  /** Show the composer effort picker. Hidden means chats send `chat.effortCeiling`. */
  'chat.showEffortPicker': boolean
  /** Highest effort any send path may use, clamped per brand. */
  'chat.effortCeiling': ChatEffortCeiling
  /** Offer the Auto permission mode. Off means a stored `auto` resolves to `default`. */
  'chat.allowAutoPermission': boolean

  // Artifacts: agent-authored documents kept in `.kleron/artifacts/`.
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
  /** Auto-route `kleron_delegate` calls that omit `model` through the tier ladder. */
  'agents.delegator.router.enabled': boolean
  /** Routing profiles keyed by id: each a tier ladder plus its tuning knobs */
  'agents.delegator.router.profiles': RoutingProfiles
  /** Id of the profile a call routes through when it names none */
  'agents.delegator.router.activeProfile': string
  /** Per-conversation delegate spend (USD) after which auto-routing clamps to ≤ cheap; 0 = off */
  'agents.delegator.router.sessionBudgetUsd': number
  /** Delegate spend (USD) across projects since local midnight after which auto-routing clamps to ≤ cheap; 0 = off */
  'agents.delegator.router.dailyBudgetUsd': number
  /**
   * Expose the diagnostic kleron_delegate_route MCP tool (what the router would pick, without
   * running). Default off.
   */
  'agents.delegator.router.exposePreviewTool': boolean
  /**
   * Let agents observe and drive the live preview: navigate it within the dev-server origin,
   * screenshot it, and read its console and network.
   */
  'agents.preview.control': boolean
  /**
   * Let agents run arbitrary JS in the preview page (kleron_preview_evaluate). Triple-gated: needs
   * preview.control on, this on, and a per-session grant. Default off.
   */
  'agents.preview.allowEvaluate': boolean
  /**
   * Let agents click, type, press, hover and scroll in the preview
   * (kleron_preview_click/type/press/hover/scroll). Triple-gated: needs preview.control on, this
   * on, and its own per-session input grant. Default off.
   */
  'agents.preview.allowInput': boolean

  /** Multi-turn Codex chat via `codex exec resume` (off → one-shot per message) */
  'chat.codexMultiTurn': boolean
  /**
   * Run Codex chat turns in Codex's workspace-write sandbox instead of
   * `--dangerously-bypass-approvals-and-sandbox`.
   */
  'chat.codexSandbox': boolean
  /** Add `--sandbox enabled` to Cursor chat turns, which run with `--force`. */
  'chat.cursorSandbox': boolean

  // Kanban project management, backed by the `.kleron/` store.
  /** Expose the git-tracked kanban store and its `kleron_kanban_*` agent tools */
  'kanban.enabled': boolean
  /** Create `.kleron/board.json` automatically when a project without one is opened */
  'kanban.autoInitBoard': boolean
  /** Show the triage section in the Kanban panel (cards with status=triage) */
  'kanban.showTriageSection': boolean
  'kanban.confirmCardDelete': boolean
  /** Move a card's bound worktree merge → its card to `done` automatically */
  'kanban.autoDoneOnMerge': boolean
  /** Move a card to `in-progress` automatically when it is kicked off */
  'kanban.moveToInProgressOnKickoff': boolean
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
  /** Block configured `.kleron/checks.json` commands in the agent's shell while working a card */
  'kanban.blockShellChecks': boolean
  /** Default git storage mode for newly initialized boards. */
  'kanban.defaultBoardStorage': KanbanBoardStorage
  /** Projects whose "Keep this board local?" migration banner was dismissed */
  'kanban.localBoardBannerDismissed': string[]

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

  /** Soft-delete wiki docs into `.kleron/wiki/.arch/` instead of unlinking */
  'archive.wiki': boolean
  /** Soft-delete kanban cards into `.kleron/board/.arch/` instead of unlinking */
  'archive.kanban': boolean

  /**
   * When true (default), agent brands and speech engines whose CLI/binary is
   * not detected on this machine are shown disabled with an install hint. When
   * false, dependency detection is ignored and every option is enabled.
   */
  'dependencies.gatingEnabled': boolean

  /** Ordered list of composite agent/model IDs starred in the model picker */
  'models.favorites': string[]
  /** MRU list of recently selected agent/model IDs (max 5 persisted) */
  'models.recent': string[]
  /** Custom brand key order for the model picker rail */
  'models.brandOrder': string[]
  /** Brand keys hidden from the model picker rail and default search */
  'models.hiddenBrands': string[]

  /** Everything that uses Ollama; off means Kleron never contacts or starts it */
  'ollama.enabled': boolean
  'ollama.baseUrl': string
  /** Default Ollama model for all features */
  'ollama.model': string
  /** Per-feature model overrides */
  'ollama.models': Record<string, string>
  /** Context window (num_ctx) for the agentic chat loop — larger keeps multi-turn history */
  'ollama.numCtx': number
  /** Context for delegate jobs; 0 = the same as `ollama.numCtx` */
  'ollama.delegateNumCtx': number
  /** How long Ollama keeps a model loaded after a request (`keep_alive`); 'default' leaves it to Ollama */
  'ollama.keepAlive': string
  /** Disk space all models Kleron pulls may use, in MiB; 0 = no limit */
  'ollama.diskBudgetMiB': number
  /** Free disk space a pull must leave, in MiB; 0 = 5 GB when a budget is set, else no limit */
  'ollama.diskReserveMiB': number
  /** Remove Kleron-pulled models that lose an evaluation, once agreed to when it starts */
  'ollama.evalAutoEvict': boolean
  /** Which correct model wins an evaluation */
  'ollama.evalBestBy': EvalBestBy
  /** GPU memory to assume, in MiB; 0 = detect it */
  'ollama.hwfit.manualVramMiB': number
  /** Per-model runtime profiles (context, GPU layers, reasoning, sampling), keyed by model name */
  'ollama.modelProfiles': OllamaModelProfiles

  // apiKey values are encrypted at rest via SecretsService; the renderer only ever sees a redacted
  // empty string.
  /** OpenRouter API key (encrypted at rest) */
  'openrouter.apiKey': string
  /** Anthropic API key Familiar runs bill Claude to, never chats (encrypted at rest) */
  'anthropic.apiKey': string
  'openrouter.baseUrl': string
  /** Optional HTTP-Referer for OpenRouter app attribution */
  'openrouter.referer': string
  /** Optional X-Title / app title for OpenRouter app attribution */
  'openrouter.title': string
  /** Vercel AI Gateway API key (encrypted at rest) */
  'vercelGateway.apiKey': string
  'vercelGateway.baseUrl': string
  /** TypeSafe API key for the Jev decision model (encrypted at rest) */
  'typesafe.apiKey': string
  /** Informed opt-in for Antigravity. Off hides the brand and never spawns `agy`. */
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
   * How Kleron signs `agy acp` in: the Google sign-in `agy` already has (a subscription: chat
   * only), a Gemini API key, or Vertex (Application Default Credentials). Only the last two run
   * delegates.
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
  /** Folders Kleron starts Muse in with `--trust-workspace`. Muse's own trust file is never written */
  'muse.trustedFolders': string[]
  /**
   * When OS encryption (Electron safeStorage / keyring) is unavailable, store
   * provider API keys as prefixed plaintext in settings.json. Off → refuse to save.
   */
  'secrets.allowPlaintextFallback': boolean

  // Decision service — Jev typed decisions via TypeSafe / Vercel / OpenRouter
  /** Transport order; only transports with a key are tried */
  'decision.transports': DecisionTransportId[]
  /** Logical decision model id, mapped per transport */
  'decision.model': string
  /** Per-transport-attempt timeout (ms) */
  'decision.timeoutMs': number

  /** Master toggle — all wellbeing features are disabled when false */
  'wellbeing.enabled': boolean
  'wellbeing.hydration.enabled': boolean
  /** Hydration reminder interval in minutes (10–90) */
  'wellbeing.hydration.intervalMinutes': number
  'wellbeing.hydration.brutalMode': boolean
  'wellbeing.posture.enabled': boolean
  /** Posture check interval in minutes (5–120) */
  'wellbeing.posture.intervalMinutes': number
  'wellbeing.posture.brutalMode': boolean
  'wellbeing.getUp.enabled': boolean
  /** Get-up reminder interval in minutes (15–240) */
  'wellbeing.getUp.intervalMinutes': number
  'wellbeing.getUp.brutalMode': boolean
  'wellbeing.extremeUsage.enabled': boolean
  /** Cumulative hours threshold before extreme usage alert fires (2–16) */
  'wellbeing.extremeUsage.maxHours': number
  'wellbeing.extremeUsage.brutalMode': boolean
  /** User-defined dynamic timers (max 5) */
  'wellbeing.dynamicTimers': Record<string, DynamicTimerConfig>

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

  /** Which tab opens by default in the Insights panel */
  'insights.defaultTab': 'console' | 'network' | 'storage' | 'a11y'

  /** Per-widget enabled state. Widgets default to enabled unless explicitly set to false. */
  'widgets.enabled': Record<string, boolean>
  /**
   * Widget dev mode: record each custom widget's console, errors and unhandled rejections, turn on
   * `kleron.log`, and give agents the `kleron_widget_reload` and `kleron_widget_logs` tools.
   */
  'widgets.devMode': boolean
  /**
   * Global kill switch for widget companion backends. Per-widget consent is still required;
   * turning this off stops and blocks all companion backends.
   */
  'widgets.allowBackends': boolean
  /**
   * Global ceiling on model tier for read-only widget delegate runs. Clamps any higher `maxTier`
   * requested by a widget manifest.
   */
  'widgets.delegateMaxTier': WidgetDelegateMaxTier

  // Familiar — the squad: each Familiar owns a domain
  /** Run the Familiar squad: its roster, jobs and schedules */
  'familiar.enabled': boolean
  // Familiar squad defaults, with no ceilings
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
  /** A Familiar's Hub thread is compacted past this many tokens. */
  'familiar.squad.threadTokenBudget': number
  /** Queue scheduled triggers and Agent To Do cards while paused */
  'familiar.squad.queueWhilePaused': boolean
  /** Let Familiar avatars subtly tilt and look toward your cursor when nearby */
  'familiar.avatarGaze': boolean
  /** Default agent/model id for Familiar Squad jobs and threads */
  'familiar.squad.defaultAgent': string
  /** Default reasoning effort for Familiar Squad jobs and threads, or null for provider default */
  'familiar.squad.defaultEffort': ReasoningEffort | null
  /** Route Familiar Squad jobs through Smart Routing between Card and Familiar Default */
  'familiar.squad.smartRouting': boolean
  // Squad events off-desk: one set for ntfy and the chat app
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
  /** Hold off idle sleep while a chat turn or delegate runs (off on battery) */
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

/** The Settings tab a setting renders on (see SETTINGS_SECTIONS). */
export type SettingsGroup = SettingsSectionId

export type SettingValueType = 'boolean' | 'string' | 'number' | 'string[]' | 'record'

/**
 * Declarative UI control hint for Settings fields (`SettingMetadata.uiControl`).
 * When omitted, `resolveSettingControl` picks a default from `valueType`, `min`/`max`,
 * and `enum`/option labels.
 */
export type SettingUiControl = 'slider' | 'segmented' | 'select' | 'input'

/**
 * 'hidden': API keys and secret endpoints, never returned or writable. 'read': security,
 * permission-relaxing, external-endpoint, process-spawning or destructive settings; readable,
 * write-rejected. 'write-gated': UX, theme, layout and model keys, always through the approval
 * card.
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
   * The collection row this key is edited in, when its section shows it inside an
   * `InventoryList` row (e.g. `'posture'` for `wellbeing.posture.intervalMinutes`). Search
   * lists that row and deep links open it, since a closed row's fields aren't rendered.
   */
  item?: string
}
