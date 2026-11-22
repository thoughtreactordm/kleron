// ---------------------------------------------------------------------------
// Shared Settings Metadata — per-key metadata driving validation + UI generation
// ---------------------------------------------------------------------------

import { DEFAULT_ARTIFACT_NETWORK_ALLOWLIST } from '../artifacts'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from '../delegate/commandAllowlist'
import { DEFAULT_ROUTING_PROFILE_ID, defaultRoutingProfiles } from '../delegate/route'
import { BUILT_IN_THEMES, DARK_SURFACES, DEFAULT_THEME_ID } from '../theme/themes'
import { UI_SCALE_STEPS } from './defaults'
import type { ExperienceMode } from './modes'
import { CHAT_DENSITY_MODES, DELEGATE_STOP_POLICIES, type SettingMetadata } from './types'

// WS24 keys land here ahead of the cards that enforce them, `hidden` until
// then: each card unhides its keys when it wires the behaviour and the control.

/** A `panels.enabled.<id>` availability flag (WS24-2). */
function panelEnabled(id: string, title: string, min: ExperienceMode): SettingMetadata {
  return {
    key: `panels.enabled.${id}` as SettingMetadata['key'],
    label: `${title} Panel`,
    valueType: 'boolean',
    default: true,
    description: `Make the ${title} panel available. Off closes it and removes it from menus, commands and layouts.`,
    group: 'layout',
    tier: { min }
  }
}

