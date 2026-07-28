// ---------------------------------------------------------------------------
// Shared Settings Metadata — per-key metadata driving validation + UI generation
// ---------------------------------------------------------------------------

import { DEFAULT_ARTIFACT_NETWORK_ALLOWLIST } from '../artifacts'
import type { SettingMetadata } from './types'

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
    key: 'startup.openAgents',
    valueType: 'boolean',
    default: false,
    description: 'Automatically open the Agents panel when a project is opened',
    group: 'startup'
  },

  // ── Onboarding ───────────────────────────────────────────────────────────
  {
    key: 'onboarding.completed',
    valueType: 'boolean',
    default: false,
    description: 'Whether the first-run onboarding wizard has been completed',
    group: 'startup'
  },
  {
    key: 'onboarding.tourShown',
    valueType: 'boolean',
    default: false,
    description: 'Whether the feature tour has run (fires once on first project open)',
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
  {
    key: 'general.minimalTopMenu',
    valueType: 'boolean',
    default: false,
    description:
      'Always collapse the top menu bar into a hamburger dropdown, regardless of window width',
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
    key: 'editor.syntaxPalette',
    valueType: 'string',
    default: 'ember',
    description: 'Curated syntax colour palette, shared by the editor and inline code previews',
    group: 'editor',
    enum: ['ember', 'kiln', 'frost', 'signal']
  },
  {
    key: 'editor.diffLayout',
    valueType: 'string',
    default: 'inline',
    description: 'How new diff tabs render — inline (unified) or side-by-side',
    group: 'editor',
    enum: ['inline', 'sideBySide']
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
  {
    key: 'editor.renderLineHighlight',
    valueType: 'string',
    default: 'line',
    description: 'How the line containing the cursor is highlighted',
    group: 'editor',
    enum: ['none', 'gutter', 'line', 'all']
  },
  {
    key: 'editor.lineHeight',
    valueType: 'number',
    default: 0,
    description: 'Line height in pixels (0 = derive from the font size)',
    group: 'editor',
    min: 0,
    max: 80
  },
  {
    key: 'editor.scrollBeyondLastLine',
    valueType: 'boolean',
    default: true,
    description: 'Allow scrolling past the last line of the file',
    group: 'editor'
  },
  {
    key: 'editor.mouseWheelZoom',
    valueType: 'boolean',
    default: false,
    description: 'Zoom the editor font with Ctrl + mouse wheel',
    group: 'editor'
  },
  {
    key: 'editor.formatOnType',
    valueType: 'boolean',
    default: false,
    description: 'Format the current line as you type (requires a language formatter)',
    group: 'editor'
  },
  {
    key: 'editor.autoClosingBrackets',
    valueType: 'string',
    default: 'languageDefined',
    description: 'When to automatically insert closing brackets',
    group: 'editor',
    enum: ['always', 'languageDefined', 'beforeWhitespace', 'never']
  },
  {
    key: 'editor.autoClosingQuotes',
    valueType: 'string',
    default: 'languageDefined',
    description: 'When to automatically insert closing quotes',
    group: 'editor',
    enum: ['always', 'languageDefined', 'beforeWhitespace', 'never']
  },
  {
    key: 'editor.matchBrackets',
    valueType: 'string',
    default: 'always',
    description: 'When to highlight the bracket matching the cursor',
    group: 'editor',
    enum: ['always', 'near', 'never']
  },
  {
    key: 'editor.padding.top',
    valueType: 'number',
    default: 0,
    description: 'Padding above the first line, in pixels',
    group: 'editor',
    min: 0,
    max: 100
  },
  {
    key: 'editor.padding.bottom',
    valueType: 'number',
    default: 0,
    description: 'Padding below the last line, in pixels',
    group: 'editor',
    min: 0,
    max: 100
  },
  {
    key: 'editor.quickSuggestions',
    valueType: 'boolean',
    default: true,
    description: 'Show autocomplete suggestions automatically while typing',
    group: 'editor'
  },
  {
    key: 'editor.suggestOnTriggerCharacters',
    valueType: 'boolean',
    default: true,
    description: 'Show suggestions when typing trigger characters such as "."',
    group: 'editor'
  },
  {
    key: 'editor.acceptSuggestionOnEnter',
    valueType: 'string',
    default: 'on',
    description: 'Whether the Enter key accepts the selected suggestion ("smart" only on a change)',
    group: 'editor',
    enum: ['on', 'smart', 'off']
  },
  {
    key: 'editor.tabCompletion',
    valueType: 'string',
    default: 'off',
    description: 'Whether the Tab key completes the nearest suggestion or snippet',
    group: 'editor',
    enum: ['off', 'on', 'onlySnippets']
  },
  {
    key: 'editor.snippetSuggestions',
    valueType: 'string',
    default: 'inline',
    description: 'Where snippet suggestions appear relative to other suggestions',
    group: 'editor',
    enum: ['top', 'bottom', 'inline', 'none']
  },
  {
    key: 'editor.wordBasedSuggestions',
    valueType: 'string',
    default: 'matchingDocuments',
    description: 'Source of word-based (non-semantic) completions',
    group: 'editor',
    enum: ['off', 'currentDocument', 'matchingDocuments', 'allDocuments']
  },
  {
    key: 'editor.parameterHints',
    valueType: 'boolean',
    default: true,
    description: 'Show parameter hints while typing function arguments',
    group: 'editor'
  },
  {
    key: 'editor.hover.enabled',
    valueType: 'boolean',
    default: true,
    description: 'Show hover tooltips with type information and documentation',
    group: 'editor'
  },
  {
    key: 'editor.hover.delay',
    valueType: 'number',
    default: 300,
    description: 'Delay in milliseconds before the hover tooltip appears',
    group: 'editor',
    min: 0,
    max: 2000
  },
  {
    key: 'editor.inlayHints',
    valueType: 'string',
    default: 'on',
    description: 'Show inline inlay hints (inferred types and parameter names)',
    group: 'editor',
    enum: ['on', 'off', 'onUnlessPressed', 'offUnlessPressed']
  },

  // ── Language servers ─────────────────────────────────────────────────────
  {
    key: 'editor.lsp.enabled',
    valueType: 'boolean',
    default: true,
    description:
      'Run language servers for supported files, providing completions, diagnostics, hover documentation and go-to-definition',
    group: 'editor'
  },
  {
    key: 'editor.lsp.diagnostics',
    valueType: 'boolean',
    default: true,
    description: 'Underline errors and warnings reported by the language server',
    group: 'editor'
  },
  {
    key: 'editor.lsp.completions',
    valueType: 'boolean',
    default: true,
    description: 'Include language-server suggestions in the completion popup',
    group: 'editor'
  },
  {
    key: 'editor.lsp.hover',
    valueType: 'boolean',
    default: true,
    description: 'Ask the language server for type information when hovering a symbol',
    group: 'editor'
  },
  {
    key: 'editor.lsp.syncDelay',
    valueType: 'number',
    default: 250,
    description: 'Quiet period in milliseconds before an edit is sent to the language server',
    group: 'editor',
    min: 0,
    max: 2000
  },
  {
    key: 'editor.lsp.typescript',
    valueType: 'boolean',
    default: true,
    description: 'Run a language server for TypeScript and JavaScript files',
    group: 'editor'
  },
  {
    key: 'editor.lsp.vue',
    valueType: 'boolean',
    default: true,
    description: 'Run a language server for Vue single-file components',
    group: 'editor'
  },
  {
    key: 'editor.lsp.rust',
    valueType: 'boolean',
    default: true,
    description: 'Run rust-analyzer for Rust files',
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
  // ── Version Control ──────────────────────────────────────────────────────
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
    key: 'panels.defaultVisible.agents',
    valueType: 'boolean',
    default: false,
    description: 'Show the Agents panel on launch when no saved layout exists',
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

  // ── Media Panel (rich controls — WS9-8) ─────────────────────────────────
  {
    key: 'media.waveformResolution',
    valueType: 'number',
    default: 96,
    description:
      'Number of bars drawn in the Media panel audio waveform — higher is more detailed but heavier to render',
    group: 'panels',
    min: 24,
    max: 256,
    step: 1
  },
  {
    key: 'media.defaultPlaybackSpeed',
    valueType: 'number',
    default: 1,
    description: 'Playback speed audio and video start at in the Media panel',
    group: 'panels',
    min: 0.5,
    max: 2,
    step: 0.25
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
  {
    key: 'layout.popoutBounds',
    valueType: 'record',
    default: {},
    description: 'Saved popout window positions and sizes keyed by panel ID',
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
  {
    key: 'chat.permissionMode',
    valueType: 'string',
    default: 'default',
    description:
      'Default permission mode for Claude stream chats — Default (prompt per tool), Auto (run tools without prompting), or Plan (present a plan first). The composer toggle persists here.',
    group: 'chat',
    enum: ['default', 'auto', 'plan']
  },
  {
    key: 'chat.densityMode',
    valueType: 'string',
    default: 'default',
    description:
      'Chat transcript density — Default/Cozy (roomy, tool cards), Spacious (airier, tool cards stay open in a group box), Compact (tight, rounds auto-collapse), or Quiet (tight; tools and thinking hidden)',
    group: 'chat',
    enum: ['default', 'spacious', 'compact', 'quiet']
  },
  {
    key: 'chat.queue.autoSend',
    valueType: 'boolean',
    default: true,
    description:
      'Send messages queued during a turn automatically once that turn finishes. Off holds them in the queue until you push or send them by hand.',
    group: 'chat'
  },

  // ── Chat — Artifacts ────────────────────────────────────────────────────────
  {
    key: 'artifacts.enabled',
    valueType: 'boolean',
    default: true,
    description:
      'Let agents publish self-contained documents (HTML, SVG, Markdown, Mermaid) into the git-tracked `.kleron/artifacts/` store and open them in the Artifact panel',
    group: 'chat'
  },
  {
    key: 'artifacts.networkAllowlist',
    valueType: 'string[]',
    default: [...DEFAULT_ARTIFACT_NETWORK_ALLOWLIST],
    description:
      'Hosts an HTML artifact is allowed to load scripts, styles and fonts from. Everything else is cancelled; `file://` and localhost stay blocked whatever is listed here',
    group: 'chat'
  },
  {
    key: 'artifacts.refineExecutor',
    valueType: 'string',
    default: 'local-agent',
    description:
      'Where the artifact panel\'s "Refine with…" action runs by default — a local CLI agent, a cheap local delegate model, or Claude / Codex cloud. Each run still lets you pick something else',
    group: 'chat'
  },
  {
    key: 'artifacts.refineAgent',
    valueType: 'string',
    default: '',
    description:
      "Model the default refine executor uses. Blank means that executor's own default (the Claude CLI default, or the Delegator's default delegate)",
    group: 'chat'
  },

  // ── Chat — Speech (TTS/STT) ─────────────────────────────────────────────────
  {
    key: 'chat.speech.enabled',
    valueType: 'boolean',
    default: false,
    description: 'Master toggle — all chat speech (voice in/out) features are disabled when off',
    group: 'chat'
  },
  {
    key: 'chat.speech.tts.enabled',
    valueType: 'boolean',
    default: false,
    description: 'Enable reading assistant messages aloud (Speak/Stop on each message)',
    group: 'chat'
  },
  {
    key: 'chat.speech.tts.provider',
    valueType: 'string',
    default: 'piper',
    description:
      'Text-to-speech engine — Piper (bundled, offline, uniform across platforms) or System (OS Web Speech voices, quality varies by platform)',
    group: 'chat',
    enum: ['system', 'piper']
  },
  {
    key: 'chat.speech.tts.voice',
    valueType: 'string',
    default: '',
    description: 'Selected voice id (provider-native). Empty uses the provider default.',
    group: 'chat'
  },
  {
    key: 'chat.speech.tts.rate',
    valueType: 'number',
    default: 1.0,
    description: 'Speech playback rate (0.5 = slower, 2.0 = faster)',
    group: 'chat',
    min: 0.5,
    max: 2
  },
  {
    key: 'chat.speech.tts.autoSpeak',
    valueType: 'boolean',
    default: false,
    description: 'Automatically speak new assistant messages as they complete',
    group: 'chat'
  },
  {
    key: 'chat.speech.stt.enabled',
    valueType: 'boolean',
    default: false,
    description: 'Enable dictating chat prompts with a mic button (speech-to-text)',
    group: 'chat'
  },
  {
    key: 'chat.speech.stt.provider',
    valueType: 'string',
    default: 'whisper',
    description:
      'Speech-to-text engine — Whisper (bundled, offline, uniform across platforms; downloads a model on first use) or System (browser SpeechRecognition, may use a network service)',
    group: 'chat',
    enum: ['system', 'whisper']
  },
  {
    key: 'chat.speech.stt.language',
    valueType: 'string',
    default: 'auto',
    description: "Spoken language for transcription — 'auto' to detect, or a code like 'en'",
    group: 'chat'
  },
  {
    key: 'chat.speech.stt.model',
    valueType: 'string',
    default: 'base',
    description:
      'Whisper model — larger is more accurate but slower and bigger to download (tiny ~78 MB → small ~488 MB)',
    group: 'chat',
    enum: ['tiny', 'tiny.en', 'base', 'base.en', 'small', 'small.en']
  },
  {
    key: 'chat.speech.stt.binaryPath',
    valueType: 'string',
    default: '',
    description: 'Path to a custom whisper-cli binary. Empty uses the bundled one.',
    group: 'chat'
  },
  {
    key: 'chat.speech.stt.modelPath',
    valueType: 'string',
    default: '',
    description:
      'Path to a custom GGML model file. Empty downloads and manages the selected model automatically.',
    group: 'chat'
  },

  // ── Dependencies / feature gating ────────────────────────────────────────
  {
    key: 'dependencies.gatingEnabled',
    valueType: 'boolean',
    default: true,
    description:
      'Respect installed dependencies — show agent and speech options disabled when their CLI or binary is not detected. Turn off to force-enable everything.',
    group: 'general'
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

  // ── Agents — Kleron MCP bridge ───────────────────────────────────────────
  {
    key: 'agents.mcp.enabled',
    valueType: 'boolean',
    default: true,
    description:
      "Attach Kleron's internal MCP server to agent CLI sessions — enables parity tools (kleron_ask_user, task checklist) and app tools for non-Claude agents",
    group: 'ai'
  },
  {
    key: 'agents.mcp.interactionTimeoutMinutes',
    valueType: 'number',
    default: 30,
    min: 1,
    max: 240,
    description:
      'Minutes a blocking agent question (kleron_ask_user, plan approval) waits for a user response before failing',
    group: 'ai'
  },
  {
    key: 'agents.mcp.strictClaudeConfig',
    valueType: 'boolean',
    default: false,
    description:
      "Pass --strict-mcp-config to Claude sessions so only Kleron's MCP server loads, ignoring user/project MCP configs (hermetic runs)",
    group: 'ai'
  },
  {
    key: 'agents.planFlow.enabled',
    valueType: 'boolean',
    default: true,
    description:
      'Generalize plan mode to non-Claude agents (Codex) — prompt-enforced read-only planning plus a blocking plan-approval card via kleron_propose_plan',
    group: 'ai'
  },
  {
    key: 'agents.showBackgroundTasks',
    valueType: 'boolean',
    default: true,
    description:
      "Show a live list of an agent's in-flight background tasks (run_in_background Bash, sub-agents) on its Agents-panel run card",
    group: 'ai'
  },
  {
    key: 'agents.httpAgentic.temperature',
    valueType: 'number',
    default: 0.3,
    min: 0,
    max: 2,
    step: 0.1,
    description:
      'Sampling temperature for the local chat agent (Ollama/OpenRouter/Kimi tool loop). Lower = more focused and deterministic tool use; raise for more varied prose. Does not affect Insights/tab-naming/commit features.',
    group: 'ai'
  },
  {
    key: 'agents.delegator.enabled',
    valueType: 'boolean',
    default: false,
    description:
      'Expose the Delegator tools (kleron_delegate / _await / _status) so an orchestrating agent can offload bounded subtasks (read-and-digest, or authoring a file) to a cheaper model — protecting its own context and tuning cost/latency.',
    group: 'ai'
  },
  {
    key: 'agents.delegator.defaultDelegate',
    valueType: 'string',
    default: '',
    description:
      'Default delegate model as a brand-qualified id, e.g. "ollama:qwen3:8b" or "claude:haiku". Used when a kleron_delegate call omits an explicit model. Leave blank to require a per-call model.',
    group: 'ai'
  },
  {
    key: 'agents.delegator.assertiveness',
    valueType: 'string',
    default: 'insist',
    description:
      'How hard to steer a Claude orchestrator toward the delegate tools (Claude weights a system-prompt instruction far more than a tool description, so this is the real lever). Suggest = expose tools only; Encourage = soft "prefer delegating"; Insist = imperative "you MUST delegate read-and-digest work"; Force = imperative AND disables Claude\'s native subagent (Task) tool so delegation is the only offload path. Only affects Claude sessions with the delegator enabled.',
    group: 'ai'
  },
  {
    key: 'agents.delegator.allowBash',
    valueType: 'boolean',
    default: false,
    description:
      'Let delegates run shell commands (builds, tests, git) via the `bash` tool. Off → `bash` is refused with an explanatory message. Delegates can always read, create and edit files, but those are confined to the project root; a shell is not, which is why it is opt-in.',
    group: 'ai'
  },
  {
    key: 'agents.mcp.alwaysAllow',
    valueType: 'record',
    default: [],
    description:
      'Kleron domain tools (e.g. kleron_preview_start) auto-approved without a permission card. Managed via the "always allow" prompt action; clear from the command palette',
    group: 'ai'
  },
  {
    key: 'agents.guidanceRules',
    valueType: 'record',
    default: {},
    description:
      'Approved Professor correction rules injected into future agent runs. Managed from the Professor panel.',
    group: 'ai'
  },
  {
    key: 'chat.codexMultiTurn',
    valueType: 'boolean',
    default: true,
    description:
      'Keep multi-turn context for Codex and Cursor agents via session resume (off → each message is an independent one-shot run)',
    group: 'ai'
  },

  // ── Project Management — Kanban ───────────────────────────────────────────
  {
    key: 'kanban.enabled',
    valueType: 'boolean',
    default: true,
    description:
      'Expose the git-tracked `.kleron/` kanban store and its kleron_kanban_* agent tools (create, move, query cards)',
    group: 'projectManagement'
  },
  {
    key: 'kanban.autoInitBoard',
    valueType: 'boolean',
    default: false,
    description:
      'Create `.kleron/board.json` automatically when a project without one is opened (off → the board is created on first card write or from the palette)',
    group: 'projectManagement'
  },
  {
    key: 'kanban.showTriageSection',
    valueType: 'boolean',
    default: true,
    description:
      'Show the triage section in the Kanban panel — cards whose status is "triage" appear in a collapsible section above the board',
    group: 'projectManagement'
  },
  {
    key: 'kanban.confirmCardDelete',
    valueType: 'boolean',
    default: true,
    description: 'Show a confirmation dialog before permanently deleting a kanban card',
    group: 'projectManagement'
  },
  {
    key: 'kanban.autoDoneOnMerge',
    valueType: 'boolean',
    default: true,
    description:
      'When a worktree bound to a card is merged, move that card to the "done" column automatically',
    group: 'projectManagement'
  },
  {
    key: 'kanban.moveToInProgressOnKickoff',
    valueType: 'boolean',
    default: true,
    description:
      'Move a card to the "in-progress" column automatically when its agent is kicked off',
    group: 'projectManagement'
  },
  {
    key: 'kanban.swarmConcurrency',
    valueType: 'number',
    default: 3,
    description: 'Maximum number of To Do cards the Fire To-Do swarm dispatch queue runs at once',
    group: 'projectManagement',
    min: 1,
    max: 10
  },
  {
    key: 'kanban.cardDensity',
    valueType: 'string',
    default: 'comfortable',
    description:
      'How much information each board card surfaces — compact (title only), comfortable (labels + key meta), or detailed (adds a body excerpt and dependency chips)',
    group: 'projectManagement',
    enum: ['compact', 'comfortable', 'detailed']
  },
  {
    key: 'kanban.hiddenColumns',
    valueType: 'string[]',
    default: [],
    description:
      'Column IDs hidden from the board view — toggled from the Kanban toolbar Columns menu, not edited here',
    group: 'projectManagement'
  },
  {
    key: 'kanban.viewMode',
    valueType: 'string',
    default: 'board',
    description:
      'Active Kanban layout — board (columns) or streams (a collapsible table per workstream) — switched from the toolbar toggle, not edited here',
    group: 'projectManagement',
    enum: ['board', 'streams']
  },
  {
    key: 'kanban.sidePanelWidth',
    valueType: 'number',
    default: 380,
    description:
      'Width in pixels of the Kanban side panel (card editor / workstream manager) — set by dragging the panel resize handle, not edited here',
    group: 'projectManagement',
    min: 360,
    max: 1200
  },

  // ── Project Management — Wiki ─────────────────────────────────────────────
  {
    key: 'wiki.enabled',
    valueType: 'boolean',
    default: true,
    description:
      'Enable the git-tracked `.kleron/wiki/` vault and its kleron_wiki_* agent tools (read, search, create, update docs)',
    group: 'projectManagement'
  },
  {
    key: 'wiki.autoCreateVault',
    valueType: 'boolean',
    default: false,
    description:
      'Create `.kleron/wiki/` automatically when a project without one is opened (off → vault is created on first doc write)',
    group: 'projectManagement'
  },
  {
    key: 'wiki.kickoffLinkExpansionLimit',
    valueType: 'number',
    default: 8192,
    description:
      'Maximum characters to inline from each resolved wiki doc when assembling a card kickoff payload (~8k default; total cap is 32k across all expanded links)',
    group: 'projectManagement'
  },
  {
    key: 'wiki.defaultMode',
    valueType: 'string',
    default: 'read',
    description:
      'View mode a wiki doc opens in by default — read (polished reader) or edit (in-panel Monaco)',
    group: 'projectManagement',
    enum: ['read', 'edit']
  },
  {
    key: 'wiki.showToc',
    valueType: 'boolean',
    default: true,
    description: 'Show the table-of-contents rail alongside the wiki read view',
    group: 'projectManagement'
  },
  {
    key: 'wiki.showMeta',
    valueType: 'boolean',
    default: false,
    description:
      'Show the frontmatter metadata rail (key/value properties) alongside the wiki read view',
    group: 'projectManagement'
  },
  {
    key: 'wiki.showBacklinks',
    valueType: 'boolean',
    default: true,
    description: 'Show the backlinks footer (docs/cards that link here) in the wiki read view',
    group: 'projectManagement'
  },

  // ── Project Management — Professor ────────────────────────────────────────
  {
    key: 'professor.enabled',
    valueType: 'boolean',
    default: true,
    description:
      'Enable the Professor learning store, contextual tips, and its kleron_professor_* agent tools (record, list, read, contextual tips, approve, delete lessons). Lessons agents record stay pending until you approve them in the Professor panel.',
    group: 'projectManagement'
  },
  {
    key: 'professor.reinforcement.enabled',
    valueType: 'boolean',
    default: true,
    description:
      'Append a reminder to agent tool results nudging the agent to record durable corrections/learnings via kleron_professor_record_lesson as it works. Off → the Professor stays available but agents are not prompted to record lessons.',
    group: 'projectManagement'
  },
  {
    key: 'professor.reviews.enabled',
    valueType: 'boolean',
    default: true,
    description: 'Enable Professor spaced-repetition review sessions for approved lessons',
    group: 'projectManagement'
  },
  {
    key: 'professor.reviews.frequencyHours',
    valueType: 'number',
    default: 24,
    description: 'Minimum hours between periodic Professor review-session prompts',
    group: 'projectManagement',
    min: 1,
    max: 720,
    step: 1
  },
  {
    key: 'professor.reviews.sessionSize',
    valueType: 'number',
    default: 5,
    description: 'Maximum approved lessons included in one Professor review session',
    group: 'projectManagement',
    min: 1,
    max: 20,
    step: 1
  },
  {
    key: 'professor.extraction.enabled',
    valueType: 'boolean',
    default: false,
    description:
      'Automatically extract candidate lessons from your chat transcripts. A model reads each session and proposes lessons that land pending your approval in the Professor panel — nothing is stored as approved automatically. Requires Professor to be on.',
    group: 'projectManagement'
  },
  {
    key: 'professor.extraction.backend',
    valueType: 'string',
    default: 'local',
    description:
      'Which engine runs the one-shot extraction call: a local Ollama model (uses the professor model override under AI settings) or a one-shot sub-CLI invocation (reuses your CLI agent auth).',
    group: 'projectManagement',
    enum: ['local', 'cli']
  },
  {
    key: 'professor.extraction.idleDebounceMinutes',
    valueType: 'number',
    default: 10,
    description:
      'Minutes of conversation inactivity before an idle extraction pass runs, so long-lived sessions get processed without waiting for them to close.',
    group: 'projectManagement',
    min: 1,
    max: 120,
    step: 1
  },
  {
    key: 'professor.extraction.minMessages',
    valueType: 'number',
    default: 2,
    description:
      'Skip extraction for trivial sessions with fewer than this many new user turns since the last pass.',
    group: 'projectManagement',
    min: 1,
    max: 50,
    step: 1
  },
  {
    key: 'professor.extraction.maxLessonsPerRun',
    valueType: 'number',
    default: 8,
    description:
      'Maximum lessons recorded from a single extraction run — a flood guard so one noisy session cannot swamp the pending-approval queue.',
    group: 'projectManagement',
    min: 1,
    max: 20,
    step: 1
  },

  // ── Project Management — Workstreams ──────────────────────────────────────
  {
    key: 'workstreams.enabled',
    valueType: 'boolean',
    default: false,
    description:
      'Enable workstreams — higher-order grouping buckets (JIRA Epic/Story style) that give each card a stable, human-readable tag (e.g. WA-12) and an optional Streams view',
    group: 'projectManagement'
  },
  {
    key: 'workstreams.typeName',
    valueType: 'string',
    default: 'Workstream',
    description:
      'Display noun for a workstream throughout the UI (e.g. Workstream, Phase, Epic, Track)',
    group: 'projectManagement'
  },
  {
    key: 'workstreams.typeInitial',
    valueType: 'string',
    default: 'W',
    description:
      'Tag prefix prepended to each workstream\'s generated suffix (e.g. "W" yields WA, WB; "E" yields E1, E2)',
    group: 'projectManagement'
  },
  {
    key: 'workstreams.numberingModel',
    valueType: 'string',
    default: 'alpha',
    description:
      "How a workstream's tag suffix is generated — alpha (bijective base-26: WA, WB … WAA), integer (W1, W2), or decimal (auto major + manual minor like W2.4)",
    group: 'projectManagement',
    enum: ['alpha', 'integer', 'decimal']
  },
  {
    key: 'workstreams.forceAssignment',
    valueType: 'boolean',
    default: false,
    description:
      'Require every card to be assigned to a workstream — new cards prompt for one and agents are blocked from creating unassigned cards',
    group: 'projectManagement'
  },
  {
    key: 'workstreams.allowProjectOverride',
    valueType: 'boolean',
    default: true,
    description:
      'Allow individual projects to override these global workstream defaults (type name, tag prefix, numbering model, force assignment) via their .kleron/workstreams.json',
    group: 'projectManagement'
  },
  {
    key: 'workstreams.streamsColumns',
    valueType: 'record',
    default: {},
    description:
      'Per-column visibility for the Streams view table, keyed by column id — managed from the Streams view toolbar, not edited here',
    group: 'projectManagement'
  },
  {
    key: 'workstreams.streamsSort',
    valueType: 'record',
    default: {},
    description:
      'Active sort (column id + direction) for the Streams view tables — managed from the column headers, not edited here',
    group: 'projectManagement'
  },
  {
    key: 'workstreams.streamsPinning',
    valueType: 'record',
    default: {},
    description:
      'Pinned columns (left/right) for the Streams view tables — managed from the column headers, not edited here',
    group: 'projectManagement'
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
  {
    key: 'ollama.numCtx',
    valueType: 'number',
    default: 8192,
    min: 2048,
    max: 131072,
    step: 1024,
    description:
      'Context window (num_ctx) for the local chat agent loop. The model default is often only 4096 — too small once the tool catalog, system prompt, and a few turns of history stack up, which truncates earlier turns and makes the agent "forget" mid-conversation. Larger windows use more memory.',
    group: 'ai'
  },

  // ── Ouro ────────────────────────────────────────────────────────────────────
  {
    key: 'ouro.maxIterations',
    valueType: 'number',
    default: 10,
    min: 1,
    max: 1000,
    step: 1,
    description:
      'Default maximum LoopBack iterations for new Ouro graphs. Individual graphs and LoopBack nodes can set a lower cap; this is the global ceiling when unset on the graph.',
    group: 'ouro'
  },
  {
    key: 'ouro.tokenBudget',
    valueType: 'number',
    default: 0,
    min: 0,
    max: 10_000_000,
    step: 1000,
    description:
      'Global token budget for an Ouro run. 0 = unlimited (graph/node caps still apply).',
    group: 'ouro'
  },
  {
    key: 'ouro.costBudgetUsd',
    valueType: 'number',
    default: 0,
    min: 0,
    max: 1000,
    step: 0.5,
    description:
      'Global USD cost budget for an Ouro run. 0 = unlimited (graph/node caps still apply).',
    group: 'ouro'
  },
  {
    key: 'ouro.judgeModel',
    valueType: 'string',
    default: '',
    description:
      'Default model for hybrid guard LLM judges (brand-qualified id). Empty falls back to the Delegator default delegate.',
    group: 'ouro'
  },
  {
    key: 'ouro.notify.enabled',
    valueType: 'boolean',
    default: true,
    description: 'Surface guard `notify` actions as non-blocking toast/push alerts',
    group: 'ouro'
  },
  {
    key: 'ouro.notify.channel',
    valueType: 'string',
    default: 'toast',
    description: 'Where guard `notify` events land',
    group: 'ouro',
    enum: ['toast', 'push', 'both']
  },
  {
    key: 'ouro.alarm.enabled',
    valueType: 'boolean',
    default: true,
    description: 'Raise a blocking modal when a guard `alarm` action fires',
    group: 'ouro'
  },
  {
    key: 'ouro.alarm.playSound',
    valueType: 'boolean',
    default: true,
    description: 'Play a sound with the alarm modal',
    group: 'ouro'
  },
  {
    key: 'ouro.codexCloudEnvId',
    valueType: 'string',
    default: '',
    description:
      'Default Codex Cloud environment id for Ouro Task nodes using the codex-cloud executor (`codex cloud exec --env`). Empty requires a per-node envId. Discover via interactive `codex cloud`.',
    group: 'ouro'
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

  // ── Widgets ────────────────────────────────────────────────────────────────
  {
    key: 'widgets.enabled',
    valueType: 'record',
    default: {},
    description: 'Per-widget enabled/disabled state. Widgets not listed here default to enabled.',
    group: 'widgets'
  }
] as const
