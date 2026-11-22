// ---------------------------------------------------------------------------
// Shared Settings Types — TypeScript shapes for main, preload, renderer
// ---------------------------------------------------------------------------

import type { DynamicTimerConfig } from '../wellbeing'
import type { TerminalShellId } from '../terminalShell'
import type { KanbanCardDensity, WorkstreamNumberingModel } from '../kanban'
import type { DecisionTransportId } from '../decision/types'
import type { RoutingProfiles } from '../delegate/route'
import type { SettingsSectionId } from './sections'
import type { DarkSurface, ThemeOverrides } from '../theme'
import type { ReasoningEffort } from '../modelCapabilities'
import type { SettingTier, StoredExperienceMode } from './modes'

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
 * Global chat transcript density.
 * - `default` — Cozy: roomy spacing, tool rounds stay expanded (no thinking)
 * - `spacious` — roomier spacing; tool-call cards stay open in a subtle group box
 * - `compact` — tight spacing, rounds auto-collapse when done
 * - `quiet` — tight spacing; tool activity suppressed (messages + rich UI only)
 * - `verbose` — default layout, plus the agent's thinking (the only mode that shows it)
 */
export const CHAT_DENSITY_MODES = ['default', 'spacious', 'compact', 'quiet', 'verbose'] as const
export type ChatDensityMode = (typeof CHAT_DENSITY_MODES)[number]

/**
 * Auto-expansion mode for individual tool call cards in the chat transcript.
 * - `active-only` — auto-expand while the tool call is running; auto-collapse when result arrives
 * - `never` — cards stay collapsed by default even while running
 * - `always` — cards stay expanded both while running and after completion
 */