export const SETTINGS_METADATA: readonly SettingMetadata[] = [
  // ── Startup ──────────────────────────────────────────────────────────────
  {
    key: 'startup.reopenLastProject',
    label: 'Reopen Spaces on Launch',
    valueType: 'boolean',
    default: true,
    description:
      'Bring back every space that was open when Kleron quit, and show the one you were in. Off, Kleron starts at the Hub',
    group: 'general'
  },

  // ── Onboarding ───────────────────────────────────────────────────────────
  {
    key: 'onboarding.completed',
    label: 'Setup Wizard',
    valueType: 'boolean',
    default: false,
    description: 'Whether the first-run onboarding wizard has been completed',
    group: 'general'
  },
  {
    key: 'onboarding.tourShown',
    label: 'Replay Feature Tour',
    valueType: 'boolean',
    default: false,
    description: 'Whether the feature tour has run (fires once on first project open)',
    group: 'general'
  },

  // ── Experience mode ──────────────────────────────────────────────────────
  {
    key: 'experience.mode',
    label: 'Experience Mode',
    valueType: 'string',
    default: 'unset',
    description:
      'Lite, Nimble or Advanced. A mode sets the defaults for which features are on; any setting you change yourself keeps your value across mode switches.',
    group: 'general',
    enum: ['unset', 'lite', 'nimble', 'advanced'],
    tier: 'ungated', // the mode itself, not a feature it layers
    hidden: true
  },

  // ── General ──────────────────────────────────────────────────────────────
  {
    key: 'general.skipDeleteConfirm',
    label: 'Skip Delete Confirmation',
    valueType: 'boolean',
    default: false,
    description: 'Delete files immediately without confirmation dialog',
    group: 'files'
  },
  {
    key: 'general.confirmBeforeCheckout',
    label: 'Confirm Before Checkout',
    valueType: 'boolean',
    default: true,
    description: 'Warn before checkout when working directory is dirty',
    group: 'files'
  },
  {
    key: 'general.minimalTopMenu',
    label: 'Minimal Top Menu',
    valueType: 'boolean',
    default: false,
    description:
      'Always collapse the top menu bar into a hamburger dropdown, regardless of window width',
    group: 'general'
  },

  // ── Diagnostics ──────────────────────────────────────────────────────────
  {
    key: 'diagnostics.mode',
    label: 'Diagnostic Logging',
    valueType: 'string',
    default: 'auto',
    description:
      'Enable the diagnostics log — crash capture, console mirroring, and renderer health probes. Auto turns it on in dev builds and off in packaged builds; On/Off override that for either build type. Takes effect the next time Kleron starts.',
    group: 'general',
    enum: ['auto', 'on', 'off']
  },
  {
    key: 'diagnostics.consoleTee',
    label: 'Mirror Console Output to the Log',
    valueType: 'boolean',
    default: true,
    description:
      'Mirror every console.log/info/warn/error line (main process and renderer) into the diagnostics log file. Turn off to cut log volume — crash reports and other diagnostic records still get recorded. Only applies while diagnostics is enabled; takes effect the next time Kleron starts.',
    group: 'general'
  },

  // ── Editor ───────────────────────────────────────────────────────────────
  {
    key: 'editor.fontFamily',
    label: 'Font Family',
    valueType: 'string',
    default: 'Menlo, Courier New, monospace',
    description: 'Font stack for the code editor',
    group: 'editor'
  },
  {
    key: 'editor.fontSize',
    label: 'Font Size',
    valueType: 'number',
    default: 14,
    description: 'Editor font size in pixels',
    group: 'editor',
    min: 8,
    max: 32
  },
  {
    key: 'editor.syntaxPalette',
    label: 'Syntax Palette',
    valueType: 'string',
    default: 'ember',
    description: 'Curated syntax colour palette, shared by the editor and inline code previews',
    group: 'editor',
    enum: ['ember', 'kiln', 'frost', 'signal']
  },
  {
    key: 'editor.diffLayout',
    label: 'Diff Layout',
    valueType: 'string',
    default: 'inline',
    description: 'How new diff tabs render — inline (unified) or side-by-side',
    group: 'editor',
    enum: ['inline', 'sideBySide']
  },
  {
    key: 'editor.reviewExternalChanges',
    label: 'Review Outside Changes',
    valueType: 'boolean',
    default: true,
    description: 'Open a diff when an agent or another program changes a file open in the editor',
    group: 'editor',
    tier: 'ungated' // sub-setting of the Editor panel (panels.enabled.editor)
  },
  {
    key: 'editor.wordWrap',
    label: 'Word Wrap',
    valueType: 'string',
    default: 'off',
    description: 'How lines wrap in the editor',
    group: 'editor',
    enum: ['off', 'on']
  },
  {
    key: 'editor.lineNumbers',
    label: 'Line Numbers',
    valueType: 'string',
    default: 'on',
    description: 'Line number display mode',
    group: 'editor',
    enum: ['on', 'off', 'relative']
  },
  {
    key: 'editor.tabSize',
    label: 'Tab Size',
    valueType: 'number',
    default: 2,
    description: 'Number of spaces per tab stop',
    group: 'editor',
    min: 1,
    max: 8
  },
  {
    key: 'editor.insertSpaces',
    label: 'Insert Spaces',
    valueType: 'boolean',
    default: true,
    description: 'Insert spaces when pressing Tab',
    group: 'editor'
  },
  {
    key: 'editor.fontLigatures',
    label: 'Font Ligatures',
    valueType: 'boolean',
    default: false,
    description: 'Enable font ligatures (requires a ligature-capable font)',
    group: 'editor'
  },
  {
    key: 'editor.renderWhitespace',
    label: 'Render Whitespace',
    valueType: 'string',
    default: 'none',
    description: 'When to render whitespace characters',
    group: 'editor',
    enum: ['none', 'trailing', 'all']
  },
  {
    key: 'editor.cursorBlinking',
    label: 'Cursor Blinking',
    valueType: 'string',
    default: 'blink',
    description: 'Whether the cursor blinks or stays solid',
    group: 'editor',
    enum: ['blink', 'solid']
  },
  {
    key: 'editor.guides.indentation',
    label: 'Indentation Guides',
    valueType: 'boolean',
    default: true,
    description: 'Show indentation guides',
    group: 'editor'
  },
  {
    key: 'editor.guides.indentationColors',
    label: 'Colorized Indentation Guides',
    valueType: 'boolean',
    default: false,
    description: 'Colour indentation guides by nesting level',
    group: 'editor'
  },
  {
    key: 'editor.folding',
    label: 'Code Folding',
    valueType: 'boolean',
    default: true,
    description: 'Enable code folding',
    group: 'editor'
  },
  {
    key: 'editor.formatOnSave',
    label: 'Format on Save',
    valueType: 'boolean',
    default: false,
    description: 'Auto-format files on save (requires language formatter)',
    group: 'editor'
  },
  {
    key: 'editor.formatOnPaste',
    label: 'Format on Paste',
    valueType: 'boolean',
    default: false,
    description: 'Auto-format content when pasting into the editor',
    group: 'editor'
  },
  {
    key: 'editor.formatter',
    label: 'Formatter',
    valueType: 'string',
    default: 'prettier',
    description: 'Code formatter engine used by the editor (Prettier or Biome)',
    group: 'editor',
    enum: ['prettier', 'biome']
  },
  {
    key: 'editor.autoSave',
    label: 'Auto Save',
    valueType: 'string',
    default: 'off',
    description: 'When to auto-save dirty files',
    group: 'editor',
    enum: ['off', 'afterDelay', 'onFocusChange']
  },
  {
    key: 'editor.autoSaveDelay',
    label: 'Auto Save Delay',
    valueType: 'number',
    default: 1000,
    description: 'Delay in ms before auto-save triggers (when afterDelay)',
    group: 'editor',
    min: 100,
    max: 60000
  },
  {
    key: 'editor.externalCommand',
    label: 'External Editor Command',
    valueType: 'string',
    default: '',
    description:
      'Command used to open files in an external editor (e.g. "code", "cursor", "subl"). Leave blank to use the system default via shell.openPath.',
    group: 'editor'
  },
  {
    key: 'editor.externalArgs',
    label: 'External Editor Arguments',
    valueType: 'string',
    default: '-g {file}:{line}',
    description:
      'Argument template for opening a file at a specific line. Use {file} for the file path and {line} for the line number.',
    group: 'editor'
  },
  {
    key: 'editor.renderLineHighlight',
    label: 'Current Line Highlight',
    valueType: 'string',
    default: 'line',
    description: 'How the line containing the cursor is highlighted',
    group: 'editor',
    enum: ['none', 'gutter', 'line', 'all']
  },
  {
    key: 'editor.lineHeight',
    label: 'Line Height',
    valueType: 'number',
    default: 0,
    description: 'Line height in pixels (0 = derive from the font size)',
    group: 'editor',
    min: 0,
    max: 80
  },
  {
    key: 'editor.scrollBeyondLastLine',
    label: 'Scroll Beyond Last Line',
    valueType: 'boolean',
    default: true,
    description: 'Allow scrolling past the last line of the file',
    group: 'editor'
  },
  {
    key: 'editor.autoClosingPairs',
    label: 'Auto Closing Pairs',
    valueType: 'boolean',
    default: true,
    description: 'Automatically insert the closing bracket or quote as you type',
    group: 'editor'
  },
  {
    key: 'editor.matchBrackets',
    label: 'Match Brackets',
    valueType: 'boolean',
    default: true,
    description: 'Highlight the bracket matching the one at the cursor',
    group: 'editor'
  },
  {
    key: 'editor.padding.top',
    label: 'Padding Top',
    valueType: 'number',
    default: 0,
    description: 'Padding above the first line, in pixels',
    group: 'editor',
    min: 0,
    max: 100
  },
  {
    key: 'editor.padding.bottom',
    label: 'Padding Bottom',
    valueType: 'number',
    default: 0,
    description: 'Padding below the last line, in pixels',
    group: 'editor',
    min: 0,
    max: 100
  },
  {
    key: 'editor.quickSuggestions',
    label: 'Quick Suggestions',
    valueType: 'boolean',
    default: true,
    description: 'Show autocomplete suggestions automatically while typing',
    group: 'languageServers'
  },
  {
    key: 'editor.suggestOnTriggerCharacters',
    label: 'Suggest on Trigger Characters',
    valueType: 'boolean',
    default: true,
    description: 'Show suggestions when typing trigger characters such as "."',
    group: 'languageServers'
  },
  {
    key: 'editor.acceptSuggestionOnEnter',
    label: 'Accept Suggestion on Enter',
    valueType: 'boolean',
    default: true,
    description: 'Whether the Enter key accepts the selected suggestion',
    group: 'languageServers'
  },
  {
    key: 'editor.tabCompletion',
    label: 'Tab Completion',
    valueType: 'boolean',
    default: false,
    description: 'Whether the Tab key accepts the selected suggestion instead of indenting',
    group: 'languageServers'
  },
  {
    key: 'editor.wordBasedSuggestions',
    label: 'Word Based Suggestions',
    valueType: 'boolean',
    default: true,
    description: 'Offer word-based (non-semantic) completions from the current document',
    group: 'languageServers'
  },
  {
    key: 'editor.hover.enabled',
    label: 'Hover Tooltips',
    valueType: 'boolean',
    default: true,
    description: 'Show hover tooltips with type information and documentation',
    group: 'languageServers',
    tier: 'ungated' // sub-setting of the Editor panel (panels.enabled.editor)
  },
  {
    key: 'editor.hover.delay',
    label: 'Hover Delay',
    valueType: 'number',
    default: 300,
    description: 'Delay in milliseconds before the hover tooltip appears',
    group: 'languageServers',
    min: 0,
    max: 2000
  },

  // ── Language servers ─────────────────────────────────────────────────────
  {
    key: 'editor.lsp.enabled',
    label: 'Language Servers',
    valueType: 'boolean',
    default: true,
    description:
      'Run language servers for supported files, providing completions, diagnostics, hover documentation and go-to-definition',
    group: 'languageServers',
    tier: 'ungated' // LSP only attaches inside the Editor panel, which is already gated
  },
  {
    key: 'editor.lsp.diagnostics',
    label: 'Problems',
    valueType: 'boolean',
    default: true,
    description: 'Underline errors and warnings reported by the language server',
    group: 'languageServers'
  },
  {
    key: 'editor.lsp.completions',
    label: 'Server Completions',
    valueType: 'boolean',
    default: true,
    description: 'Include language-server suggestions in the completion popup',
    group: 'languageServers'
  },
  {
    key: 'editor.lsp.hover',
    label: 'Server Hover Documentation',
    valueType: 'boolean',
    default: true,
    description: 'Ask the language server for type information when hovering a symbol',
    group: 'languageServers'
  },
  {
    key: 'editor.lsp.clickToDefinition',
    label: 'Click to Definition',
    valueType: 'boolean',
    default: true,
    description:
      'Ctrl-click (Cmd-click on macOS) a symbol to jump to its definition, underlining it while the modifier is held',
    group: 'languageServers'
  },
  {
    key: 'editor.lsp.syncDelay',
    label: 'Sync Delay',
    valueType: 'number',
    default: 250,
    description: 'Quiet period in milliseconds before an edit is sent to the language server',
    group: 'languageServers',
    min: 0,
    max: 2000
  },
  {
    key: 'editor.lsp.disabled',
    label: 'Servers',
    valueType: 'string[]',
    default: [],
    description:
      'Server ids whose language server is switched off (e.g. "typescript", "vue", "rust-analyzer") — managed from the Language Servers settings, not edited here',
    group: 'languageServers'
  },

  // ── Terminal ─────────────────────────────────────────────────────────────
  {
    key: 'terminal.fontFamily',
    label: 'Font Family',
    valueType: 'string',
    default: 'Menlo, Courier New, monospace',
    description: 'Font stack for the terminal (separate from editor)',
    group: 'terminal'
  },
  {
    key: 'terminal.fontSize',
    label: 'Font Size',
    valueType: 'number',
    default: 14,
    description: 'Terminal font size in pixels',
    group: 'terminal',
    min: 8,
    max: 24
  },
  {
    key: 'terminal.defaultShell',
    label: 'Default Shell',
    valueType: 'string',
    default: 'auto',
    description: 'Shell to use for new terminals (auto detects platform default)',
    group: 'terminal',
    enum: ['auto', 'pwsh', 'powershell', 'zsh', 'bash', 'fish', 'sh']
  },
  {
    key: 'terminal.cursorBlink',
    label: 'Cursor Blink',
    valueType: 'boolean',
    default: true,
    description: 'Blink the terminal cursor',
    group: 'terminal'
  },
  {
    key: 'terminal.cursorStyle',
    label: 'Cursor Style',
    valueType: 'string',
    default: 'block',
    description: 'Terminal cursor shape',
    group: 'terminal',
    enum: ['block', 'underline', 'bar']
  },
  {
    key: 'terminal.scrollback',
    label: 'Scrollback',
    valueType: 'number',
    default: 5000,
    description: 'Maximum number of lines in the terminal scrollback buffer',
    group: 'terminal',
    min: 100,
    max: 100000
  },
  {
    key: 'terminal.copyOnSelect',
    label: 'Copy on Select',
    valueType: 'boolean',
    default: false,
    description: 'Automatically copy selected text to clipboard',
    group: 'terminal'
  },
  {
    key: 'terminal.rightClickPaste',
    label: 'Right-Click Paste',
    valueType: 'boolean',
    default: false,
    description:
      'Paste from the clipboard on right-click instead of opening the terminal menu (Shift+right-click still opens it)',
    group: 'terminal'
  },
  {
    key: 'terminal.shiftEnterNewline',
    label: 'Shift+Enter Newline',
    valueType: 'boolean',
    default: true,
    description:
      'Send Shift+Enter as a newline escape sequence (for Claude Code and similar CLI apps)',
    group: 'terminal'
  },
  {
    key: 'terminal.padding',
    label: 'Padding',
    valueType: 'number',
    default: 4,
    description: 'Padding in pixels around the terminal content',
    group: 'terminal',
    min: 0,
    max: 32
  },
  {
    key: 'terminal.gpuAcceleration',
    label: 'GPU Rendering',
    valueType: 'boolean',
    default: false,
    description:
      'Draw the terminal with WebGL. Faster scrolling and redraws. Falls back to the standard renderer if WebGL is unavailable or the graphics context is lost',
    group: 'terminal'
  },
  {
    key: 'terminal.defaultCwd',
    label: 'Default Directory',
    valueType: 'string',
    default: 'activeRepo',
    description: 'Working directory a new terminal opens in',
    group: 'terminal',
    enum: ['activeRepo', 'pmRoot']
  },

  // ── Appearance ───────────────────────────────────────────────────────────
  {
    key: 'appearance.colorMode',
    label: 'Color Mode',
    valueType: 'string',
    default: 'dark',
    description: 'Light, dark, or follow the operating system.',
    group: 'appearance',
    enum: ['system', 'light', 'dark']
  },
  {
    key: 'theme.colorSource',
    label: 'Color Source',
    valueType: 'string',
    default: 'kleron',
    description: 'Use Kleron colors or sync the Noctalia desktop palette on Linux.',
    group: 'appearance',
    enum: ['kleron', 'noctalia'],
    tier: 'ungated' // appearance preference available in every experience mode
  },
  {
    key: 'theme.name',
    label: 'Theme',
    valueType: 'string',
    default: DEFAULT_THEME_ID,
    description:
      'The built-in theme the app is colored from. The editor and terminal take their background, cursor and selection from it; syntax and ANSI colors are separate settings.',
    group: 'appearance',
    enum: BUILT_IN_THEMES.map((theme) => theme.id)
  },
  {
    key: 'theme.darkSurface',
    label: 'Dark Surfaces',
    valueType: 'string',
    default: 'default',
    description:
      'How deep backgrounds sit in dark mode: the theme default, dim (one step deeper) or OLED true black.',
    group: 'appearance',
    enum: [...DARK_SURFACES]
  },
  {
    key: 'theme.overrides',
    label: 'Theme Overrides',
    valueType: 'record',
    default: {},
    description:
      'Your changes to individual theme tokens — colors, surfaces, text, fonts, radius, motion.',
    group: 'appearance'
  },
  {
    key: 'appearance.terminalAnsiPalette',
    label: 'ANSI Palette',
    valueType: 'string',
    default: 'default',
    description: 'Curated ANSI color palette for the terminal',
    group: 'terminal'
  },
  {
    key: 'appearance.uiScale',
    label: 'UI Scale',
    valueType: 'number',
    default: 1.0,
    description: 'UI zoom level',
    group: 'appearance',
    enum: UI_SCALE_STEPS.map(String)
  },
  // ── Explorer ────────────────────────────────────────────────────────────
  {
    key: 'explorer.hideIgnoredFiles',
    label: 'Hide Ignored Files',
    valueType: 'boolean',
    default: false,
    description:
      'Hide git-ignored files and folders from the File Explorer tree instead of dimming them',
    group: 'files'
  },
  {
    key: 'explorer.search.maxResults',
    label: 'Search Result Limit',
    valueType: 'number',
    default: 2000,
    description: 'Most matches a workspace search returns before it stops',
    group: 'files',
    min: 100,
    max: 100000,
    step: 100,
    tier: 'ungated' // sub-setting of the Explorer panel
  },
  {
    key: 'explorer.deleteUndoSeconds',
    label: 'Delete Undo Window',
    valueType: 'number',
    default: 8,
    description: 'Seconds a deleted item can be restored before it goes to the trash',
    group: 'files',
    min: 3,
    max: 60,
    step: 1,
    tier: 'ungated' // sub-setting of the Explorer panel
  },

  // ── Preview ─────────────────────────────────────────────────────────────
  {
    key: 'preview.captureScreenshots',
    label: 'Capture Screenshots',
    valueType: 'boolean',
    default: false,
    description: 'Automatically capture element screenshots during inspection',
    group: 'preview'
  },
  {
    key: 'preview.autoStartOnProjectOpen',
    label: 'Auto-Start on Project Open',
    valueType: 'boolean',
    default: false,
    description: 'Automatically start the preview dev server when a project is opened',
    group: 'preview'
  },
  {
    key: 'preview.defaultCwd',
    label: 'Target Folder',
    valueType: 'string',
    default: 'activeRepo',
    description: 'Which folder the preview dev server targets: the active repo or the PM root',
    group: 'preview',
    enum: ['activeRepo', 'pmRoot']
  },
  {
    key: 'preview.defaultZoom',
    label: 'Default Zoom',
    valueType: 'number',
    default: 1,
    description: 'Page zoom new preview sessions start at (1 = 100%)',
    group: 'preview',
    min: 0.25,
    max: 5
  },

  // ── Context Cards ──────────────────────────────────────────────────────
  {
    key: 'contextCards.maxPinned',
    label: 'Max Pinned Context Cards',
    valueType: 'number',
    default: 5,
    description:
      'Maximum number of pinned context cards per conversation; adding one past the limit drops the oldest',
    group: 'chat',
    min: 1,
    max: 20
  },
  {
    key: 'contextCards.autoDismissOnSend',
    label: 'Dismiss Context Cards on Send',
    valueType: 'boolean',
    default: true,
    description: 'Automatically dismiss context cards after sending a message',
    group: 'chat'
  },

  // ── Media Panel (rich controls — WS9-8) ─────────────────────────────────
  {
    key: 'media.waveformResolution',
    label: 'Waveform Detail',
    valueType: 'number',
    default: 96,
    description:
      'Number of bars drawn in the Media panel audio waveform — higher is more detailed but heavier to render',
    group: 'files',
    min: 24,
    max: 256,
    step: 1
  },
  {
    key: 'media.defaultPlaybackSpeed',
    label: 'Default Playback Speed',
    valueType: 'number',
    default: 1,
    description: 'Playback speed audio and video start at in the Media panel',
    group: 'files',
    min: 0.5,
    max: 2,
    step: 0.25
  },

  // ── History Panel (commit graph — WS19-17) ──────────────────────────────
  {
    key: 'git.history.scope',
    label: 'History Scope',
    valueType: 'string',
    default: 'all',
    description:
      'Which refs the History panel graph walks: every ref, local branches and tags, or only the checked-out branch',
    group: 'files',
    enum: ['all', 'local', 'current']
  },
  {
    key: 'git.history.maxCommits',
    label: 'History Commit Limit',
    valueType: 'number',
    default: 500,
    description: 'Most commits the History panel loads, newest first',
    group: 'files',
    min: 50,
    max: 5000,
    step: 50
  },

  // ── Shortcuts (placeholder — WS-D) ──────────────────────────────────────
  {
    key: 'shortcuts',
    label: 'Keyboard Shortcuts',
    valueType: 'record',
    default: {},
    description: 'User shortcut overrides keyed by action ID',
    group: 'shortcuts'
  },

  // ── Hub ──────────────────────────────────────────────────────────────────────
  // Also toggled in place (the logo, the column's own button, the Spaces menu and
  // its shortcuts); Settings → Layout lists them so search finds them.
  {
    key: 'hub.columnExpanded',
    label: 'Spaces Column Expanded',
    valueType: 'boolean',
    default: true,
    description:
      'In the Hub, show the Spaces column at full width. Off folds it to the strip. The logo and the Toggle Spaces Strip shortcut fold and unfold it too.',
    group: 'layout',
    tier: 'ungated' // the Hub ships in every mode (spec-hub H14)
  },
  {
    key: 'hub.rightColumnExpanded',
    label: 'Right Column Expanded',
    valueType: 'boolean',
    default: true,
    description:
      'In the Hub, show the right column (Needs you and Familiar). Off collapses it to Familiar’s glyph.',
    group: 'layout',
    tier: 'ungated' // the Hub ships in every mode (spec-hub H14)
  },
  {
    key: 'hub.stripOpen',
    label: 'Spaces Strip Open',
    valueType: 'boolean',
    default: false,
    description:
      'Keep the Spaces strip open beside a space’s panels. The logo and the Toggle Spaces Strip shortcut open and close it too.',
    group: 'layout',
    tier: 'ungated' // the Hub ships in every mode (spec-hub H14)
  },
  {
    key: 'hub.warmSpaces',
    label: 'Spaces Kept Ready',
    valueType: 'number',
    default: 3,
    description:
      'How many spaces keep their panels ready to show at once: the one on screen and the ones you were in last. Going back to one of them is instant. An older space’s panels are rebuilt when you return, which takes a moment. Each one kept ready uses about 60 MB of memory.',
    group: 'layout',
    min: 1,
    max: 8,
    tier: { values: { lite: 2 } } // each warm grid costs ~63 MB of renderer memory (spec-hub P2 findings)
  },

  // ── Layout ───────────────────────────────────────────────────────────────────
  {
    key: 'layout.activePreset',
    label: 'Layout Preset',
    valueType: 'string',
    default: 'Orchestration',
    description: 'Active layout preset name (built-in or custom)',
    group: 'layout'
  },
  {
    key: 'layout.defaultMode',
    label: 'Default Mode',
    valueType: 'string',
    default: 'chat',
    description:
      'Workspace mode used on first launch when none is stored yet — Chat Mode (protected conversation zone) or Editor Mode (no privileged chat zone)',
    group: 'layout',
    enum: ['chat', 'editor']
  },
  {
    key: 'layout.customLayouts',
    label: 'Custom Layouts (Chat Mode)',
    valueType: 'record',
    default: {},
    description: 'User-saved custom layout snapshots keyed by name (Chat Mode)',
    group: 'layout',
    hidden: true
  },
  {
    key: 'layout.editorCustomLayouts',
    label: 'Custom Layouts (Editor Mode)',
    valueType: 'record',
    default: {},
    description: 'User-saved custom layout snapshots keyed by name (Editor Mode)',
    group: 'layout',
    hidden: true
  },
  {
    key: 'layout.popoutBounds',
    label: 'Popout Window Bounds',
    valueType: 'record',
    default: {},
    description: 'Saved popout window positions and sizes keyed by panel ID',
    group: 'layout',
    hidden: true
  },
  {
    key: 'layout.allowEditorMode',
    label: 'Allow Editor Mode',
    valueType: 'boolean',
    default: true,
    description:
      'Offer Editor Mode (the toggle, command and shortcut). Off keeps the workspace in Chat Mode.',
    group: 'layout',
    tier: { min: 'nimble' }
  },
  {
    key: 'layout.edgeAutoHide',
    label: 'Auto-hide Edge Panels',
    valueType: 'boolean',
    default: false,
    description:
      'Panels pinned to a window edge start collapsed and reveal on hover. Each edge can still be toggled from its tab menu.',
    group: 'layout'
  },

  // ── Panels — availability ────────────────────────────────────────────────
  panelEnabled('editor', 'Editor', 'nimble'),
  panelEnabled('terminal', 'Terminal', 'nimble'),
  panelEnabled('git', 'Git', 'nimble'),
  panelEnabled('preview', 'Preview', 'nimble'),
  panelEnabled('agents', 'Agents', 'nimble'),
  panelEnabled('insights', 'Insights', 'nimble'),
  panelEnabled('media', 'Media', 'lite'),
  panelEnabled('wellbeing', 'Wellbeing', 'lite'),
  panelEnabled('widget', 'Widget', 'advanced'),

  // ── Workspaces ───────────────────────────────────────────────────────────
  {
    key: 'workspaces.enabled',
    label: 'Multi-Folder Workspaces',
    valueType: 'boolean',
    default: true,
    description:
      'Allow workspaces that span several folders: adding and removing folders, switching the active repo, and saving or opening workspace files.',
    group: 'general',
    tier: { min: 'advanced' }
  },

  // ── Chat ─────────────────────────────────────────────────────────────────────
  {
    key: 'chat.defaultModel',
    label: 'Fallback Agent',
    valueType: 'string',
    default: 'claude-sonnet',
    description: 'Default agent used when opening a new chat session',
    group: 'chat'
  },
  {
    key: 'chat.defaultCwd',
    label: 'Default Directory',
    valueType: 'string',
    default: 'activeRepo',
    description: 'Working directory a new conversation pins at creation',
    group: 'chat',
    enum: ['activeRepo', 'pmRoot']
  },
  {
    key: 'chat.freshMode',
    label: 'Default Fresh Mode',
    valueType: 'boolean',
    default: false,
    description:
      'Default Fresh Mode for new conversations — every send creates a new thread. The composer toggle is per-chat and not persisted.',
    group: 'chat'
  },
  {
    key: 'chat.hud.providerUsage',
    label: 'Show Plan Usage',
    valueType: 'boolean',
    default: true,
    description:
      "Show the active provider's session usage as one bar next to the context bar. Click it for weekly and per-model limits and credits. Polls the provider only while you are chatting with it.",
    group: 'chat'
  },
  {
    key: 'chat.hud.bottomBarUsage',
    label: 'Plan Usage in Bottom Bar',
    valueType: 'boolean',
    default: true,
    description:
      'Show plan usage on the left of the bottom bar for every signed-in account: session and weekly limits for Claude, Codex and Antigravity, the monthly allotment for Kiro, and the credit balance or key limit for OpenRouter and Vercel AI Gateway. Checks every 30 minutes even when you are not chatting (Kiro every 4 hours, since each check runs its CLI).',
    group: 'chat',
    tier: { values: { lite: false } } // background polling and a busier bar are Nimble+ density
  },
  {
    key: 'chat.maxConversations',
    label: 'Max Conversations',
    valueType: 'number',
    default: 50,
    description: 'Maximum conversations retained in the sidebar (oldest pruned first)',
    group: 'chat',
    min: 5,
    max: 500
  },
  {
    key: 'chat.messageWindowSize',
    label: 'Message Window Size',
    valueType: 'number',
    default: 50,
    description:
      'How many recent messages to load and render per conversation. Older messages stay off-screen until you choose "Show earlier messages" — keeps long chats fast to open.',
    group: 'chat',
    min: 10,
    max: 500
  },
  {
    key: 'chat.warnOnAgentSwitch',
    label: 'Warn on Agent Switch',
    valueType: 'boolean',
    default: true,
    description: 'Show a warning when switching agents would break an active resume session',
    group: 'chat'
  },
  {
    key: 'chat.claudeStreamInput',
    label: 'Stream Input (Experimental)',
    valueType: 'boolean',
    default: false,
    description:
      'Pass prompts to Claude Code via --input-format stream-json (experimental — keep off until billing P0 is confirmed)',
    group: 'agents'
  },
  {
    key: 'chat.claudeStreamReplies',
    label: 'Stream Replies',
    valueType: 'boolean',
    default: true,
    description:
      "Show Claude's reply as it is written instead of when each block is finished. Turn off if long replies make the chat feel slow. Takes effect right away.",
    group: 'agents',
    tier: 'ungated' // sub-setting of chat.claudeStreamInput
  },
  {
    key: 'chat.claudeSessionIdleTimeoutMinutes',
    label: 'Session Idle Timeout (minutes)',
    valueType: 'number',
    default: 30,
    description:
      'Minutes of inactivity before a Claude session is considered idle and a new session ID is issued on the next send',
    group: 'agents',
    min: 1,
    max: 480
  },
  {
    key: 'chat.permissionMode',
    label: 'Default Permission Mode (Claude)',
    valueType: 'string',
    default: 'default',
    description:
      'Default permission mode for Claude stream chats — Default (prompt per tool), Auto (run tools without prompting), or Plan (present a plan first). The composer toggle persists here.',
    group: 'chat',
    enum: ['default', 'auto', 'plan']
  },
  {
    key: 'chat.lastComposerSelection',
    label: 'New Chats Start With',
    valueType: 'record',
    default: { agentId: '', effort: '' },
    description:
      'Last agent and effort picked in the composer. New chats inherit this pair. Empty agentId falls back to chat.defaultModel; FAFO and Fresh are never stored.',
    group: 'chat'
  },
  {
    key: 'chat.densityMode',
    label: 'Chat Density',
    valueType: 'string',
    default: 'default',
    description:
      "Chat transcript density — Default/Cozy (roomy, tool cards), Spacious (airier, tool cards stay open in a group box), Compact (tight, rounds auto-collapse), Quiet (tight; tool activity hidden), or Verbose (Default layout plus the agent's thinking, which every other mode hides)",
    group: 'chat',
    enum: [...CHAT_DENSITY_MODES]
  },
  {
    key: 'chat.queue.autoSend',
    label: 'Auto-Send Queued Messages',
    valueType: 'boolean',
    default: true,
    description:
      'Send messages queued during a turn automatically once that turn finishes. Off holds them in the queue until you push or send them by hand.',
    group: 'chat'
  },
  {
    key: 'chat.subagents.expandByDefault',
    label: 'Expand Subagents by Default',
    valueType: 'boolean',
    default: false,
    description:
      'Open subagent cards in the chat transcript expanded, showing the prompt, live activity, and result without a click.',
    group: 'chat'
  },
  {
    key: 'chat.tools.autoExpandMode',
    label: 'Tool Call Expansion',
    valueType: 'string',
    default: 'active-only',
    description:
      'How tool-call cards expand in the chat transcript: Active tool only (expands while running, collapses on result), Always collapsed, or Always expanded.',
    group: 'chat',
    enum: ['active-only', 'always', 'never']
  },
  {
    key: 'chat.tools.maxVisibleCalls',
    label: 'Max Visible Tool Calls',
    valueType: 'number',
    default: 4,
    description:
      'Maximum number of tool calls shown per message round. Earlier calls fold behind a "Show all" toggle; Kleron tool calls always stay visible.',
    group: 'chat'
  },
  {
    key: 'chat.allowMultipleChats',
    label: 'Allow Multiple Open Chats',
    valueType: 'boolean',
    default: true,
    description:
      'Let several chats be open side by side. Off keeps one open chat; picking another conversation swaps it in.',
    group: 'chat',
    tier: { min: 'nimble' }
  },
  {
    key: 'chat.allowFafo',
    label: 'Allow FAFO',
    valueType: 'boolean',
    default: true,
    description:
      'Offer FAFO, which runs an agent directly in your checkout. Off runs every chat in an isolated worktree.',
    group: 'chat',
    tier: { min: 'nimble' }
  },
  {
    key: 'chat.showEffortPicker',
    label: 'Show Effort Picker',
    valueType: 'boolean',
    default: true,
    description:
      'Show the reasoning effort picker in the composer. Hidden → chats use the effort ceiling.',
    group: 'chat',
    tier: { min: 'nimble' }
  },
  {
    key: 'chat.effortCeiling',
    label: 'Effort Ceiling',
    valueType: 'string',
    default: 'unlimited',
    description:
      'The highest reasoning effort any chat, card kickoff or task may use. Clamped to what each agent supports.',
    group: 'chat',
    enum: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode', 'unlimited'],
    tier: { values: { lite: 'medium' } }
  },
  {
    key: 'chat.allowAutoPermission',
    label: 'Allow Auto Permission Mode',
    valueType: 'boolean',
    default: true,
    description:
      'Offer the Auto permission mode, where the agent acts without asking. Off leaves Default and Plan; a saved Auto falls back to Default.',
    group: 'chat',
    tier: { min: 'nimble' }
  },

  // ── Chat — Artifacts ────────────────────────────────────────────────────────
  {
    key: 'artifacts.enabled',
    label: 'Artifacts',
    valueType: 'boolean',
    default: true,
    description:
      'Let agents publish self-contained documents (HTML, SVG, Markdown, Mermaid) into the git-tracked `.kleron/artifacts/` store and open them in the Artifact panel',
    group: 'artifacts',
    tier: { min: 'lite' }
  },
  {
    key: 'artifacts.networkAllowlist',
    label: 'Network Allowlist',
    valueType: 'string[]',
    default: [...DEFAULT_ARTIFACT_NETWORK_ALLOWLIST],
    description:
      'Hosts an HTML artifact is allowed to load scripts, styles and fonts from. Everything else is cancelled; `file://` and localhost stay blocked whatever is listed here',
    group: 'artifacts'
  },
  {
    key: 'artifacts.refineExecutor',
    label: 'Refine Artifacts With',
    valueType: 'string',
    default: 'local-agent',
    description:
      'Where the artifact panel\'s "Refine with…" action runs by default — a local CLI agent, a cheap local delegate model, or Claude / Codex cloud. Each run still lets you pick something else',
    group: 'artifacts'
  },
  {
    key: 'artifacts.refineAgent',
    label: 'Refine Model',
    valueType: 'string',
    default: '',
    description:
      "Model the default refine executor uses. Blank means that executor's own default (the Claude CLI default, or the Delegator's default delegate)",
    group: 'artifacts'
  },
  {
    key: 'artifacts.codexCloudEnvId',
    label: 'Codex Cloud Environment ID',
    valueType: 'string',
    default: '',
    description:
      'Environment id Refine passes to `codex cloud exec --env` when it runs on Codex cloud. Required for that executor. Find it with an interactive `codex cloud`',
    group: 'artifacts'
  },

  // ── Chat — Speech (TTS/STT) ─────────────────────────────────────────────────
  {
    key: 'chat.speech.enabled',
    label: 'Enable Voice',
    valueType: 'boolean',
    default: false,
    description: 'Master toggle — all chat speech (voice in/out) features are disabled when off',
    group: 'voice',
    tier: { min: 'lite' }
  },
  {
    key: 'chat.speech.tts.enabled',
    label: 'Read Messages Aloud',
    valueType: 'boolean',
    default: false,
    description: 'Enable reading assistant messages aloud (Speak/Stop on each message)',
    group: 'voice',
    tier: 'ungated' // sub-setting of chat.speech.enabled
  },
  {
    key: 'chat.speech.tts.provider',
    label: 'Voice Engine',
    valueType: 'string',
    default: 'piper',
    description:
      'Text-to-speech engine — Piper (bundled, offline, uniform across platforms) or System (OS Web Speech voices, quality varies by platform)',
    group: 'voice',
    enum: ['system', 'piper']
  },
  {
    key: 'chat.speech.tts.voice',
    label: 'Speaking Voice',
    valueType: 'string',
    default: '',
    description: 'Selected voice id (provider-native). Empty uses the provider default.',
    group: 'voice'
  },
  {
    key: 'chat.speech.tts.rate',
    label: 'Speaking Rate',
    valueType: 'number',
    default: 1.0,
    description: 'Speech playback rate (0.5 = slower, 2.0 = faster)',
    group: 'voice',
    min: 0.5,
    max: 2
  },
  {
    key: 'chat.speech.stt.enabled',
    label: 'Dictate Prompts',
    valueType: 'boolean',
    default: false,
    description: 'Enable dictating chat prompts with a mic button (speech-to-text)',
    group: 'voice',
    tier: 'ungated' // sub-setting of chat.speech.enabled
  },
  {
    key: 'chat.speech.stt.provider',
    label: 'Recognition Engine',
    valueType: 'string',
    default: 'whisper',
    description:
      'Speech-to-text engine — Whisper (bundled, offline, uniform across platforms; downloads a model on first use) or System (browser SpeechRecognition, may use a network service)',
    group: 'voice',
    enum: ['system', 'whisper']
  },
  {
    key: 'chat.speech.stt.language',
    label: 'Spoken Language',
    valueType: 'string',
    default: 'auto',
    description: "Spoken language for transcription — 'auto' to detect, or a code like 'en'",
    group: 'voice'
  },
  {
    key: 'chat.speech.stt.model',
    label: 'Whisper Model',
    valueType: 'string',
    default: 'base',
    description:
      'Whisper model — larger is more accurate but slower and bigger to download (tiny ~78 MB → small ~488 MB)',
    group: 'voice',
    enum: ['tiny', 'tiny.en', 'base', 'base.en', 'small', 'small.en']
  },
  {
    key: 'chat.speech.stt.binaryPath',
    label: 'Custom whisper-cli Path',
    valueType: 'string',
    default: '',
    description: 'Path to a custom whisper-cli binary. Empty uses the bundled one.',
    group: 'voice'
  },
  {
    key: 'chat.speech.stt.modelPath',
    label: 'Custom Whisper Model Path',
    valueType: 'string',
    default: '',
    description:
      'Path to a custom GGML model file. Empty downloads and manages the selected model automatically.',
    group: 'voice'
  },

  // ── Dependencies / feature gating ────────────────────────────────────────
  {
    key: 'dependencies.gatingEnabled',
    label: 'Disable Options for Missing Tools',
    valueType: 'boolean',
    default: true,
    description:
      'Respect installed dependencies — show agent and speech options disabled when their CLI or binary is not detected. Turn off to force-enable everything.',
    group: 'general'
  },

  // ── Agents — Kleron MCP bridge ───────────────────────────────────────────
  {
    key: 'agents.mcp.enabled',
    label: 'Agent Bridge (MCP)',
    valueType: 'boolean',
    default: true,
    description:
      "Attach Kleron's internal MCP server to agent CLI sessions — enables parity tools (kleron_ask_user, task checklist) and app tools for non-Claude agents",
    group: 'bridge',
    tier: { min: 'lite' }
  },
  {
    key: 'agents.mcp.interactionTimeoutMinutes',
    label: 'Interaction Timeout (minutes)',
    valueType: 'number',
    default: 30,
    min: 1,
    max: 240,
    description:
      'Minutes a blocking agent question (kleron_ask_user, plan approval) waits for a user response before failing',
    group: 'bridge'
  },
  {
    key: 'agents.mcp.interactionAckSeconds',
    label: 'Tool-Call Hold (seconds)',
    valueType: 'number',
    default: 45,
    min: 5,
    max: 55,
    description:
      "Seconds a question holds the agent's tool call open before releasing it. Agent CLIs abandon an MCP tool call after 60s, so this must stay below that — the card stays live either way and your answer is delivered as a follow-up message",
    group: 'bridge'
  },
  {
    key: 'agents.mcp.strictClaudeConfig',
    label: 'Strict MCP Config',
    valueType: 'boolean',
    default: false,
    description:
      "Pass --strict-mcp-config to Claude sessions so only Kleron's MCP server loads, ignoring user/project MCP configs (hermetic runs)",
    group: 'agents'
  },
  {
    key: 'agents.planFlow.enabled',
    label: 'Plan Mode for Non-Claude Agents',
    valueType: 'boolean',
    default: true,
    description:
      'Generalize plan mode to non-Claude agents (Codex) — prompt-enforced read-only planning plus a blocking plan-approval card via kleron_propose_plan',
    group: 'agents',
    tier: { min: 'lite' }
  },
  {
    key: 'agents.showBackgroundTasks',
    label: 'Show Background Tasks',
    valueType: 'boolean',
    default: true,
    description:
      "Show a live list of an agent's in-flight background tasks (run_in_background Bash, sub-agents) on its Agents-panel run card",
    group: 'agents'
  },
  {
    key: 'agents.tableColumns',
    label: 'Agents Table Columns',
    valueType: 'record',
    default: {},
    description:
      "Which row values (models, branch, subagents, tools, waiting, changes) get their own column in the Agents panel's wide table when there's room, keyed by value id — managed from the table's Columns menu, not edited here",
    group: 'agents',
    hidden: true
  },
  {
    key: 'agents.httpAgentic.temperature',
    label: 'Temperature',
    valueType: 'number',
    default: 0.3,
    min: 0,
    max: 2,
    step: 0.1,
    description:
      'Sampling temperature for the local chat agent (Ollama/OpenRouter/Kimi tool loop). Lower = more focused and deterministic tool use; raise for more varied prose. Does not affect Insights/tab-naming/commit features.',
    group: 'agents'
  },
  {
    key: 'agents.delegator.enabled',
    label: 'Enable Delegator',
    valueType: 'boolean',
    default: false,
    description:
      'Expose the Delegator tools (kleron_delegate / _await / _status / _cancel) so an orchestrating agent can offload bounded subtasks (read-and-digest, or authoring a file) to a cheaper model — protecting its own context and tuning cost/latency.',
    group: 'delegation',
    tier: { min: 'advanced' }
  },
  {
    key: 'agents.delegator.defaultDelegate',
    label: 'Default Delegate Model',
    valueType: 'string',
    default: '',
    description:
      'Default delegate model as a brand-qualified id, e.g. "ollama:qwen3:8b" or "claude:haiku". Used when a kleron_delegate call omits an explicit model. Leave blank to require a per-call model.',
    group: 'delegation'
  },
  {
    key: 'agents.delegator.assertiveness',
    label: 'Claude Steer Strength',
    valueType: 'string',
    default: 'insist',
    description:
      'How hard to steer a Claude orchestrator toward the delegate tools (Claude weights a system-prompt instruction far more than a tool description, so this is the real lever). Suggest = expose tools only; Encourage = soft "prefer delegating"; Insist = imperative "you MUST delegate read-and-digest work"; Force = imperative AND disables Claude\'s native subagent (Task) tool so delegation is the only offload path. Only affects Claude sessions with the delegator enabled.',
    group: 'delegation'
  },
  {
    key: 'agents.delegator.allowBash',
    label: 'Allow Shell Commands',
    valueType: 'boolean',
    default: false,
    description:
      "Let delegates run shell commands via the `bash` tool (or Cascade's native `run_command` for Antigravity delegates). Off → every command is refused with an explanatory message. On → commands are still governed by the delegate command policy: only the allowlist below, one plain command per call, no shell operators, no paths outside the project, and never git, rm, curl, interpreters or package installs. Delegates can always read, create and edit files, confined to the project root.",
    group: 'delegation'
  },
  {
    key: 'agents.delegator.commandAllowlist',
    label: 'Allowed Shell Commands',
    valueType: 'string[]',
    default: [...DEFAULT_DELEGATE_COMMAND_ALLOWLIST],
    description:
      'Commands a delegate shell may run, matched as a prefix at a token boundary (e.g. "npx vitest run" allows "npx vitest run src/foo.test.ts"). Tune this to your risk tolerance: add scripts delegates should be able to run, or remove the ones that rewrite files ("npm run format", "npx prettier --write"). The hard denials (git, gh, rm, curl, wget, node, python, shells, npm install and friends), the no-shell-operator rule and the in-project-path rule still apply on top of anything listed here, because they are what stop an allowlisted command from doing more than it says. An empty list allows nothing.',
    group: 'delegation'
  },
  {
    key: 'agents.delegator.timeoutMinutes',
    label: 'Job Time Limit (minutes)',
    valueType: 'number',
    default: 30,
    min: 1,
    max: 240,
    step: 5,
    description:
      'The longest one delegate job may run, however busy it is. A call that asks for a shorter timeoutSeconds still gets the shorter limit. The idle timeout below is what stops a stuck delegate, so this can stay generous.',
    group: 'delegation'
  },
  {
    key: 'agents.delegator.idleTimeoutSeconds',
    label: 'Idle Timeout (seconds)',
    valueType: 'number',
    default: 300,
    min: 0,
    max: 3600,
    step: 30,
    description:
      'Stop a delegate that has shown no activity (streamed output, tool calls, CLI events) for this long. Ollama, OpenRouter and Vercel Gateway delegates pause the check while a tool runs; the CLI delegates (Claude, Codex, Cursor, Antigravity) cannot, so raise this if they run long shell commands. 0 turns the idle check off, leaving only the job time limit.',
    group: 'delegation'
  },
  {
    key: 'agents.delegator.onStop',
    label: 'When a Chat Is Stopped',
    valueType: 'string',
    default: 'cancel-all',
    description:
      'What pressing Stop does to the delegate jobs that chat started. Cancel all = abort running jobs and drop queued ones; Cancel queued = let running jobs finish but start no more; Keep = leave every job running. Pushing a queued message never cancels delegates, and an agent can always cancel its own with kleron_delegate_cancel.',
    group: 'delegation',
    enum: [...DELEGATE_STOP_POLICIES],
    tier: 'ungated' // sub-setting of agents.delegator.enabled
  },
  {
    key: 'agents.delegator.router.enabled',
    label: 'Smart Routing',
    valueType: 'boolean',
    default: false,
    description:
      'Smart routing: when a kleron_delegate call omits `model`, profile the task and pick a delegate from the tier ladder. Explicit model ids are never rerouted. Off → the default delegate is used, as before.',
    group: 'routing',
    tier: 'ungated' // sub-setting of agents.delegator.enabled
  },
  {
    key: 'agents.delegator.router.profiles',
    label: 'Routing Profiles',
    valueType: 'record',
    default: defaultRoutingProfiles(),
    description:
      'Named routing profiles keyed by id. Each has a name, a description agents read to choose it, a tier ladder (ordered delegate ids per tier: local, cheap, standard, strong; `local` may only hold ollama:* ids) and its own confidence threshold, prefer-local, peer cap and escalate-on-failure settings.',
    group: 'routing'
  },
  {
    key: 'agents.delegator.router.activeProfile',
    label: 'Default Profile',
    valueType: 'string',
    default: DEFAULT_ROUTING_PROFILE_ID,
    description:
      'The routing profile a kleron_delegate call uses when it does not name one with `profile`.',
    group: 'routing'
  },
  {
    key: 'agents.delegator.router.sessionBudgetUsd',
    label: 'Session Budget (USD)',
    valueType: 'number',
    default: 0,
    min: 0,
    step: 0.5,
    description:
      'Once delegates in one conversation have cost this much (USD), auto-routing only picks local or cheap models. Explicit model ids still run. 0 = no limit.',
    group: 'routing'
  },
  {
    key: 'agents.delegator.router.dailyBudgetUsd',
    label: 'Daily Budget (USD)',
    valueType: 'number',
    default: 0,
    min: 0,
    step: 0.5,
    description:
      'Once delegates across all projects have cost this much (USD) today, auto-routing only picks local or cheap models until local midnight. Explicit model ids still run. 0 = no limit.',
    group: 'routing'
  },
  {
    key: 'agents.delegator.router.exposePreviewTool',
    label: 'Route Preview Tool',
    valueType: 'boolean',
    default: false,
    description:
      'Give agents the kleron_delegate_route tool, which shows the model the router would pick for a task without running it. For debugging a ladder. Applies to new agent sessions.',
    group: 'routing'
  },
  {
    key: 'agents.preview.control',
    label: 'Let Agents Drive the Preview',
    valueType: 'boolean',
    default: true,
    description:
      'Let agents observe and drive the live preview — navigate it (within your dev-server origin only), screenshot it, and read its console and network. First use each session asks approval; the grant is shown while active and revocable. Off → the preview tools are not advertised to agents at all.',
    group: 'bridge',
    tier: { min: 'advanced' }
  },
  {
    key: 'agents.preview.allowEvaluate',
    label: 'Allow Preview Evaluate',
    valueType: 'boolean',
    default: false,
    description:
      'Let agents run arbitrary JavaScript in the live preview page via kleron_preview_evaluate. Triple-gated: this must be on, "Let Agents Drive the Preview" must be on, and each session still asks a separate approval before the first evaluate. Off → the evaluate tool is not advertised at all. Leave off unless you need it — it is the most powerful preview capability.',
    group: 'bridge'
  },
  {
    key: 'agents.preview.allowInput',
    label: 'Allow Preview Input',
    valueType: 'boolean',
    default: false,
    description:
      'Let agents click, type, press keys, hover and scroll in the live preview via kleron_preview_click / _type / _press / _hover / _scroll — enough to open a modal, fill a form, tab through fields, or reach a state only interaction can produce. Triple-gated: this must be on, "Let Agents Drive the Preview" must be on, and each session asks its own separate approval before the first input (an observe grant never authorizes input). Off → the input tools are not advertised at all. Input mutates your running app and can hit real APIs — leave off unless you need it.',
    group: 'bridge'
  },
  {
    key: 'agents.mcp.alwaysAllow',
    label: 'Always-Allowed Tools',
    valueType: 'record',
    default: [],
    description:
      'Kleron domain tools (e.g. kleron_preview_start) auto-approved without a permission card. Added from the "always allow" action on a permission prompt; remove one to be asked again',
    group: 'bridge'
  },
  {
    key: 'chat.codexMultiTurn',
    label: 'Resume Sessions (Codex, Cursor)',
    valueType: 'boolean',
    default: true,
    description:
      'Keep multi-turn context for Codex and Cursor agents via session resume (off → each message is an independent one-shot run)',
    group: 'agents'
  },

  // ── Project Management — Kanban ───────────────────────────────────────────
  {
    key: 'kanban.enabled',
    label: 'Kanban Board',
    valueType: 'boolean',
    default: true,
    description:
      'Expose the git-tracked `.kleron/` kanban store and its kleron_kanban_* agent tools (create, move, query cards)',
    group: 'kanban',
    tier: { min: 'lite' }
  },
  {
    key: 'kanban.autoInitBoard',
    label: 'Auto-Initialize Board',
    valueType: 'boolean',
    default: false,
    description:
      'Create `.kleron/board.json` automatically when a project without one is opened (off → the board is created on first card write or from the palette)',
    group: 'kanban'
  },
  {
    key: 'kanban.showTriageSection',
    label: 'Show Triage Section',
    valueType: 'boolean',
    default: true,
    description:
      'Show the triage section in the Kanban panel — cards whose status is "triage" appear in a collapsible section above the board',
    group: 'kanban'
  },
  {
    key: 'kanban.triageAutoOpen',
    label: 'Auto-open Triage',
    valueType: 'boolean',
    default: false,
    description:
      'Expand the triage section when the board opens. When off it starts collapsed; your manual toggle sticks for the session.',
    group: 'kanban',
    tier: 'ungated' // sub-setting of kanban.showTriageSection
  },
  {
    key: 'kanban.confirmCardDelete',
    label: 'Confirm Card Delete',
    valueType: 'boolean',
    default: true,
    description: 'Show a confirmation dialog before deleting a kanban card',
    group: 'kanban'
  },
  {
    key: 'kanban.autoDoneOnMerge',
    label: 'Auto-Done on Merge',
    valueType: 'boolean',
    default: true,
    description:
      'When a worktree bound to a card is merged, move that card to the "done" column automatically',
    group: 'kanban'
  },
  {
    key: 'kanban.moveToInProgressOnKickoff',
    label: 'Move to In-Progress on Kickoff',
    valueType: 'boolean',
    default: true,
    description:
      'Move a card to the "in-progress" column automatically when its agent is kicked off',
    group: 'kanban'
  },
  {
    key: 'kanban.cardDensity',
    label: 'Card Density',
    valueType: 'string',
    default: 'comfortable',
    description:
      'How much information each board card surfaces — compact (title only), comfortable (labels + key meta), or detailed (adds a body excerpt and dependency chips)',
    group: 'kanban',
    enum: ['compact', 'comfortable', 'detailed']
  },
  {
    key: 'kanban.hiddenColumns',
    label: 'Hidden Columns',
    valueType: 'string[]',
    default: [],
    description:
      'Column IDs hidden from the board view — toggled from the Kanban toolbar Columns menu, not edited here',
    group: 'kanban',
    hidden: true
  },
  {
    key: 'kanban.viewMode',
    label: 'View Mode',
    valueType: 'string',
    default: 'board',
    description:
      'Active Kanban layout — board (columns) or streams (a collapsible table per workstream) — switched from the toolbar toggle, not edited here',
    group: 'kanban',
    hidden: true,
    enum: ['board', 'streams']
  },
  {
    key: 'kanban.sidePanelWidth',
    label: 'Side Panel Width',
    valueType: 'number',
    default: 380,
    description:
      'Width in pixels of the Kanban side panel (card editor / workstream manager) — set by dragging the panel resize handle, not edited here',
    group: 'kanban',
    hidden: true,
    min: 360,
    max: 1200
  },

  // ── Prose panel ───────────────────────────────────────────────────────────
  {
    key: 'prose.rails.navigator',
    label: 'Show Navigator',
    valueType: 'boolean',
    default: true,
    description:
      'Show the navigator rail (pinned folders, recent and loose docs) beside the Prose editor',
    group: 'prose',
    tier: { min: 'lite' }
  },
  {
    key: 'prose.rails.toc',
    label: 'Show Table of Contents',
    valueType: 'boolean',
    default: true,
    description: 'Show the table-of-contents rail beside the Prose editor',
    group: 'prose',
    tier: { min: 'lite' }
  },
  {
    key: 'prose.openIn',
    label: 'Open Markdown In',
    valueType: 'string',
    default: 'prose',
    description:
      'Where markdown files open when they are outside your pinned folders and the wiki vault. Files under a pin always open in Prose.',
    group: 'prose',
    enum: ['prose', 'editor'],
    tier: 'ungated' // a routing choice, the same in every mode; Prose itself is Lite
  },
  {
    key: 'prose.autosave',
    label: 'Autosave',
    valueType: 'boolean',
    default: true,
    description:
      'Save Prose docs automatically after a pause in typing, on blur and on tab switch. Off: save by hand, with a dirty dot and a close guard.',
    group: 'prose',
    tier: { min: 'lite' }
  },
  {
    key: 'prose.autosaveDelayMs',
    label: 'Autosave Delay',
    valueType: 'number',
    default: 1000,
    description: 'Idle time in milliseconds before a Prose doc autosaves',
    group: 'prose',
    min: 250,
    max: 10000,
    tier: 'ungated' // sub-setting of prose.autosave
  },
  {
    key: 'prose.navigator.showAssets',
    label: 'Show Assets Folders',
    valueType: 'boolean',
    default: false,
    description:
      'List the assets/ folders that hold pasted and dropped images in the Prose navigator',
    group: 'prose',
    tier: 'ungated' // sub-setting of prose.rails.navigator
  },
  {
    key: 'prose.ai.enabled',
    label: 'Inline AI Actions',
    valueType: 'boolean',
    default: true,
    description:
      'Offer Rewrite, Expand, Summarize and Continue in Prose docs, run on a smart-routed writing model',
    group: 'prose',
    tier: { min: 'lite' }
  },

  // ── Project Management — Wiki ─────────────────────────────────────────────
  {
    key: 'wiki.enabled',
    label: 'Wiki',
    valueType: 'boolean',
    default: true,
    description:
      'Enable the git-tracked `.kleron/wiki/` vault and its kleron_wiki_* agent tools (read, search, create, update docs)',
    group: 'wiki',
    tier: { min: 'lite' }
  },
  {
    key: 'wiki.autoCreateVault',
    label: 'Auto-Create Vault',
    valueType: 'boolean',
    default: false,
    description:
      'Create `.kleron/wiki/` automatically when a project without one is opened (off → vault is created on first doc write)',
    group: 'wiki'
  },
  {
    key: 'wiki.kickoffLinkExpansionLimit',
    label: 'Kickoff Expansion Limit',
    valueType: 'number',
    default: 8192,
    description:
      'Maximum characters to inline from each resolved wiki doc when assembling a card kickoff payload (~8k default; total cap is 32k across all expanded links)',
    group: 'wiki'
  },
  {
    key: 'wiki.defaultMode',
    label: 'Default View Mode',
    valueType: 'string',
    default: 'read',
    description:
      'View mode a wiki doc opens in by default — read (polished reader) or edit (in-panel editor)',
    group: 'wiki',
    enum: ['read', 'edit']
  },
  {
    key: 'wiki.showToc',
    label: 'Show Table of Contents',
    valueType: 'boolean',
    default: true,
    description: 'Show the table-of-contents rail alongside the wiki read view',
    group: 'wiki'
  },
  {
    key: 'wiki.showMeta',
    label: 'Show Metadata',
    valueType: 'boolean',
    default: false,
    description:
      'Show the frontmatter metadata rail (key/value properties) alongside the wiki read view',
    group: 'wiki'
  },
  {
    key: 'wiki.showBacklinks',
    label: 'Show Backlinks',
    valueType: 'boolean',
    default: true,
    description: 'Show the backlinks footer (docs/cards that link here) in the wiki read view',
    group: 'wiki'
  },

  // ── Project Management — Workstreams ──────────────────────────────────────
  {
    key: 'workstreams.enabled',
    label: 'Workstreams',
    valueType: 'boolean',
    default: false,
    description:
      'Enable workstreams — higher-order grouping buckets (JIRA Epic/Story style) that give each card a stable, human-readable tag (e.g. WA-12) and an optional Streams view',
    group: 'kanban',
    tier: { min: 'lite' }
  },
  {
    key: 'workstreams.typeName',
    label: 'Type Name',
    valueType: 'string',
    default: 'Workstream',
    description:
      'Display noun for a workstream throughout the UI (e.g. Workstream, Phase, Epic, Track)',
    group: 'kanban'
  },
  {
    key: 'workstreams.typeInitial',
    label: 'Tag Prefix',
    valueType: 'string',
    default: 'W',
    description:
      'Tag prefix prepended to each workstream\'s generated suffix (e.g. "W" yields WA, WB; "E" yields E1, E2)',
    group: 'kanban'
  },
  {
    key: 'workstreams.numberingModel',
    label: 'Numbering Model',
    valueType: 'string',
    default: 'alpha',
    description:
      "How a workstream's tag suffix is generated — alpha (bijective base-26: WA, WB … WAA), integer (W1, W2), or decimal (auto major + manual minor like W2.4)",
    group: 'kanban',
    enum: ['alpha', 'integer', 'decimal']
  },
  {
    key: 'workstreams.forceAssignment',
    label: 'Require Assignment',
    valueType: 'boolean',
    default: false,
    description:
      'Require every card to be assigned to a workstream — new cards prompt for one and agents are blocked from creating unassigned cards',
    group: 'kanban'
  },
  {
    key: 'workstreams.allowProjectOverride',
    label: 'Allow Project Override',
    valueType: 'boolean',
    default: true,
    description:
      'Allow individual projects to override these global workstream defaults (type name, tag prefix, numbering model, force assignment) via their .kleron/workstreams.json',
    group: 'kanban'
  },
  {
    key: 'workstreams.streamsColumns',
    label: 'Streams Columns',
    valueType: 'record',
    default: {},
    description:
      'Per-column visibility for the Streams view table, keyed by column id — managed from the Streams view toolbar, not edited here',
    group: 'kanban',
    hidden: true
  },
  {
    key: 'workstreams.streamsSort',
    label: 'Streams Sort',
    valueType: 'record',
    default: {},
    description:
      'Active sort (column id + direction) for the Streams view tables — managed from the column headers, not edited here',
    group: 'kanban',
    hidden: true
  },
  {
    key: 'workstreams.streamsPinning',
    label: 'Streams Pinned Columns',
    valueType: 'record',
    default: {},
    description:
      'Pinned columns (left/right) for the Streams view tables — managed from the column headers, not edited here',
    group: 'kanban',
    hidden: true
  },
  {
    key: 'workstreams.streamsCollapsed',
    label: 'Collapsed Streams',
    valueType: 'string[]',
    default: [],
    description:
      'Collapsed workstream group keys in the Streams view — managed from the stream headers and the collapse-all toolbar button, not edited here',
    group: 'kanban',
    hidden: true
  },

  // ── Project Management — Archive (.arch/ soft-delete) ─────────────────────
  {
    key: 'archive.wiki',
    label: 'Archive Deleted Docs',
    valueType: 'boolean',
    default: true,
    description:
      'Soft-delete wiki docs into a `.kleron/wiki/.arch/` folder instead of removing them permanently (a passive filesystem safety net; no restore UI)',
    group: 'wiki'
  },
  {
    key: 'archive.kanban',
    label: 'Archive Deleted Cards',
    valueType: 'boolean',
    default: true,
    description:
      'Soft-delete kanban cards into a `.kleron/board/.arch/` folder instead of removing them permanently (a passive filesystem safety net; no restore UI)',
    group: 'kanban'
  },

  // ── AI / Local Models ─────────────────────────────────────────────────────
  {
    key: 'ollama.baseUrl',
    label: 'Ollama Base URL',
    valueType: 'string',
    default: 'http://localhost:11434',
    description: 'Base URL for the Ollama API',
    group: 'ollama'
  },
  {
    key: 'ollama.model',
    label: 'Default Model',
    valueType: 'string',
    default: 'llama3.2',
    description: 'Default Ollama model for all features',
    group: 'ollama'
  },
  {
    key: 'ollama.models',
    label: 'Per-Feature Model Overrides',
    valueType: 'record',
    default: {},
    description: 'Per-feature model overrides (tabNaming, commitDraft)',
    group: 'ollama'
  },
  {
    key: 'ollama.numCtx',
    label: 'Ollama Context Window (num_ctx)',
    valueType: 'number',
    default: 8192,
    min: 2048,
    max: 131072,
    step: 1024,
    description:
      'Context window (num_ctx) for the local chat agent loop. The model default is often only 4096 — too small once the tool catalog, system prompt, and a few turns of history stack up, which truncates earlier turns and makes the agent "forget" mid-conversation. Larger windows use more memory.',
    group: 'agents'
  },
  {
    key: 'openrouter.apiKey',
    label: 'API Key',
    valueType: 'string',
    default: '',
    description:
      'OpenRouter API key. Stored encrypted via the OS keyring when available; never shown back in the UI.',
    group: 'providers',
    secret: true
  },
  {
    key: 'anthropic.apiKey',
    label: 'API Key',
    valueType: 'string',
    default: '',
    description:
      'Anthropic API key from a Claude Console org. Only Familiar runs on API credits use it; chats keep your Claude subscription. Stored encrypted via the OS keyring when available; never shown back in the UI.',
    group: 'providers',
    secret: true
  },
  {
    key: 'openrouter.baseUrl',
    label: 'Base URL',
    valueType: 'string',
    default: 'https://openrouter.ai/api/v1',
    description: 'OpenRouter API base URL',
    group: 'providers'
  },
  {
    key: 'openrouter.referer',
    label: 'HTTP-Referer',
    valueType: 'string',
    default: '',
    description:
      'Optional HTTP-Referer sent with OpenRouter requests for app attribution (e.g. https://kleron.app)',
    group: 'providers'
  },
  {
    key: 'openrouter.title',
    label: 'App Title',
    valueType: 'string',
    default: 'Kleron',
    description: 'Optional X-Title / app name sent with OpenRouter requests for app attribution',
    group: 'providers'
  },
  {
    key: 'vercelGateway.apiKey',
    label: 'API Key',
    valueType: 'string',
    default: '',
    description:
      'Vercel AI Gateway API key. Stored encrypted via the OS keyring when available; never shown back in the UI.',
    group: 'providers',
    secret: true
  },
  {
    key: 'vercelGateway.baseUrl',
    label: 'Base URL',
    valueType: 'string',
    default: 'https://ai-gateway.vercel.sh/v1',
    description: 'Vercel AI Gateway API base URL',
    group: 'providers'
  },
  {
    key: 'typesafe.apiKey',
    label: 'TypeSafe API Key',
    valueType: 'string',
    default: '',
    description:
      'TypeSafe API key for the Jev decision model (DecisionService). Stored encrypted via the OS keyring when available; never shown back in the UI.',
    group: 'providers',
    secret: true
  },
  {
    key: 'decision.transports',
    label: 'Decision Transport Order',
    valueType: 'string[]',
    default: ['vercel-gateway', 'typesafe', 'openrouter'],
    description:
      'Order in which decision transports are tried (typesafe, vercel-gateway, openrouter). Only transports with an API key are used; the first to answer wins.',
    group: 'delegation'
  },
  {
    key: 'decision.model',
    label: 'Decision Model',
    valueType: 'string',
    default: 'jev-latest',
    description: "Decision model id, mapped to each transport's own id for Jev",
    group: 'delegation'
  },
  {
    key: 'decision.timeoutMs',
    label: 'Decision Timeout (ms)',
    valueType: 'number',
    default: 1500,
    min: 250,
    max: 60_000,
    step: 250,
    description:
      'Timeout for one decision transport attempt. After it, the next transport is tried and then the consumer falls back (the router uses its heuristic).',
    group: 'delegation'
  },
  {
    key: 'kimi.apiKey',
    label: 'API Key',
    valueType: 'string',
    default: '',
    description:
      'Moonshot / Kimi API key. Stored encrypted via the OS keyring when available; never shown back in the UI.',
    group: 'providers',
    // No Kimi provider is wired yet (resolveProvider throws); kept so a saved
    // key survives until it lands.
    hidden: true,
    secret: true
  },
  {
    key: 'kimi.baseUrl',
    label: 'Base URL',
    valueType: 'string',
    default: 'https://api.moonshot.cn/v1',
    description:
      'Moonshot API base URL. Default is the China endpoint; use https://api.moonshot.ai/v1 for the international API.',
    group: 'providers',
    // No Kimi provider is wired yet (resolveProvider throws); kept so a saved
    // key survives until it lands.
    hidden: true
  },
  {
    key: 'antigravity.overrideIdeVersion',
    label: 'Override IDE Version',
    valueType: 'string',
    default: '',
    description:
      'Explicit Antigravity IDE version to identify as when talking to the local language server. Leave empty to auto-detect the installed app version.',
    group: 'agents'
  },
  {
    key: 'antigravity.turnTimeoutMs',
    label: 'Turn Timeout (ms)',
    valueType: 'number',
    default: 120_000,
    min: 30_000,
    max: 600_000,
    step: 10_000,
    description:
      'Wall-clock timeout for a single Antigravity Cascade RPC call before it is treated as dead and retried.',
    group: 'agents'
  },
  {
    key: 'antigravity.backgroundWaitMaxSeconds',
    label: 'Background Wait Max (seconds)',
    valueType: 'number',
    default: 900,
    min: 0,
    max: 7200,
    step: 60,
    description:
      'How long a Gemini turn that ended with timers, background commands, or subagents still running stays parked so the chat can resume when they report back. 0 ends the turn immediately.',
    group: 'agents'
  },
  {
    key: 'antigravity.endCommandsOnClose',
    label: 'End commands when a chat closes',
    valueType: 'boolean',
    default: false,
    description:
      "When a Gemini chat's session ends (you close its tab, delete it, switch its model, or it idles out), also end the background commands it started. Off leaves them running, which is what a dev server or a long build expects. The Stop button always ends them.",
    group: 'agents',
    tier: { min: 'nimble' }
  },
  {
    key: 'antigravity.transport',
    label: 'Turn Updates',
    valueType: 'string',
    default: 'auto',
    description:
      'How Kleron follows a Gemini turn. Auto subscribes to the language server’s push updates (live text, faster tool cards) and falls back to polling when the stream is unavailable. Poll never subscribes.',
    group: 'agents',
    enum: ['auto', 'poll']
  },
  {
    key: 'kiro.turnTimeoutMs',
    label: 'Turn Timeout (ms)',
    valueType: 'number',
    default: 120_000,
    min: 30_000,
    max: 600_000,
    step: 10_000,
    description:
      'How long a Kiro prompt may go without settling while the process is still alive before Kleron cancels it and reports a stall.',
    group: 'agents'
  },
  {
    key: 'kiro.idleTimeoutMinutes',
    label: 'Idle Process Timeout (minutes)',
    valueType: 'number',
    default: 30,
    min: 1,
    max: 480,
    description:
      "Minutes a chat's Kiro process may sit idle before Kleron stops it to free memory. The next message resumes the same Kiro session.",
    group: 'agents'
  },
  {
    key: 'secrets.allowPlaintextFallback',
    label: 'Allow Plaintext Fallback',
    valueType: 'boolean',
    default: true,
    description:
      'If the OS keyring is unavailable, store provider API keys as prefixed plaintext in settings.json. Off refuses to save keys without encryption.',
    group: 'providers'
  },

  // ── Wellbeing ───────────────────────────────────────────────────────────────
  {
    key: 'wellbeing.enabled',
    label: 'Enable Wellbeing',
    valueType: 'boolean',
    default: false,
    description: 'Enable wellbeing features (reminders, alerts, timers)',
    group: 'wellbeing',
    tier: { min: 'lite' }
  },
  {
    key: 'wellbeing.hydration.enabled',
    label: 'Hydration Reminder',
    valueType: 'boolean',
    default: false,
    description: 'Enable hydration reminders',
    group: 'wellbeing',
    tier: 'ungated' // sub-setting of wellbeing.enabled
  },
  {
    key: 'wellbeing.hydration.intervalMinutes',
    label: 'Hydration Interval',
    valueType: 'number',
    default: 30,
    description: 'Hydration reminder interval in minutes',
    group: 'wellbeing',
    min: 10,
    max: 90
  },
  {
    key: 'wellbeing.hydration.brutalMode',
    label: 'Hydration: Lock App Until Dismissed',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when hydration reminder fires',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.posture.enabled',
    label: 'Posture Check',
    valueType: 'boolean',
    default: false,
    description: 'Enable posture check reminders',
    group: 'wellbeing',
    tier: 'ungated' // sub-setting of wellbeing.enabled
  },
  {
    key: 'wellbeing.posture.intervalMinutes',
    label: 'Posture Interval',
    valueType: 'number',
    default: 30,
    description: 'Posture check interval in minutes',
    group: 'wellbeing',
    min: 5,
    max: 120
  },
  {
    key: 'wellbeing.posture.brutalMode',
    label: 'Posture: Lock App Until Dismissed',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when posture check fires',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.getUp.enabled',
    label: 'Get Up Timer',
    valueType: 'boolean',
    default: false,
    description: 'Enable get-up and move reminders',
    group: 'wellbeing',
    tier: 'ungated' // sub-setting of wellbeing.enabled
  },
  {
    key: 'wellbeing.getUp.intervalMinutes',
    label: 'Get Up Interval',
    valueType: 'number',
    default: 60,
    description: 'Get-up reminder interval in minutes',
    group: 'wellbeing',
    min: 15,
    max: 240
  },
  {
    key: 'wellbeing.getUp.brutalMode',
    label: 'Get Up: Lock App Until Dismissed',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when get-up reminder fires',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.extremeUsage.enabled',
    label: 'Extreme Usage Alert',
    valueType: 'boolean',
    default: false,
    description: 'Alert after cumulative hours of daily usage',
    group: 'wellbeing',
    tier: 'ungated' // sub-setting of wellbeing.enabled
  },
  {
    key: 'wellbeing.extremeUsage.maxHours',
    label: 'Extreme Usage Max Hours',
    valueType: 'number',
    default: 8,
    description: 'Hours of cumulative daily usage before alert fires',
    group: 'wellbeing',
    min: 2,
    max: 16
  },
  {
    key: 'wellbeing.extremeUsage.brutalMode',
    label: 'Extreme Usage: Lock App Until Dismissed',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when extreme usage alert fires',
    group: 'wellbeing'
  },
  {
    key: 'wellbeing.dynamicTimers',
    label: 'Custom Timers',
    valueType: 'record',
    default: {},
    description: 'User-defined custom wellbeing timers (max 5)',
    group: 'wellbeing'
  },

  // ── Notifications (WS34) ───────────────────────────────────────────────────
  {
    key: 'notifications.toastPosition',
    label: 'Toast Position',
    valueType: 'string',
    default: 'bottom-right',
    description: 'Where in-app toasts appear on screen.',
    group: 'notifications',
    enum: ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'],
    tier: 'ungated' // placement only; every mode shows toasts
  },
  {
    key: 'notifications.os.enabled',
    label: 'Desktop Notifications',
    valueType: 'boolean',
    default: true,
    description:
      "Raise an OS notification when something needs you while you're not looking at Kleron.",
    group: 'notifications',
    tier: { min: 'lite' } // spec-notifications §3.3: every mode wants to hear when an agent waits
  },
  {
    key: 'notifications.os.when',
    label: 'Desktop Notifications: When',
    valueType: 'string',
    default: 'unfocused',
    description:
      'Only while no Kleron window is focused (another app or workspace counts), or always.',
    group: 'notifications',
    enum: ['unfocused', 'always'],
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.os.attention',
    label: 'Desktop: Needs Your Input',
    valueType: 'boolean',
    default: true,
    description:
      'A permission prompt or question waits on you, or Familiar needs an approval or parked a run.',
    group: 'notifications',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.os.turnComplete',
    label: 'Desktop: Turn Finished',
    valueType: 'boolean',
    default: true,
    description: 'A chat turn finished.',
    group: 'notifications',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.os.turnError',
    label: 'Desktop: Agent Error',
    valueType: 'boolean',
    default: true,
    description: 'A chat turn ended in an agent error.',
    group: 'notifications',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.os.familiar',
    label: 'Desktop: Familiar Notices',
    valueType: 'boolean',
    default: true,
    description:
      "Familiar's other notices, such as the brief being ready. The tray badge counts them either way.",
    group: 'notifications',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.os.wellbeing',
    label: 'Desktop: Wellbeing',
    valueType: 'boolean',
    default: true,
    description: 'Wellbeing reminders and dynamic timers.',
    group: 'notifications',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.ntfy.enabled',
    label: 'Phone Notifications (ntfy)',
    valueType: 'boolean',
    default: false,
    description:
      'Push events to your phone through ntfy or a relay that speaks its API. Pushes carry a type line, the agent and the project folder, never chat titles, prompts, output or file names.',
    group: 'notifications',
    tier: { min: 'nimble' } // spec-notifications §3.3: needs an external relay and a phone app
  },
  {
    key: 'notifications.ntfy.when',
    label: 'Phone Notifications: When',
    valueType: 'string',
    default: 'away',
    description:
      'Away (screen locked or idle 5 minutes), while no Kleron window is focused, or always.',
    group: 'notifications',
    enum: ['away', 'unfocused', 'always'],
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.attention',
    label: 'Phone: Needs Your Input',
    valueType: 'boolean',
    default: true,
    description:
      'A permission prompt or question waits on you, or Familiar needs an approval or parked a run. Sent at high priority.',
    group: 'notifications',
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.turnComplete',
    label: 'Phone: Turn Finished',
    valueType: 'boolean',
    default: true,
    description: 'A chat turn finished.',
    group: 'notifications',
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.turnError',
    label: 'Phone: Agent Error',
    valueType: 'boolean',
    default: true,
    description: 'A chat turn ended in an agent error. Sent at high priority.',
    group: 'notifications',
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.familiar',
    label: 'Phone: Familiar Notices',
    valueType: 'boolean',
    default: true,
    description: 'A Familiar request finished, or the brief is ready.',
    group: 'notifications',
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.wellbeing',
    label: 'Phone: Wellbeing',
    valueType: 'boolean',
    default: false,
    description: 'Wellbeing reminders and dynamic timers.',
    group: 'notifications',
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.server',
    label: 'ntfy Server',
    valueType: 'string',
    default: '',
    description:
      'The relay to publish to. Empty uses https://ntfy.sh. Stored encrypted via the OS keyring when available.',
    group: 'notifications',
    secret: true,
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.topic',
    label: 'ntfy Topic',
    valueType: 'string',
    default: '',
    description:
      "The ntfy topic your phone subscribes to. Anyone who knows it can read it, so pick one that's hard to guess. Stored encrypted via the OS keyring when available.",
    group: 'notifications',
    secret: true,
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.token',
    label: 'ntfy Access Token',
    valueType: 'string',
    default: '',
    description:
      'Optional bearer token for a relay that needs one. Stored encrypted via the OS keyring when available.',
    group: 'notifications',
    secret: true,
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },

  // ── Insights ───────────────────────────────────────────────────────────────
  {
    key: 'insights.defaultTab',
    label: 'Insights Default Tab',
    valueType: 'string',
    default: 'console',
    description: 'Which tab opens by default in the Insights panel',
    group: 'preview',
    enum: ['console', 'network', 'storage']
  },

  // ── Widgets ────────────────────────────────────────────────────────────────
  {
    key: 'widgets.enabled',
    label: 'Widgets',
    valueType: 'record',
    default: {},
    description: 'Per-widget enabled/disabled state. Widgets not listed here default to enabled.',
    group: 'widgets',
    tier: 'ungated' // per-widget toggles under panels.enabled.widget
  },

  // ── Familiar (WS31) ────────────────────────────────────────────────────────
  {
    key: 'familiar.enabled',
    label: 'Enable Familiar',
    valueType: 'boolean',
    default: false,
    description:
      'Run Familiar, the always-on agent that works your directives in the background, inside its own worktrees, and asks before any outward action. Turning it off parks running runs and keeps its store.',
    group: 'familiar',
    tier: { min: 'advanced' } // spec-familiar D12: Advanced only, off by default
  },
  {
    key: 'familiar.name',
    label: 'Familiar Name',
    valueType: 'string',
    default: '',
    description: 'The name you gave your Familiar. It shows on its runs, chips and notices.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.role',
    label: 'Familiar Role',
    valueType: 'string',
    default: '',
    description:
      "One line on what your Familiar is for. It opens every run prompt, ahead of the directive's brief.",
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.maxConcurrentRuns',
    label: 'Concurrent Runs',
    valueType: 'number',
    default: 2,
    min: 1,
    max: 8,
    step: 1,
    description:
      'The most runs Familiar works at once across all project accesses. A project still gets one writer at a time.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.defaultDailyCapUsd',
    label: 'Default Daily Cap (USD)',
    valueType: 'number',
    default: 1,
    min: 0,
    max: 100,
    step: 0.5,
    description:
      'Paid HTTP spend each project access may draw per day unless its allowance says otherwise. Going over asks you first.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.runTimeoutMinutes',
    label: 'Run Time Limit (minutes)',
    valueType: 'number',
    default: 10,
    min: 1,
    max: 120,
    step: 1,
    description:
      'Wall-clock limit for one run unless its project access says otherwise. A run that hits it gets one safe retry.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.approvalExpiryHours',
    label: 'Approval Expiry (hours)',
    valueType: 'number',
    default: 48,
    min: 1,
    max: 336,
    step: 1,
    description:
      'How long an approval waits for you. After that it expires, and the run it belongs to stays waiting until you resume or discard it.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.maxApprovalResumes',
    label: 'Approval Resumes in a Row',
    valueType: 'number',
    default: 3,
    min: 1,
    max: 20,
    step: 1,
    description:
      'How many times in a row approving a run may resume it on its own. A run that asks for approval again on every resume parks after this, keeping what you approved, until you resume it.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.chain.checkTimeoutMinutes',
    label: 'Check Time Limit (minutes)',
    valueType: 'number',
    default: 15,
    min: 1,
    max: 120,
    step: 1,
    description:
      "How long each of a project access's checks may run when Familiar verifies a workstream step. A check that runs longer is stopped and fails the step.",
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.chain.retries',
    label: 'Step Retries',
    valueType: 'number',
    default: 1,
    min: 0,
    max: 3,
    step: 1,
    description:
      'How many fresh attempts a failed workstream step gets, each told why the last one failed. After that the chain stops and waits for you in the inbox.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.chain.maxCoordinatorTurns',
    label: 'Coordinator Turns per Landing',
    valueType: 'number',
    default: 3,
    min: 0,
    max: 10,
    step: 1,
    description:
      'How many short coordinator turns one landing may spend deciding what to do after a step fails twice or landing hits a conflict. After that the chain stops and waits for you in the inbox.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  // Squad caps (WS37, spec-familiar-squad §5): defaults with no ceilings (R7).
  {
    key: 'familiar.squad.maxDomains',
    label: 'Domains Switched On',
    valueType: 'number',
    default: 10,
    min: 1,
    step: 1,
    description:
      'The most Familiars switched on at once. Switching on one more is refused until you switch one off. There is no ceiling: raising it is your call on your attention, quota and machine.',
    group: 'familiar',
    // No control yet: the Squad settings card adds one and drops `hidden`.
    hidden: true,
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.maxConcurrent',
    label: 'Jobs at Once',
    valueType: 'number',
    default: 2,
    min: 1,
    step: 1,
    description:
      'The most jobs the squad works at once. Others wait in the queue, and each Familiar works one job at a time. There is no ceiling: raising it is your call on your attention, quota and machine.',
    group: 'familiar',
    // No control yet: the Squad settings card adds one and drops `hidden`.
    hidden: true,
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.allowanceUsdPerWeek',
    label: 'Weekly Allowance (USD)',
    valueType: 'number',
    default: 5,
    min: 0,
    step: 1,
    description:
      'What the whole squad may spend each week on API-billed brands. Subscription brands are held by the quota reserve instead. There is no ceiling: raising it is your call.',
    group: 'familiar',
    // No control yet: the Squad settings card adds one and drops `hidden`.
    hidden: true,
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.quotaReserve',
    label: 'Quota Reserve',
    valueType: 'number',
    default: 0.8,
    min: 0,
    max: 1,
    step: 0.05,
    description:
      'No new job starts once any subscription window is this full, so the rest stays yours. 0.8 means 80%.',
    group: 'familiar',
    // No control yet: the Squad settings card adds one and drops `hidden`.
    hidden: true,
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.maxTries',
    label: 'Tries per Job',
    valueType: 'number',
    default: 3,
    min: 1,
    step: 1,
    description:
      'How many attempts a job gets, each told why the last one failed. After that it is stuck and waits for you.',
    group: 'familiar',
    // No control yet: the Squad settings card adds one and drops `hidden`.
    hidden: true,
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.jobTimeoutMinutes',
    label: 'Job Time Limit (minutes)',
    valueType: 'number',
    default: 30,
    min: 1,
    step: 1,
    description:
      'Wall-clock limit for one attempt at a job. An attempt that hits it counts as a try.',
    group: 'familiar',
    // No control yet: the Squad settings card adds one and drops `hidden`.
    hidden: true,
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.routingConfidence',
    label: 'Routing Confidence',
    valueType: 'number',
    default: 0.7,
    min: 0,
    max: 1,
    step: 0.05,
    description:
      'How sure Jev must be to hand an Agent To Do card to a Familiar on its own. Below it, Jev asks you which of the two best fits.',
    group: 'familiar',
    // No control yet: the Squad settings card adds one and drops `hidden`.
    hidden: true,
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.threadTokenBudget',
    label: 'Thread Size (tokens)',
    valueType: 'number',
    default: 30000,
    min: 2000,
    step: 1000,
    description:
      "How long a Familiar's Hub thread grows before its older messages are folded into a summary. Job lines keep their links. There is no ceiling: a bigger thread costs more each time it is read back.",
    group: 'familiar',
    // No control yet: the Squad settings card adds one and drops `hidden`.
    hidden: true,
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.closeToTray',
    label: 'Close to Tray',
    valueType: 'boolean',
    default: true,
    description:
      'Closing the window hides it to the tray (the menu bar on macOS) so Familiar keeps working. Quit from the tray menu.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.startAtLogin',
    label: 'Start at Login',
    valueType: 'boolean',
    default: false,
    description:
      'Start Kleron hidden when you log in, so Familiar runs without you opening it. Turning Familiar off removes the login item.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.keepAwake',
    label: 'Keep Awake',
    valueType: 'boolean',
    default: true,
    description:
      'Stop the machine idling to sleep while it is plugged in, and on battery while a run is active or a schedule is due within 5 minutes. The display can still sleep, and closing the lid or choosing Sleep always works; missed schedules catch up when it wakes.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.brief.enabled',
    label: 'Daily Brief',
    valueType: 'boolean',
    default: true,
    description:
      'Write one page each morning on what Familiar did, what waits on you, and what it found. It stays in Familiar and is never written to a repo unless you export it.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.brief.time',
    label: 'Brief Time',
    valueType: 'string',
    default: '08:00',
    description:
      'When the brief is written, as HH:MM in 24-hour time in the system timezone. A missed brief is written once when the machine wakes or Kleron starts.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.brief.weekdays',
    label: 'Brief Days',
    valueType: 'string[]',
    default: ['mon', 'tue', 'wed', 'thu', 'fri'],
    description: 'Days the brief is written: mon, tue, wed, thu, fri, sat, sun.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.catalogRefresh.enabled',
    label: 'Model Catalog Refresh',
    valueType: 'boolean',
    default: true,
    description:
      "Each Monday morning, re-read Kleron's model catalogs and put what changed in the brief. A notice says when a model your routing profiles, directives or cards use is retired or its price moves 20% or more. It never changes your settings.",
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.linkPreviews.enabled',
    label: 'Link Previews',
    valueType: 'boolean',
    default: false,
    description:
      "Fetch the title and thumbnail of the links on Familiar's cards, once per link. Off, a link stays a plain row and nothing is fetched.",
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.timeline.liveDefault',
    label: 'Live Run Timeline',
    valueType: 'boolean',
    default: true,
    description:
      "A running run's timeline adds new events as they happen. Turn this off to start each timeline paused, with new events counted until you show them.",
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.summary.hostFallback',
    label: 'Fallback Summaries',
    valueType: 'boolean',
    default: true,
    description:
      "When a run's agent doesn't explain itself, a cheap model writes its card or an approval's why from the run's recent activity. Spend counts against the daily cap.",
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.summary.quietMinutes',
    label: 'Quiet Run Summary',
    valueType: 'number',
    default: 15,
    min: 5,
    max: 240,
    step: 5,
    description:
      'Minutes a working run may go without a report before a fallback summary is written for it.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.filing.timeoutMs',
    label: 'Filing Wait',
    valueType: 'number',
    default: 8000,
    min: 1000,
    max: 30000,
    step: 500,
    description:
      'Milliseconds Familiar waits for Jev to file a request under one of your directives before the default directive takes it.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.events.dailyCap',
    label: 'Event Requests Per Day',
    valueType: 'number',
    default: 10,
    min: 1,
    max: 100,
    step: 1,
    description:
      'Requests one event source (such as CI failures) may open per project access per day. Past it, the rest fold into one "N more" request.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled; each source is also off per access
  },
  {
    key: 'familiar.githubToken',
    label: 'GitHub Token',
    valueType: 'string',
    default: '',
    description:
      "Used by Familiar's own GitHub checks when `gh auth token` has none. Never given to the agent, which pushes with your own git and gh sign-in. Stored encrypted via the OS keyring when available.",
    group: 'familiar',
    secret: true,
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.enabled',
    label: 'Chat App',
    valueType: 'boolean',
    default: false,
    description:
      "Send Familiar's notices to a paired Discord or Telegram channel, and answer approvals, replies and Tells from there.",
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.provider',
    label: 'Chat App Provider',
    valueType: 'string',
    default: 'discord',
    description: 'Which chat app the connector talks to.',
    enum: ['discord', 'telegram'],
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.detail',
    label: 'Chat App Detail',
    valueType: 'string',
    default: 'summaries',
    description:
      'How much of a notice reaches the chat app: short summaries, or titles and counts only like push.',
    enum: ['summaries', 'counts'],
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.allowApprove',
    label: 'Chat App: Allow Approve',
    valueType: 'boolean',
    default: true,
    description:
      'Let Approve and Deny buttons in the chat app decide approvals. Off, they only link back to Kleron.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.approval',
    label: 'Chat App: Approval Needed',
    valueType: 'boolean',
    default: true,
    description: 'Post when Familiar needs your approval, and mention you.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.parked',
    label: 'Chat App: Run Parked or Failed',
    valueType: 'boolean',
    default: true,
    description: 'Post when a run or a chain parks, or a run fails, and mention you.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.finished',
    label: 'Chat App: Request Finished',
    valueType: 'boolean',
    default: true,
    description: 'Post when every run under a request has finished.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.brief',
    label: 'Chat App: Brief Ready',
    valueType: 'boolean',
    default: true,
    description: 'Post when the scheduled brief is written.',
    group: 'familiar',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.discord.token',
    label: 'Discord Bot Token',
    valueType: 'string',
    default: '',
    description: "The Discord bot's token. Stored encrypted via the OS keyring when available.",
    group: 'familiar',
    secret: true,
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.telegram.token',
    label: 'Telegram Bot Token',
    valueType: 'string',
    default: '',
    description: "The Telegram bot's token. Stored encrypted via the OS keyring when available.",
    // Surfaced with the Telegram adapter (WS32-9).
    hidden: true,
    group: 'familiar',
    secret: true,
    tier: 'ungated' // sub-setting of familiar.enabled
  }
] as const
