import { computed, type ComputedRef, type Ref } from 'vue'

export interface SearchableEntry {
  id: string
  section: string
  label: string
  description: string
}

const SECTION_LABELS: Record<string, string> = {
  startup: 'Startup',
  general: 'General',
  editor: 'Editor CodeMirror',
  terminal: 'Terminal',
  appearance: 'Appearance Theme',
  layout: 'Layout Panels Panel Defaults',
  git: 'Git Version Control History',
  explorer: 'Explorer Files Ignored Tree',
  preview: 'Preview',
  contextCards: 'Context Cards',
  chat: 'Chat',
  insights: 'Insights Console Network Storage',
  ai: 'Ollama Local Models AI OpenRouter Vercel AI Gateway Kimi Providers Keys',
  adapter: 'Kleron Runtime Adapter Agent Bridge MCP',
  ouro: 'Ouro Loop Builder Guards Budget Alarm',
  mcp: 'MCP Model Context Protocol Tools Servers Claude Codex Project Global',
  wellbeing: 'Wellbeing Health',
  widgets: 'Widgets',
  projectManagement: 'Project Management Kanban Board Tasks Cards',
  shortcuts: 'Keyboard Shortcuts'
}

const SEARCH_REGISTRY: SearchableEntry[] = [
  // Startup
  {
    id: 'startup.reopenLastProject',
    section: 'startup',
    label: 'Reopen last project on startup',
    description: 'When enabled the last opened project reopens automatically on app launch'
  },
  {
    id: 'startup.openAgents',
    section: 'startup',
    label: 'Open Agents on project open',
    description: 'Automatically open the Agents panel whenever a project is opened'
  },

  // General
  {
    id: 'general.minimalTopMenu',
    section: 'general',
    label: 'Minimal top menu',
    description:
      'Always collapse the File Edit View menus into a single hamburger dropdown regardless of window width'
  },
  {
    id: 'workspace.restoreLast',
    section: 'general',
    label: 'Restore last workspace',
    description: 'Reopen the last workspace folders and PM root when Kleron launches'
  },
  {
    id: 'general.skipDeleteConfirm',
    section: 'general',
    label: 'Skip delete confirmation',
    description: 'When enabled files are deleted immediately without a confirmation dialog'
  },
  {
    id: 'general.confirmBeforeCheckout',
    section: 'general',
    label: 'Confirm before checkout',
    description:
      'Show a warning before switching branches when the working directory has uncommitted changes'
  },
  {
    id: 'dependencies.gatingEnabled',
    section: 'general',
    label: 'Respect Installed Dependencies',
    description: 'Detect installed agent speech CLI tools and force-enable unavailable dependencies'
  },
  {
    id: 'diagnostics.mode',
    section: 'general',
    label: 'Diagnostic Logging',
    description:
      'Enable the diagnostics log crash capture console mirroring renderer health probes auto dev packaged production on off takes effect next launch'
  },
  {
    id: 'diagnostics.consoleTee',
    section: 'general',
    label: 'Mirror Console Output to the Log',
    description:
      'Mirror console log info warn error lines main process and renderer into the diagnostics log file volume knob crash reports still recorded takes effect next launch'
  },

  // Editor — Font
  {
    id: 'editor.fontFamily',
    section: 'editor',
    label: 'Font Family',
    description: 'Font stack used in the code editor'
  },
  {
    id: 'editor.fontSize',
    section: 'editor',
    label: 'Font Size',
    description: 'Editor font size in pixels'
  },
  {
    id: 'editor.fontLigatures',
    section: 'editor',
    label: 'Font Ligatures',
    description: 'Enable ligatures for fonts that support them Fira Code JetBrains Mono'
  },
  {
    id: 'editor.syntaxPalette',
    section: 'editor',
    label: 'Syntax Palette',
    description:
      'Curated syntax colour palette shared by the editor and inline code previews ember kiln frost signal'
  },
  // Editor — Display
  {
    id: 'editor.diffLayout',
    section: 'editor',
    label: 'Diff Layout',
    description: 'How new diff tabs open — inline unified or side by side split'
  },
  {
    id: 'editor.wordWrap',
    section: 'editor',
    label: 'Word Wrap',
    description: 'How long lines wrap in the editor'
  },
  {
    id: 'editor.lineNumbers',
    section: 'editor',
    label: 'Line Numbers',
    description: 'Line number display mode'
  },
  {
    id: 'editor.renderWhitespace',
    section: 'editor',
    label: 'Render Whitespace',
    description: 'When to render whitespace characters'
  },
  {
    id: 'editor.renderLineHighlight',
    section: 'editor',
    label: 'Current Line Highlight',
    description: 'How the line containing the cursor is highlighted'
  },
  {
    id: 'editor.lineHeight',
    section: 'editor',
    label: 'Line Height',
    description: 'Editor line height in pixels derived from font size when zero'
  },
  {
    id: 'editor.scrollBeyondLastLine',
    section: 'editor',
    label: 'Scroll Beyond Last Line',
    description: 'Allow scrolling past the final line of the file'
  },
  {
    id: 'editor.padding.top',
    section: 'editor',
    label: 'Padding Top',
    description: 'Padding above the first editor line in pixels'
  },
  {
    id: 'editor.padding.bottom',
    section: 'editor',
    label: 'Padding Bottom',
    description: 'Padding below the last editor line in pixels'
  },
  // Editor — Cursor
  {
    id: 'editor.cursorBlinking',
    section: 'editor',
    label: 'Cursor Blinking',
    description: 'Whether the cursor blinks or stays solid'
  },
  // Editor — Behavior
  {
    id: 'editor.tabSize',
    section: 'editor',
    label: 'Tab Size',
    description: 'Number of spaces per tab stop'
  },
  {
    id: 'editor.insertSpaces',
    section: 'editor',
    label: 'Insert Spaces',
    description: 'Insert spaces instead of a tab character when pressing Tab'
  },
  {
    id: 'editor.guides.indentation',
    section: 'editor',
    label: 'Indentation Guides',
    description: 'Show indentation guide lines'
  },
  {
    id: 'editor.folding',
    section: 'editor',
    label: 'Code Folding',
    description: 'Enable code folding in the gutter'
  },
  // Editor — Formatting
  {
    id: 'editor.formatter',
    section: 'editor',
    label: 'Formatter',
    description: 'Code formatter engine Prettier Biome Vue SFC'
  },
  // Editor — Auto-save
  {
    id: 'editor.formatOnSave',
    section: 'editor',
    label: 'Format on Save',
    description: 'Auto-format the file on save requires a language formatter'
  },
  {
    id: 'editor.formatOnPaste',
    section: 'editor',
    label: 'Format on Paste',
    description: 'Auto-format content when pasting into the editor'
  },
  {
    id: 'editor.quickSuggestions',
    section: 'editor',
    label: 'Quick Suggestions',
    description: 'Show code completion suggestions while typing'
  },
  {
    id: 'editor.suggestOnTriggerCharacters',
    section: 'editor',
    label: 'Suggest on Trigger Characters',
    description: 'Show suggestions after language-specific trigger characters'
  },
  {
    id: 'editor.acceptSuggestionOnEnter',
    section: 'editor',
    label: 'Accept Suggestion on Enter',
    description: 'Control when Enter accepts the selected completion suggestion'
  },
  {
    id: 'editor.tabCompletion',
    section: 'editor',
    label: 'Tab Completion',
    description: 'Insert the best matching suggestion when pressing Tab'
  },
  {
    id: 'editor.wordBasedSuggestions',
    section: 'editor',
    label: 'Word Based Suggestions',
    description: 'Include words from open documents in completion suggestions'
  },
  {
    id: 'editor.hover.enabled',
    section: 'editor',
    label: 'Hover Information',
    description: 'Show documentation and type information when hovering code'
  },
  {
    id: 'editor.hover.delay',
    section: 'editor',
    label: 'Hover Delay',
    description: 'Delay before editor hover information appears'
  },
  {
    id: 'editor.lsp.enabled',
    section: 'editor',
    label: 'Language Servers',
    description:
      'Run language servers (LSP) for completions, problems, hover documentation and go to definition'
  },
  {
    id: 'editor.lsp.completions',
    section: 'editor',
    label: 'Server Completions',
    description: 'Include language server suggestions in the completion popup (IntelliSense)'
  },
  {
    id: 'editor.lsp.diagnostics',
    section: 'editor',
    label: 'Problems',
    description: 'Underline errors and warnings reported by the language server (diagnostics, lint)'
  },
  {
    id: 'editor.lsp.hover',
    section: 'editor',
    label: 'Server Hover Documentation',
    description: 'Ask the language server for type information when hovering a symbol'
  },
  {
    id: 'editor.lsp.clickToDefinition',
    section: 'editor',
    label: 'Click to Definition',
    description:
      'Ctrl-click or Cmd-click a symbol to jump to its definition (go to definition, follow symbol)'
  },
  {
    id: 'editor.lsp.syncDelay',
    section: 'editor',
    label: 'Language Server Sync Delay',
    description: 'Quiet period before an edit is sent to the language server'
  },
  {
    id: 'editor.lsp.disabled',
    section: 'editor',
    label: 'Language Servers — catalog and add your own',
    description:
      'See every language server Kleron knows, whether it was found, how to install a missing one, enable or disable each, and add your own via lsp.json (LSP catalog, gopls, pyright, rust-analyzer, clangd)'
  },
  {
    id: 'editor.autoClosingPairs',
    section: 'editor',
    label: 'Auto Closing Pairs',
    description: 'Automatically insert the closing bracket or quote as you type'
  },
  {
    id: 'editor.matchBrackets',
    section: 'editor',
    label: 'Match Brackets',
    description: 'Highlight matching brackets around the cursor'
  },
  {
    id: 'editor.autoSave',
    section: 'editor',
    label: 'Auto Save',
    description: 'When to automatically save dirty files'
  },
  {
    id: 'editor.autoSaveDelay',
    section: 'editor',
    label: 'Auto Save Delay',
    description: 'Delay in milliseconds before auto-save triggers'
  },
  // Editor — External
  {
    id: 'editor.externalCommand',
    section: 'editor',
    label: 'Editor Command',
    description: 'Command used to open files code cursor subl zed system default external editor'
  },
  {
    id: 'editor.externalArgs',
    section: 'editor',
    label: 'Editor Arguments',
    description: 'Argument template for opening at a specific line file path line number'
  },

  // Terminal — Font
  {
    id: 'terminal.fontFamily',
    section: 'terminal',
    label: 'Font Family',
    description: 'Font stack used in the terminal separate from the editor'
  },
  {
    id: 'terminal.fontSize',
    section: 'terminal',
    label: 'Font Size',
    description: 'Terminal font size in pixels'
  },
  // Terminal — Cursor
  {
    id: 'terminal.cursorBlink',
    section: 'terminal',
    label: 'Cursor Blink',
    description: 'Blink the terminal cursor'
  },
  {
    id: 'terminal.cursorStyle',
    section: 'terminal',
    label: 'Cursor Style',
    description: 'Terminal cursor shape'
  },
  // Terminal — Behavior
  {
    id: 'terminal.defaultShell',
    section: 'terminal',
    label: 'Default Shell',
    description: 'Shell used when opening new terminals Auto detects the platform default'
  },
  {
    id: 'terminal.defaultCwd',
    section: 'terminal',
    label: 'Default Directory',
    description: 'Working directory a new terminal opens in active repo or PM root'
  },
  {
    id: 'terminal.scrollback',
    section: 'terminal',
    label: 'Scrollback',
    description: 'Maximum number of lines retained in the terminal scrollback buffer'
  },
  {
    id: 'terminal.copyOnSelect',
    section: 'terminal',
    label: 'Copy on Select',
    description: 'Automatically copy selected text to the clipboard'
  },
  {
    id: 'terminal.rightClickPaste',
    section: 'terminal',
    label: 'Right-click Paste',
    description: 'Paste from clipboard on right-click in the terminal'
  },
  {
    id: 'terminal.shiftEnterNewline',
    section: 'terminal',
    label: 'Shift+Enter Newline',
    description: 'Send Shift Enter as a newline in terminal CLI applications'
  },
  {
    id: 'terminal.padding',
    section: 'terminal',
    label: 'Terminal Padding',
    description: 'Padding in pixels around the terminal content'
  },

  // Appearance
  {
    id: 'appearance.colorMode',
    section: 'appearance',
    label: 'Color Mode',
    description: 'Light dark or follow the operating system appearance theme'
  },
  {
    id: 'appearance.uiFont',
    section: 'appearance',
    label: 'UI Font',
    description: 'Override the default UI font Nunito Sans with a system font'
  },
  {
    id: 'appearance.primaryColor',
    section: 'appearance',
    label: 'Primary Color',
    description: 'Accent color for buttons active states and links'
  },
  {
    id: 'appearance.secondaryColor',
    section: 'appearance',
    label: 'Secondary Color',
    description: 'Alternative accent for secondary actions and badges'
  },
  {
    id: 'appearance.neutralColor',
    section: 'appearance',
    label: 'Neutral Color',
    description: 'Base color for backgrounds text and borders'
  },
  {
    id: 'appearance.oledMode',
    section: 'appearance',
    label: 'OLED Mode',
    description:
      'Use true-black backgrounds for OLED displays deepens backgrounds while preserving theme colors'
  },
  {
    id: 'appearance.dimMode',
    section: 'appearance',
    label: 'Dim Mode',
    description:
      'Deepen all neutral backgrounds one shade preserves theme colors darker values overrides OLED Mode'
  },
  {
    id: 'appearance.terminalAnsiPalette',
    section: 'appearance',
    label: 'Terminal ANSI Palette',
    description: 'Curated 16-color palette for terminal output Solarized One Dark Dracula'
  },
  {
    id: 'appearance.uiScale',
    section: 'appearance',
    label: 'UI Scale',
    description: 'Zoom level for the interface'
  },
  {
    id: 'appearance.uiFontScale',
    section: 'appearance',
    label: 'UI Font Size',
    description: 'Scale multiplier for all text sizes in the interface'
  },
  {
    id: 'appearance.uiRadius',
    section: 'appearance',
    label: 'UI Radius',
    description: 'Base border radius'
  },

  // Layout
  {
    id: 'layout.activePreset',
    section: 'layout',
    label: 'Default Preset',
    description:
      'The panel layout applied when opening the app or switching projects Orchestration Minimal Writing Designer Agentic Chat Mode seed'
  },
  {
    id: 'layout.defaultMode',
    section: 'layout',
    label: 'Default Mode',
    description:
      'Workspace mode used on first launch when none is stored Chat Mode Editor Mode Agent Mode protected conversation zone'
  },
  {
    id: 'layout.rememberPerProject',
    section: 'layout',
    label: 'Remember per Project',
    description:
      'When enabled the active layout preset is saved and restored separately for each project'
  },

  // Git
  {
    id: 'git.history.maxCommits',
    section: 'git',
    label: 'Max history commits',
    description: 'Maximum number of commits loaded in the Git panel history graph'
  },
  {
    id: 'git.history.scope',
    section: 'git',
    label: 'Default history scope',
    description: 'Default scope filter for the Git history graph all current local branches'
  },
  {
    id: 'git.history.showRemoteRefs',
    section: 'git',
    label: 'Show remote-tracking refs',
    description: 'Show origin remote branch pills decorations in the Git history graph'
  },

  // Explorer
  {
    id: 'explorer.hideIgnoredFiles',
    section: 'explorer',
    label: 'Hide ignored files',
    description:
      'Hide git-ignored files and folders from the File Explorer tree instead of dimming them'
  },

  // Preview
  {
    id: 'preview.activeConfig',
    section: 'preview',
    label: 'Active Config',
    description: 'Select which build configuration to use in the Preview panel'
  },
  {
    id: 'preview.captureScreenshots',
    section: 'preview',
    label: 'Capture Screenshots',
    description: 'Automatically capture an element screenshot when picking in the preview'
  },
  {
    id: 'preview.configs',
    section: 'preview',
    label: 'Build Configurations',
    description:
      'Named build configurations for the preview dev server command working directory monorepo'
  },

  {
    id: 'preview.defaultCwd',
    section: 'preview',
    label: 'Target Folder',
    description:
      'Which folder the preview dev server runs in active repo follows the Picker or PM root'
  },

  {
    id: 'preview.autoStartOnProjectOpen',
    section: 'preview',
    label: 'Auto-start on Project Open',
    description: 'Automatically start the preview dev server when a project is opened'
  },
  {
    id: 'preview.defaultZoom',
    section: 'preview',
    label: 'Default Zoom',
    description: 'Page zoom level new preview sessions start at scale percent magnification'
  },

  // Context Cards
  {
    id: 'contextCards.maxPinned',
    section: 'contextCards',
    label: 'Max Pinned Cards',
    description: 'Maximum number of context cards that can be pinned at once'
  },
  {
    id: 'contextCards.autoDismissOnSend',
    section: 'contextCards',
    label: 'Auto-dismiss on Send',
    description: 'Automatically dismiss unpinned context cards after sending a message'
  },
  {
    id: 'contextCards.defaultPreviewExpanded',
    section: 'contextCards',
    label: 'Expand Preview by Default',
    description: 'Show the preview pane inside context cards expanded by default'
  },

  // Panel Defaults
  {
    id: 'panels.defaultVisible.explorer',
    section: 'layout',
    label: 'File Explorer',
    description: 'Show the File Explorer panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.terminal',
    section: 'layout',
    label: 'Terminal',
    description: 'Show the Terminal panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.agents',
    section: 'layout',
    label: 'Agents',
    description: 'Show the Agents panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.git',
    section: 'layout',
    label: 'Git',
    description: 'Show the Git panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.editor',
    section: 'layout',
    label: 'Editor',
    description: 'Show the Editor panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.markdown',
    section: 'layout',
    label: 'Markdown',
    description: 'Show the Markdown panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.preview',
    section: 'layout',
    label: 'Preview',
    description: 'Show the Preview panel on launch when no saved layout exists'
  },

  // Chat
  {
    id: 'chat.defaultModel',
    section: 'chat',
    label: 'Default Chat Model',
    description: 'The agent pre-selected when opening a new chat session'
  },
  {
    id: 'chat.defaultCwd',
    section: 'chat',
    label: 'Default Directory',
    description: 'Working directory a new conversation pins at creation active repo or PM root'
  },
  {
    id: 'chat.lastComposerSelection',
    section: 'chat',
    label: 'Last Composer Selection',
    description: 'Last agent and effort from the command bar seeds new chats'
  },
  {
    id: 'chat.showThinkingBlocks',
    section: 'chat',
    label: 'Show Thinking Blocks',
    description: 'Show agent thinking reasoning blocks in the chat transcript'
  },
  {
    id: 'chat.freshMode',
    section: 'chat',
    label: 'Default Fresh Mode',
    description: 'New conversations start with Fresh Mode on for one-off questions'
  },
  {
    id: 'chat.maxConversations',
    section: 'chat',
    label: 'Max Conversations',
    description: 'Maximum conversations retained before old unpinned chats are pruned'
  },
  {
    id: 'chat.warnOnAgentSwitch',
    section: 'chat',
    label: 'Warn on Agent Switch',
    description: 'Confirm before switching agents in an active resume session'
  },
  {
    id: 'chat.giphyApiKey',
    section: 'chat',
    label: 'GIPHY API Key',
    description: 'Required for the GIF picker in chat GIPHY search disabled until set'
  },
  {
    id: 'chat.claudeStreamInput',
    section: 'chat',
    label: 'Stream Input',
    description: 'Experimental Claude Code stream JSON input transport'
  },
  {
    id: 'chat.claudeSessionIdleTimeoutMinutes',
    section: 'chat',
    label: 'Session Idle Timeout',
    description: 'Minutes of inactivity before a Claude session is considered idle'
  },
  {
    id: 'chat.permissionMode',
    section: 'chat',
    label: 'Default Permission Mode',
    description: 'Default Auto or Plan tool permission handling for new Claude chats'
  },
  {
    id: 'chat.densityMode',
    section: 'chat',
    label: 'Chat Density',
    description:
      'Default Cozy Spacious Compact Quiet transcript spacing thinking tool collapse visibility'
  },
  {
    id: 'chat.messageWindowSize',
    section: 'chat',
    label: 'Message Window Size',
    description: 'Number of recent messages loaded into the chat transcript viewport pagination'
  },
  {
    id: 'chat.queue.autoSend',
    section: 'chat',
    label: 'Auto-Send Queued Messages',
    description: 'Message queue drain send automatically after turn finishes push interrupt backlog'
  },
  {
    id: 'chat.subagents.expandByDefault',
    section: 'chat',
    label: 'Expand Subagents by Default',
    description:
      'Open subagent cards in the chat transcript expanded prompt activity result Task Agent invoke_subagent kleron_delegate'
  },
  {
    id: 'chat.tools.autoExpandMode',
    section: 'chat',
    label: 'Tool Call Expansion',
    description:
      'How tool calls expand in the chat transcript active only always never auto-collapse finished running open'
  },
  {
    id: 'chat.tools.maxVisibleCalls',
    section: 'chat',
    label: 'Max Visible Tool Calls',
    description:
      'How many tool calls to show in a round before folding the rest behind a show all toggle cap limit compact'
  },
  {
    id: 'artifacts.enabled',
    section: 'chat',
    label: 'Artifacts',
    description:
      'Agent authored documents HTML SVG Markdown Mermaid artifact panel versioned store publish'
  },
  {
    id: 'artifacts.networkAllowlist',
    section: 'chat',
    label: 'Artifact Network Allowlist',
    description:
      'Artifact HTML network egress allowed hosts CDN unpkg jsdelivr tailwind fonts sandbox security block localhost'
  },
  {
    id: 'artifacts.refineExecutor',
    section: 'chat',
    label: 'Refine Artifacts With',
    description:
      'Artifact refine with cross model regeneration executor local CLI delegate cheap Claude Codex cloud default'
  },
  {
    id: 'artifacts.refineAgent',
    section: 'chat',
    label: 'Refine Model',
    description: 'Artifact refine default model agent delegate brand revision regenerate'
  },
  {
    id: 'chat.speech.enabled',
    section: 'chat',
    label: 'Speech',
    description: 'Enable local voice input and text to speech output for chat'
  },
  {
    id: 'chat.speech.tts.enabled',
    section: 'chat',
    label: 'Read Messages Aloud',
    description: 'Text to speech voice engine playback rate and voice settings'
  },
  {
    id: 'chat.speech.stt.enabled',
    section: 'chat',
    label: 'Dictate Prompts',
    description: 'Speech to text dictation Whisper model language microphone input'
  },

  // Insights
  {
    id: 'insights.defaultTab',
    section: 'insights',
    label: 'Default Tab',
    description: 'Console network or storage tab opened by default in Insights'
  },

  // Kleron Runtime Adapter (agent bridge MCP)
  {
    id: 'agents.mcp.enabled',
    section: 'adapter',
    label: 'Agent Bridge (MCP)',
    description:
      'Kleron runtime adapter internal MCP server agent bridge parity tools ask user task checklist kleron_ask_user'
  },
  {
    id: 'agents.mcp.interactionTimeoutMinutes',
    section: 'adapter',
    label: 'Interaction Timeout (minutes)',
    description: 'Blocking agent question plan approval timeout minutes MCP bridge runtime adapter'
  },
  {
    id: 'agents.mcp.interactionAckSeconds',
    section: 'adapter',
    label: 'Tool-Call Hold (seconds)',
    description:
      'Ack window seconds release agent tool call MCP client 60s request timeout detach question card resume follow-up message'
  },
  {
    id: 'agents.mcp.strictClaudeConfig',
    section: 'adapter',
    label: 'Strict Claude MCP Config',
    description: 'strict-mcp-config hermetic Claude sessions only Kleron MCP server runtime adapter'
  },
  {
    id: 'agents.planFlow.enabled',
    section: 'adapter',
    label: 'Plan Mode for Non-Claude Agents',
    description:
      'Generalize plan mode emulated Codex prompt discipline kleron_propose_plan approval runtime adapter'
  },
  {
    id: 'chat.codexMultiTurn',
    section: 'adapter',
    label: 'Codex Multi-Turn Chat',
    description: 'Codex exec resume multi-turn conversation context thread runtime adapter'
  },
  {
    id: 'agents.delegator.enabled',
    section: 'adapter',
    label: 'Enable Delegator',
    description:
      'Delegator delegate offload subtask cheaper model read-and-digest context protection kleron_delegate runtime adapter'
  },
  {
    id: 'agents.delegator.defaultDelegate',
    section: 'adapter',
    label: 'Default Delegate Model',
    description:
      'Delegator default delegate model brand-qualified ollama claude per-call override runtime adapter'
  },
  {
    id: 'agents.delegator.assertiveness',
    section: 'adapter',
    label: 'Claude Steer Strength',
    description:
      'Delegator assertiveness pushiness Claude steer strength system prompt suggest encourage insist force disable native subagent Task runtime adapter'
  },
  {
    id: 'agents.delegator.allowBash',
    section: 'adapter',
    label: 'Allow Shell Commands',
    description:
      'Delegator delegate bash shell commands allow write edit files project root builds tests git runtime adapter'
  },
  {
    id: 'agents.delegator.commandAllowlist',
    section: 'adapter',
    label: 'Allowed Shell Commands',
    description:
      'Delegator delegate command allowlist allowed shell commands policy guardrail npm npx vitest lint typecheck runtime adapter'
  },
  {
    id: 'agents.delegator.router.enabled',
    section: 'adapter',
    label: 'Smart Routing',
    description:
      'Delegator router smart routing auto route omit model tier ladder Jev decision profile runtime adapter'
  },
  {
    id: 'agents.delegator.router.ladder',
    section: 'adapter',
    label: 'Tier Ladder',
    description:
      'Delegator router tier ladder local cheap standard strong models ordered suggest from catalog ollama claude openrouter vercel codex cursor runtime adapter'
  },
  {
    id: 'agents.delegator.router.confidenceThreshold',
    section: 'adapter',
    label: 'Confidence Threshold',
    description:
      'Delegator router confidence threshold bump tier up low confidence profile policy runtime adapter'
  },
  {
    id: 'agents.delegator.router.preferLocal',
    section: 'adapter',
    label: 'Prefer Local Models',
    description: 'Delegator router prefer local ollama cheap tier offline free runtime adapter'
  },
  {
    id: 'agents.delegator.router.peerCap',
    section: 'adapter',
    label: 'Peer Cap',
    description:
      'Delegator router peer cap one tier below orchestrator calling agent ceiling maxTier runtime adapter'
  },
  {
    id: 'agents.delegator.router.escalateOnFailure',
    section: 'adapter',
    label: 'Escalate on Failure',
    description:
      'Delegator router escalate retry failure timeout next model higher tier once runtime adapter'
  },
  {
    id: 'agents.delegator.router.sessionBudgetUsd',
    section: 'adapter',
    label: 'Session Budget',
    description:
      'Delegator router session budget conversation spend cost limit usd dollars clamp cheap local runtime adapter'
  },
  {
    id: 'agents.delegator.router.dailyBudgetUsd',
    section: 'adapter',
    label: 'Daily Budget',
    description:
      'Delegator router daily budget spend cost limit usd dollars midnight clamp cheap local runtime adapter'
  },
  {
    id: 'agents.delegator.router.exposePreviewTool',
    section: 'adapter',
    label: 'Route Preview Tool',
    description:
      'Delegator router preview tool kleron_delegate_route dry run debug ladder mcp diagnostic runtime adapter'
  },
  {
    id: 'agents.preview.control',
    section: 'adapter',
    label: 'Let Agents Drive the Preview',
    description:
      'Preview control agents observe drive navigate screenshot console network dev server origin grant approval runtime adapter'
  },
  {
    id: 'agents.preview.allowEvaluate',
    section: 'adapter',
    label: 'Allow Preview Evaluate',
    description:
      'Preview evaluate arbitrary JavaScript run page context kleron_preview_evaluate triple-gated grant powerful runtime adapter'
  },
  {
    id: 'agents.preview.allowInput',
    section: 'adapter',
    label: 'Allow Preview Input',
    description:
      'Preview input click type dispatch kleron_preview_click type modal form fill triple-gated grant runtime adapter'
  },

  // Project Management — Kanban
  {
    id: 'kanban.enabled',
    section: 'projectManagement',
    label: 'Kanban Board',
    description:
      'Git-tracked kanban store project management cards columns agent tools kleron_kanban .kleron board'
  },
  {
    id: 'archive.kanban',
    section: 'projectManagement',
    label: 'Archive Deleted Cards',
    description:
      'Archive soft-delete kanban cards .kleron board .arch folder recycle trash safety net permanent project management'
  },
  {
    id: 'archive.wiki',
    section: 'projectManagement',
    label: 'Archive Deleted Docs',
    description:
      'Archive soft-delete wiki docs .kleron wiki .arch folder recycle trash safety net permanent project management'
  },
  {
    id: 'kanban.autoInitBoard',
    section: 'projectManagement',
    label: 'Auto-Initialize Board',
    description:
      'Create board.json automatically when opening a project kanban .kleron project management'
  },
  {
    id: 'kanban.showTriageSection',
    section: 'projectManagement',
    label: 'Show Triage Section',
    description: 'Show triage cards section in the kanban board panel project management'
  },
  {
    id: 'kanban.confirmCardDelete',
    section: 'projectManagement',
    label: 'Confirm Card Delete',
    description: 'Show confirmation dialog before deleting a kanban card project management'
  },
  {
    id: 'kanban.autoDoneOnMerge',
    section: 'projectManagement',
    label: 'Auto-Done on Merge',
    description:
      'Move a bound card to done automatically when its worktree is merged kanban project management lifecycle'
  },
  {
    id: 'kanban.moveToInProgressOnKickoff',
    section: 'projectManagement',
    label: 'Move to In-Progress on Kickoff',
    description:
      'Move a card to in-progress automatically when its agent is kicked off kanban project management lifecycle'
  },
  {
    id: 'kanban.swarmConcurrency',
    section: 'projectManagement',
    label: 'Swarm Concurrency',
    description:
      'Maximum concurrent Fire To-Do swarm dispatches FIFO queue worktree runs project management kanban'
  },
  {
    id: 'kanban.cardDensity',
    section: 'projectManagement',
    label: 'Card Density',
    description:
      'How much information kanban cards show compact comfortable detailed layout density project management'
  },

  // Search-only registrations for settings rendered on other tabs that were
  // never added to this index (pre-existing gaps surfaced by the registry test).
  {
    id: 'agents.showBackgroundTasks',
    section: 'adapter',
    label: 'Show Background Tasks',
    description:
      "Show an agent's in-flight background tasks run_in_background bash sub-agents agents panel run card"
  },
  {
    id: 'media.waveformResolution',
    section: 'layout',
    label: 'Waveform Resolution',
    description: 'Number of bars drawn in the Media panel audio waveform detail resolution'
  },
  {
    id: 'media.defaultPlaybackSpeed',
    section: 'layout',
    label: 'Default Playback Speed',
    description: 'Playback speed audio and video start at in the Media panel default rate'
  },
  {
    id: 'onboarding.completed',
    section: 'general',
    label: 'Onboarding Completed',
    description: 'Whether the first-run onboarding wizard has been completed reset welcome'
  },

  // Wiki vault
  {
    id: 'wiki.enabled',
    section: 'projectManagement',
    label: 'Wiki Engine',
    description:
      'Enable the .kleron/wiki vault and kleron_wiki_* agent tools read search create update wiki docs knowledge base'
  },
  {
    id: 'wiki.autoCreateVault',
    section: 'projectManagement',
    label: 'Auto-Create Vault',
    description: 'Create wiki vault automatically on project open lazy initialize'
  },
  {
    id: 'wiki.kickoffLinkExpansionLimit',
    section: 'projectManagement',
    label: 'Kickoff Expansion Limit',
    description:
      'Max characters per wiki doc inlined into card kickoff payloads wikilink expansion limit truncation'
  },
  {
    id: 'wiki.defaultMode',
    section: 'projectManagement',
    label: 'Default View Mode',
    description: 'Wiki doc default view mode read edit reader editor wiki panel open'
  },
  {
    id: 'wiki.showToc',
    section: 'projectManagement',
    label: 'Show Table of Contents',
    description: 'Wiki read view table of contents toc rail scroll spy headings outline'
  },
  {
    id: 'wiki.showMeta',
    section: 'projectManagement',
    label: 'Show Metadata',
    description: 'Wiki read view frontmatter metadata properties rail key value info aside'
  },
  {
    id: 'wiki.showBacklinks',
    section: 'projectManagement',
    label: 'Show Backlinks',
    description:
      'Wiki read view backlinks footer references docs cards that link here incoming links'
  },

  // Workstreams
  {
    id: 'workstreams.enabled',
    section: 'projectManagement',
    label: 'Workstreams',
    description:
      'Enable workstreams higher-order grouping buckets epic story tracks phases stable card tags streams view project management'
  },
  {
    id: 'workstreams.typeName',
    section: 'projectManagement',
    label: 'Workstream Type Name',
    description: 'Display noun for a workstream workstream phase epic track project management'
  },
  {
    id: 'workstreams.typeInitial',
    section: 'projectManagement',
    label: 'Workstream Tag Prefix',
    description: 'Tag prefix initial letter prepended to workstream tags WA WB project management'
  },
  {
    id: 'workstreams.numberingModel',
    section: 'projectManagement',
    label: 'Workstream Numbering Model',
    description:
      'How workstream tag suffix is generated alpha base-26 integer decimal major minor project management'
  },
  {
    id: 'workstreams.forceAssignment',
    section: 'projectManagement',
    label: 'Require Workstream Assignment',
    description:
      'Require every card to be assigned to a workstream force assignment mandatory project management'
  },
  {
    id: 'workstreams.allowProjectOverride',
    section: 'projectManagement',
    label: 'Allow Workstream Project Override',
    description:
      'Allow individual projects to override global workstream defaults per-project config project management'
  },

  // AI / Local Models
  {
    id: 'ollama.baseUrl',
    section: 'ai',
    label: 'Ollama Base URL',
    description: 'Ollama server URL default localhost 11434'
  },
  {
    id: 'ollama.models',
    section: 'ai',
    label: 'Per-Feature Model Overrides',
    description: 'Insights Tab Naming Commit Draft model overrides'
  },
  {
    id: 'agents.httpAgentic.temperature',
    section: 'ai',
    label: 'Chat Agent Temperature',
    description:
      'Ollama OpenRouter Vercel Gateway Kimi local chat agent sampling temperature deterministic tool use'
  },
  {
    id: 'ollama.numCtx',
    section: 'ai',
    label: 'Ollama Context Window (num_ctx)',
    description: 'Ollama context window num_ctx tokens history multi-turn truncation memory'
  },
  {
    id: 'openrouter.apiKey',
    section: 'ai',
    label: 'OpenRouter API Key',
    description: 'OpenRouter API key encrypted keyring secret provider'
  },
  {
    id: 'openrouter.baseUrl',
    section: 'ai',
    label: 'OpenRouter Base URL',
    description: 'OpenRouter API base URL https://openrouter.ai/api/v1'
  },
  {
    id: 'openrouter.referer',
    section: 'ai',
    label: 'OpenRouter HTTP-Referer',
    description: 'OpenRouter HTTP-Referer app attribution rankings'
  },
  {
    id: 'openrouter.title',
    section: 'ai',
    label: 'OpenRouter App Title',
    description: 'OpenRouter X-Title app name attribution Kleron'
  },
  {
    id: 'vercelGateway.apiKey',
    section: 'ai',
    label: 'Vercel AI Gateway API Key',
    description: 'Vercel AI Gateway API key encrypted keyring secret provider'
  },
  {
    id: 'vercelGateway.baseUrl',
    section: 'ai',
    label: 'Vercel AI Gateway Base URL',
    description: 'Vercel AI Gateway API base URL https://ai-gateway.vercel.sh/v1'
  },
  {
    id: 'typesafe.apiKey',
    section: 'ai',
    label: 'TypeSafe API Key',
    description: 'TypeSafe Jev decision model API key encrypted keyring secret provider'
  },
  {
    id: 'decision.transports',
    section: 'ai',
    label: 'Decision Transport Order',
    description: 'Jev decision service transport order TypeSafe Vercel OpenRouter router'
  },
  {
    id: 'decision.model',
    section: 'ai',
    label: 'Decision Model',
    description: 'Jev decision model id jev-latest router'
  },
  {
    id: 'decision.timeoutMs',
    section: 'ai',
    label: 'Decision Timeout (ms)',
    description: 'Jev decision service per-transport timeout milliseconds router fallback'
  },
  {
    id: 'kimi.apiKey',
    section: 'ai',
    label: 'Kimi API Key',
    description: 'Moonshot Kimi API key encrypted keyring secret provider'
  },
  {
    id: 'kimi.baseUrl',
    section: 'ai',
    label: 'Kimi Base URL',
    description: 'Moonshot Kimi API base URL api.moonshot.cn api.moonshot.ai international'
  },
  {
    id: 'antigravity.overrideIdeVersion',
    section: 'ai',
    label: 'Antigravity Override IDE Version',
    description:
      'Explicit Antigravity IDE version override Google Cascade language server version gate'
  },
  {
    id: 'antigravity.turnTimeoutMs',
    section: 'ai',
    label: 'Antigravity Turn Timeout',
    description:
      'Wall-clock timeout for a single Antigravity Cascade RPC call Google Gemini language server'
  },
  {
    id: 'antigravity.backgroundWaitMaxSeconds',
    section: 'ai',
    label: 'Antigravity Background Wait Max',
    description:
      'How long a Gemini Antigravity turn with timers background commands or subagents still running stays parked before resuming the cascade'
  },
  {
    id: 'secrets.allowPlaintextFallback',
    section: 'ai',
    label: 'Allow plaintext fallback',
    description: 'Store API keys plaintext when OS keyring unavailable Linux safeStorage secrets'
  },

  // MCP
  {
    id: 'mcp.library',
    section: 'mcp',
    label: 'MCP',
    description:
      'View configured Model Context Protocol servers and tools available to agents in this project or globally, from Claude Code and Codex'
  },

  // Ouro
  {
    id: 'ouro.maxIterations',
    section: 'ouro',
    label: 'Max Iterations',
    description: 'Default LoopBack ceiling for new Ouro graphs loop iteration cap'
  },
  {
    id: 'ouro.tokenBudget',
    section: 'ouro',
    label: 'Token Budget',
    description: 'Global token budget cap for an Ouro run 0 unlimited'
  },
  {
    id: 'ouro.costBudgetUsd',
    section: 'ouro',
    label: 'Cost Budget USD',
    description: 'Global dollar cost budget cap for an Ouro run 0 unlimited'
  },
  {
    id: 'ouro.judgeModel',
    section: 'ouro',
    label: 'Guard Judge Model',
    description: 'Default hybrid guard LLM judge model delegate ollama claude'
  },
  {
    id: 'ouro.codexCloudEnvId',
    section: 'ouro',
    label: 'Codex Cloud Environment ID',
    description: 'Default Codex Cloud env id for codex cloud exec --env Ouro remote tasks'
  },
  {
    id: 'ouro.notify.enabled',
    section: 'ouro',
    label: 'Enable Notify',
    description: 'Surface guard notify actions as non-blocking toast push alerts'
  },
  {
    id: 'ouro.notify.channel',
    section: 'ouro',
    label: 'Notify Channel',
    description: 'Where guard notify events land toast push both'
  },
  {
    id: 'ouro.alarm.enabled',
    section: 'ouro',
    label: 'Enable Alarm',
    description: 'Raise a blocking modal when a guard alarm action fires'
  },
  {
    id: 'ouro.alarm.playSound',
    section: 'ouro',
    label: 'Alarm Play Sound',
    description: 'Play a sound with the Ouro alarm modal'
  },

  // Wellbeing
  {
    id: 'wellbeing.enabled',
    section: 'wellbeing',
    label: 'Enable Wellbeing',
    description: 'Enable all wellbeing features reminders alerts and timers'
  },
  {
    id: 'wellbeing.toastPosition',
    section: 'wellbeing',
    label: 'Toast Position',
    description: 'Where wellbeing toasts appear on screen'
  },
  {
    id: 'wellbeing.hydration',
    section: 'wellbeing',
    label: 'Hydration Reminder',
    description: 'Periodic reminder to drink water interval brutal mode'
  },
  {
    id: 'wellbeing.posture',
    section: 'wellbeing',
    label: 'Posture Check',
    description: 'Periodic reminder to straighten up and stretch interval brutal mode'
  },
  {
    id: 'wellbeing.getUp',
    section: 'wellbeing',
    label: 'Get Up Timer',
    description: 'Permanent reminder to get up and move manually dismissed interval brutal mode'
  },
  {
    id: 'wellbeing.extremeUsage',
    section: 'wellbeing',
    label: 'Extreme Usage Alert',
    description: 'Alert after cumulative hours of daily usage across sessions max hours brutal mode'
  },
  {
    id: 'wellbeing.dynamicTimers',
    section: 'wellbeing',
    label: 'Custom Timers',
    description: 'Custom timers configurable names messages intervals alert colors'
  },

  // Widgets
  {
    id: 'widgets.list',
    section: 'widgets',
    label: 'Widgets',
    description: 'Toggle widgets shown in the bottom bar built-in custom external'
  },

  // Shortcuts
  {
    id: 'shortcuts.bindings',
    section: 'shortcuts',
    label: 'Keyboard Shortcuts',
    description: 'View and customize keyboard bindings hotkeys key'
  }
]