export type ChatToolAutoExpandMode = 'active-only' | 'always' | 'never'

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
  /** Optional Linux desktop palette; saved Kleron colors remain untouched. */
  'theme.colorSource': 'kleron' | 'noctalia'
  /** How deep dark surfaces sit — default, dim (one step deeper) or OLED true black. Dark only. */
  'theme.darkSurface': DarkSurface
  /** User token overrides over the selected theme, keyed by token id (see `PUBLIC_TOKENS`). */
  'theme.overrides': ThemeOverrides
  /** Curated ANSI color palette for the terminal */
  'appearance.terminalAnsiPalette': string
  /** UI zoom level */
  'appearance.uiScale': number
  // Explorer
  /** Hide git-ignored files and folders from the File Explorer tree outright, rather than dimming them */
  'explorer.hideIgnoredFiles': boolean
  /** Most matches a workspace search returns before it stops */
  'explorer.search.maxResults': number
  /** Seconds a deleted Explorer item can be restored with Undo before it goes to the OS trash */
  'explorer.deleteUndoSeconds': number

  /** User shortcut overrides keyed by ShortcutAction ID (see src/shared/shortcuts.ts) */
  shortcuts: Record<string, string>

  // Preview
  /** Capture element screenshots during picker inspections */
  'preview.captureScreenshots': boolean
  /** Automatically start the preview dev server when a project is opened */
  'preview.autoStartOnProjectOpen': boolean
  /** Which folder the preview dev server targets: the active repo (Picker) or the PM root */
  'preview.defaultCwd': WorkingDirScope
  /** Page zoom new preview sessions start at (1 = 100%) */
  'preview.defaultZoom': number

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
  /** Default Fresh Mode for new conversations. Each chat's toggle is independent. */
  'chat.freshMode': boolean
  /** Show the provider's plan windows (session / weekly / per-model quota / credits) in the chat HUD */
  'chat.hud.providerUsage': boolean
  /** Show plan usage (windows or credit balance) per signed-in provider on the bottom bar, polled in the background */
  'chat.hud.bottomBarUsage': boolean
  /** Maximum number of conversations to retain in the sidebar (oldest pruned first) */
  'chat.maxConversations': number
  /**
   * How many recent messages to hydrate and render per conversation (WS20-9).
   * Only this many mount on open; a "Show earlier messages" affordance fetches
   * older pages of the same size on demand. Also the DB read page size.
   */
  'chat.messageWindowSize': number
  /** Warn before switching agents in a conversation with an active resume session */
  'chat.warnOnAgentSwitch': boolean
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
  /** Global chat transcript density (spacing + thinking/tool visibility) */
  'chat.densityMode': ChatDensityMode
  /** Send queued messages automatically when a turn finishes (off = hold them until pushed) */
  'chat.queue.autoSend': boolean
  /** Open subagent cards in the transcript expanded (prompt, activity, result) instead of collapsed */
  'chat.subagents.expandByDefault': boolean
  /** Auto-expansion mode for tool-call cards (active-only = expand while running, collapse on result) */
  'chat.tools.autoExpandMode': ChatToolAutoExpandMode
  /** Most recent tool calls shown per message round; earlier ones fold behind a toggle (Kleron calls never fold) */
  'chat.tools.maxVisibleCalls': number
  /** Allow more than one open chat; off swaps the chat zone's conversation instead (WS24-3) */
  'chat.allowMultipleChats': boolean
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
  /** Agents wide table: which row values get their own column when there's room (toolbar-managed, not edited here) */
  'agents.tableColumns': Record<string, boolean>
  /** Sampling temperature for the in-process HTTP-agentic chat loop (ollama/openrouter/kimi) */
  'agents.httpAgentic.temperature': number
  /** Expose the Delegator tools (kleron_delegate*) so orchestrators offload bounded subtasks to cheaper models */
  'agents.delegator.enabled': boolean
  /** Default delegate model as a brand-qualified id (e.g. "ollama:qwen3:8b" or "claude:haiku"); per-call model overrides it */
  'agents.delegator.defaultDelegate': string
  /** How hard to steer a Claude orchestrator toward the delegate tools (Claude ignores tool descriptions; the system-prompt steer is the real lever) */
  'agents.delegator.assertiveness': DelegatorAssertiveness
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

  // Project Management — Kanban (.kleron/ store)
  /** Expose the git-tracked kanban store and its `kleron_kanban_*` agent tools */
  'kanban.enabled': boolean
  /** Create `.kleron/board.json` automatically when a project without one is opened */
  'kanban.autoInitBoard': boolean
  /** Show the triage section in the Kanban panel (cards with status=triage) */
  'kanban.showTriageSection': boolean
  /** Expand the triage section when the board opens (off → starts collapsed; a manual toggle sticks for the session) */
  'kanban.triageAutoOpen': boolean
  /** Confirm before deleting a kanban card */
  'kanban.confirmCardDelete': boolean
  /** Move a card's bound worktree merge → its card to `done` automatically */
  'kanban.autoDoneOnMerge': boolean
  /** Move a card to `in-progress` automatically when it is kicked off */
  'kanban.moveToInProgressOnKickoff': boolean
  /** How much information each kanban card surfaces on the board */
  'kanban.cardDensity': KanbanCardDensity
  /** Column IDs hidden from the board view (toggled from the toolbar's Columns menu) */
  'kanban.hiddenColumns': string[]
  /** Active Kanban layout — board columns or per-workstream streams tables (toolbar toggle) */
  'kanban.viewMode': 'board' | 'streams'
  /** Persisted pixel width of the right-docked card detail side panel */
  'kanban.sidePanelWidth': number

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
  /** Per-column visibility for the Streams view table, keyed by column id (toolbar-managed, not edited here) */
  'workstreams.streamsColumns': Record<string, boolean>
  /** Active sort (column id + direction) for the Streams view tables (header-managed, not edited here) */
  'workstreams.streamsSort': { id?: string; desc?: boolean }
  /** Pinned columns (left/right) for the Streams view tables (header-managed, not edited here) */
  'workstreams.streamsPinning': { left?: string[]; right?: string[] }
  /** Collapsed workstream group keys in the Streams view (header/toolbar-managed, not edited here) */
  'workstreams.streamsCollapsed': string[]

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

  // AI / Local Models
  /** Base URL for the Ollama API */
  'ollama.baseUrl': string
  /** Default Ollama model for all features */
  'ollama.model': string
  /** Per-feature model overrides */
  'ollama.models': Record<string, string>
  /** Context window (num_ctx) for the agentic chat loop — larger keeps multi-turn history */
  'ollama.numCtx': number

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
  /** Moonshot / Kimi API key (encrypted at rest) */
  'kimi.apiKey': string
  /** Moonshot API base URL (cn default; use https://api.moonshot.ai/v1 for intl) */
  'kimi.baseUrl': string
  /** Explicit Antigravity IDE version to identify as. Empty = auto-detect the installed app's version. */
  'antigravity.overrideIdeVersion': string
  /** Wall-clock timeout (ms) for a single Cascade RPC call before it's treated as dead. */
  'antigravity.turnTimeoutMs': number
  /**
   * How long (seconds) a Cascade turn that ended with background work still
   * running (timers, background commands, native subagents) stays parked waiting
   * for the cascade to wake itself. 0 = never wait; the turn ends as soon as the
   * model stops talking.
   */
  'antigravity.backgroundWaitMaxSeconds': number
  /**
   * When a Gemini chat's session ends (you close its tab, delete it, switch its
   * model, or it idles out), also end the background commands it started. Off
   * leaves them running, which is what a dev server or a long build expects.
   * The Stop button always ends them. App quit is not claimed: the process
   * listing takes a second or two and the app may exit first.
   */
  'antigravity.endCommandsOnClose': boolean
  /**
   * How a Cascade turn's updates reach Kleron (WS21-30). 'auto' subscribes to
   * the language server's push stream and falls back to polling when it is
   * unavailable; 'poll' never subscribes.
   */
  'antigravity.transport': 'auto' | 'poll'
  /**
   * Stall watchdog (ms) for a Kiro ACP prompt that never settles while the
   * process stays alive. The turn is cancelled and surfaced as an error.
   */
  'kiro.turnTimeoutMs': number
  /** Minutes a Kiro conversation's ACP process may sit idle before it is reaped (resumed on the next send). */
  'kiro.idleTimeoutMinutes': number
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
    | 'top-left'
    | 'top-center'
    | 'top-right'
    | 'bottom-left'
    | 'bottom-center'
    | 'bottom-right'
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
  'insights.defaultTab': 'console' | 'network' | 'storage'

  // Widgets
  /** Per-widget enabled state. Widgets default to enabled unless explicitly set to false. */
  'widgets.enabled': Record<string, boolean>

  // Familiar (WS31) — the always-on autonomous agent
  /** Run the Familiar host (scheduler, runs, inbox) */
  'familiar.enabled': boolean
  /** The name you gave your Familiar */
  'familiar.name': string
  /** Its one-line role */
  'familiar.role': string
  /** Most runs at once across all project accesses */
  'familiar.maxConcurrentRuns': number
  /** Default per-access daily cap on paid HTTP spend, in USD */
  'familiar.defaultDailyCapUsd': number
  /** Default wall-clock limit per run, in minutes */
  'familiar.runTimeoutMinutes': number
  /** Hours a pending approval waits before it expires */
  'familiar.approvalExpiryHours': number
  /** Resumes in a row approvals may start on their own before the run parks for you */
  'familiar.maxApprovalResumes': number
  /** Minutes each chain check command may run before the host kills it (spec-familiar-chains CH6) */
  'familiar.chain.checkTimeoutMinutes': number
  /** Fresh retries a failed chain step gets before the chain parks (spec-familiar-chains CH7) */
  'familiar.chain.retries': number
  /** Coordinator turns a landing may spend on failures before it parks (spec-familiar-chains §4.7) */
  'familiar.chain.maxCoordinatorTurns': number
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
  /** Wall-clock limit per job, in minutes */
  'familiar.squad.jobTimeoutMinutes': number
  /** Jev routes a card on its own above this confidence (0–1); below it, it asks */
  'familiar.squad.routingConfidence': number
  /** A Familiar's Hub thread is compacted past this many tokens (R25) */
  'familiar.squad.threadTokenBudget': number
  /** Closing the window hides it to the tray while Familiar is on (Linux, Windows) */
  'familiar.closeToTray': boolean
  /** Start Kleron hidden at login while Familiar is on */
  'familiar.startAtLogin': boolean
  /** Hold off idle sleep while plugged in, a run is active, or a schedule is due soon */
  'familiar.keepAwake': boolean
  /** Write the daily brief on its schedule */
  'familiar.brief.enabled': boolean
  /** Local wall time the brief is written, `HH:MM` 24h, in the system timezone */
  'familiar.brief.time': string
  /** Days the brief is written: `mon` … `sun` */
  'familiar.brief.weekdays': string[]
  'familiar.catalogRefresh.enabled': boolean
  'familiar.linkPreviews.enabled': boolean
  /** A running run's timeline follows new events (Live) when opened */
  'familiar.timeline.liveDefault': boolean
  /** A cheap model writes a run's card, or an approval's why, when the agent stays quiet */
  'familiar.summary.hostFallback': boolean
  /** Minutes a running run may go without a report before the host fallback summarizes it */
  'familiar.summary.quietMinutes': number
  /** Milliseconds filing waits for Jev to pick a request's directive before the default takes it */
  'familiar.filing.timeoutMs': number
  /** Requests one event source may open per project access per day; past it they fold into one "N more" request */
  'familiar.events.dailyCap': number
  /** GitHub token for the host's own checks when `gh auth token` has none (secret) */
  'familiar.githubToken': string
  /** Talk to Familiar from a chat app: its notices go there, and you can answer back */
  'familiar.connector.enabled': boolean
  /** Which chat app the connector uses */
  'familiar.connector.provider': 'discord' | 'telegram'
  /** How much of a notice the chat app gets: short summaries, or titles and counts only */
  'familiar.connector.detail': 'summaries' | 'counts'
  /** Let the chat app's Approve and Deny buttons decide approvals */
  'familiar.connector.allowApprove': boolean
  /** Post to the chat app when Familiar needs an approval */
  'familiar.connector.approval': boolean
  /** Post to the chat app when a run or chain parks, or a run fails */
  'familiar.connector.parked': boolean
  /** Post to the chat app when a request's runs have all finished */
  'familiar.connector.finished': boolean
  /** Post to the chat app when the scheduled brief is ready */
  'familiar.connector.brief': boolean
  /** The Discord bot's token (secret) */
  'familiar.connector.discord.token': string
  /** The Telegram bot's token (secret) */
  'familiar.connector.telegram.token': string
}

// ── Setting groups ─────────────────────────────────────────────────────────

/** The Settings tab a setting renders on (see SETTINGS_SECTIONS). */
export type SettingsGroup = SettingsSectionId

// ── Per-key metadata (drives validation + UI generation) ───────────────────

export type SettingValueType = 'boolean' | 'string' | 'number' | 'string[]' | 'record'

export interface SettingMetadata {
  key: keyof SettingsSchema
  /** Short name shown on the settings control and matched by settings search. */
  label: string
  valueType: SettingValueType
  default: SettingsSchema[keyof SettingsSchema]
  description: string
  group: SettingsGroup
  /**
   * Internal state with no control on the Settings screen (toolbar toggles,
   * saved layouts, resize widths). Excluded from settings search.
   */
  hidden?: boolean
  enum?: readonly string[]
  min?: number
  max?: number
  /** Numeric increment for slider/number controls (e.g. 0.1 for temperature). */
  step?: number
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
}