export function useSettingsSearch(query: Ref<string>): {
  hasQuery: ComputedRef<boolean>
  matchedEntries: ComputedRef<Set<string> | null>
  matchedSections: ComputedRef<Set<string> | null>
  matchCount: ComputedRef<number>
} {
  const normalizedQuery = computed(() => query.value.trim().toLowerCase())
  const hasQuery = computed(() => normalizedQuery.value.length > 0)

  const matchedEntries = computed<Set<string> | null>(() => {
    if (!hasQuery.value) return null
    const q = normalizedQuery.value
    const matched = new Set<string>()

    const matchedSectionIds = new Set<string>()
    for (const [sectionId, label] of Object.entries(SECTION_LABELS)) {
      if (label.toLowerCase().includes(q)) {
        matchedSectionIds.add(sectionId)
      }
    }

    for (const entry of SEARCH_REGISTRY) {
      if (matchedSectionIds.has(entry.section)) {
        matched.add(entry.id)
        continue
      }
      const searchText = `${entry.id} ${entry.label} ${entry.description}`.toLowerCase()
      if (searchText.includes(q)) {
        matched.add(entry.id)
      }
    }
    return matched
  })

  const matchedSections = computed<Set<string> | null>(() => {
    if (!matchedEntries.value) return null
    const sections = new Set<string>()
    for (const entry of SEARCH_REGISTRY) {
      if (matchedEntries.value.has(entry.id)) {
        sections.add(entry.section)
      }
    }
    return sections
  })

  const matchCount = computed(() => matchedEntries.value?.size ?? 0)

  return { hasQuery, matchedEntries, matchedSections, matchCount }
}
