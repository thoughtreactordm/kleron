import { AGENT_MEMORY_LIMIT_VALUES } from '../agentMemory'
import { DEFAULT_ARTIFACT_NETWORK_ALLOWLIST } from '../artifacts'
import { EVAL_BEST_BY } from '../catalog/evalPlan'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from '../delegate/commandAllowlist'
import { DEFAULT_ROUTING_PROFILE_ID, defaultRoutingProfiles } from '../delegate/route'
import { DEFAULT_KANBAN_CARD_PROPERTIES } from '../kanban'
import { BUILT_IN_THEMES, DARK_SURFACES, DEFAULT_THEME_ID } from '../theme/themes'
import { THEME_COLOR_SOURCES } from '../theme/noctalia'
import { WIDGET_DELEGATE_TIERS } from '../widgets'
import { UI_SCALE_STEPS } from './defaults'
import type { ExperienceMode } from './modes'
import {
  CHAT_DENSITIES,
  CHAT_ROLODEX_SIZES,
  CHAT_VERBOSITY_MODES,
  type ChatRolodexKind,
  type ChatRolodexSize,
  DELEGATE_STOP_POLICIES,
  HUB_BACKDROP_STYLES,
  type SettingMetadata
} from './types'

// These keys are `hidden` until the card that enforces each one wires its behaviour and control,
// then unhides them.

function panelEnabled(id: string, title: string, min: ExperienceMode): SettingMetadata {
  return {
    key: `panels.enabled.${id}` as SettingMetadata['key'],
    label: `${title} Panel`,
    valueType: 'boolean',
    default: true,
    description: `Make the ${title} panel available. Off closes it and removes it from menus, commands and layouts.`,
    group: 'layout',
    agentAccess: 'write-gated',
    tier: { min }
  }
}

function rolodexMark(
  kind: ChatRolodexKind,
  label: string,
  def: ChatRolodexSize,
  description: string
): SettingMetadata {
  return {
    key: `chat.rolodex.marks.${kind}` as SettingMetadata['key'],
    label: `Rolodex: ${label}`,
    valueType: 'string',
    default: def,
    description,
    group: 'chat',
    agentAccess: 'write-gated',
    enum: [...CHAT_ROLODEX_SIZES]
  }
}

export const SETTINGS_METADATA: readonly SettingMetadata[] = [
  {
    key: 'startup.reopenLastProject',
    label: 'Reopen Spaces on Launch',
    valueType: 'boolean',
    default: true,
    description: 'Bring back the spaces that were open when Kleron quit. Off starts at the Hub.',
    group: 'general',
    agentAccess: 'write-gated'
  },

  {
    key: 'onboarding.completed',
    label: 'Setup Wizard',
    valueType: 'boolean',
    default: false,
    description: 'Re-run the first-launch wizard to set up agents and preferences again.',
    group: 'general',
    agentAccess: 'read'
  },
  {
    key: 'onboarding.tourShown',
    label: 'Replay Feature Tour',
    valueType: 'boolean',
    default: false,
    description: "Replay the guided tour of Kleron's panels. Needs an open project.",
    group: 'general',
    agentAccess: 'write-gated'
  },

  {
    key: 'experience.mode',
    label: 'Experience Mode',
    valueType: 'string',
    default: 'unset',
    description:
      'Lite, Nimble or Advanced: the defaults for which features are on. Settings you change keep your value.',
    group: 'general',
    agentAccess: 'write-gated',
    enum: ['unset', 'lite', 'nimble', 'advanced'],
    tier: 'ungated', // the mode itself, not a feature it layers
    hidden: true
  },

  {
    key: 'general.skipDeleteConfirm',
    label: 'Skip Delete Confirmation',
    valueType: 'boolean',
    default: false,
    description: 'Delete files immediately, without a confirmation dialog.',
    group: 'files',
    agentAccess: 'read'
  },
  {
    key: 'general.confirmBeforeCheckout',
    label: 'Confirm Before Checkout',
    valueType: 'boolean',
    default: true,
    description:
      'Warn before switching branches when the working directory has uncommitted changes.',
    group: 'files',
    agentAccess: 'read'
  },
  {
    key: 'general.minimalTopMenu',
    label: 'Minimal Top Menu',
    valueType: 'boolean',
    default: false,
    description:
      'Always collapse the File, Edit and View menus into one dropdown, whatever the window width.',
    group: 'general',
    agentAccess: 'write-gated'
  },

  {
    key: 'diagnostics.mode',
    label: 'Diagnostic Logging',
    valueType: 'string',
    default: 'auto',
    description:
      'Write a local diagnostics log. Auto is on in dev builds and off in packaged ones. Restart to apply.',
    group: 'general',
    agentAccess: 'read',
    enum: ['auto', 'on', 'off'],
    uiControl: 'select'
  },
  {
    key: 'diagnostics.consoleTee',
    label: 'Mirror Console Output to the Log',
    valueType: 'boolean',
    default: true,
    description:
      'Copy console output into the diagnostics log. Needs diagnostics on. Restart to apply.',
    group: 'general',
    agentAccess: 'read'
  },

  {
    key: 'bugReport.repo',
    label: 'Bug Report Repository',
    valueType: 'string',
    default: 'thoughtreactordm/kleron',
    description: 'GitHub repository (owner/repo) where bug reports are filed.',
    group: 'general',
    agentAccess: 'read',
    tier: 'ungated' // target repository slug for bug reports across all experience modes
  },
  {
    key: 'bugReport.localRepoPath',
    label: 'Local Kleron Repository Path',
    valueType: 'string',
    default: '',
    description:
      'Local Kleron git checkout for read-only bug diagnosis and isolated fix worktrees instead of cloning a fork.',
    group: 'general',
    agentAccess: 'read',
    tier: { values: { lite: '', nimble: '' } } // Advanced-only local checkout path; Lite/Nimble default to empty
  },
  {
    key: 'bugReport.showToastAction',
    label: 'Show Report Action on Error Toasts',
    valueType: 'boolean',
    default: true,
    description: 'Attach a Report button to unexpected error notifications.',
    group: 'general',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },

  {
    key: 'editor.fontFamily',
    label: 'Font Family',
    valueType: 'string',
    default: 'Menlo, Courier New, monospace',
    description: 'Font stack for the code editor.',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.fontSize',
    label: 'Font Size',
    valueType: 'number',
    default: 14,
    description: 'Editor font size in pixels.',
    group: 'editor',
    agentAccess: 'write-gated',
    min: 8,
    max: 32,
    step: 1,
    unit: 'px'
  },
  {
    key: 'editor.syntaxPalette',
    label: 'Syntax Palette',
    valueType: 'string',
    default: 'ember',
    description: 'Curated syntax colour palette, shared by the editor and inline code previews.',
    group: 'editor',
    agentAccess: 'write-gated',
    enum: ['ember', 'kiln', 'frost', 'signal']
  },
  {
    key: 'editor.diffLayout',
    label: 'Diff Layout',
    valueType: 'string',
    default: 'inline',
    description: 'How new diff tabs open: inline or side by side. Each tab can still be toggled.',
    group: 'editor',
    agentAccess: 'write-gated',
    enum: ['inline', 'sideBySide']
  },
  {
    key: 'editor.reviewExternalChanges',
    label: 'Review Outside Changes',
    valueType: 'boolean',
    default: true,
    description:
      'When an agent or another program changes an open file, show a diff you can keep or revert.',
    group: 'editor',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of the Editor panel (panels.enabled.editor)
  },
  {
    key: 'editor.wordWrap',
    label: 'Word Wrap',
    valueType: 'string',
    default: 'off',
    description: 'How lines wrap in the editor.',
    group: 'editor',
    agentAccess: 'write-gated',
    enum: ['off', 'on']
  },
  {
    key: 'editor.lineNumbers',
    label: 'Line Numbers',
    valueType: 'string',
    default: 'on',
    description: 'Line number display mode.',
    group: 'editor',
    agentAccess: 'write-gated',
    enum: ['on', 'off', 'relative']
  },
  {
    key: 'editor.tabSize',
    label: 'Tab Size',
    valueType: 'number',
    default: 2,
    description: 'Number of spaces per tab stop.',
    group: 'editor',
    agentAccess: 'write-gated',
    min: 1,
    max: 8,
    step: 1,
    unit: 'spaces'
  },
  {
    key: 'editor.insertSpaces',
    label: 'Insert Spaces',
    valueType: 'boolean',
    default: true,
    description: 'Insert spaces instead of a tab character when pressing Tab.',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.fontLigatures',
    label: 'Font Ligatures',
    valueType: 'boolean',
    default: false,
    description: 'Enable ligatures for fonts that support them, e.g. Fira Code or JetBrains Mono.',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.renderWhitespace',
    label: 'Render Whitespace',
    valueType: 'string',
    default: 'none',
    description: 'When to render whitespace characters.',
    group: 'editor',
    agentAccess: 'write-gated',
    enum: ['none', 'trailing', 'all']
  },
  {
    key: 'editor.cursorBlinking',
    label: 'Cursor Blinking',
    valueType: 'string',
    default: 'blink',
    description: 'Whether the cursor blinks or stays solid.',
    group: 'editor',
    agentAccess: 'write-gated',
    enum: ['blink', 'solid']
  },
  {
    key: 'editor.guides.indentation',
    label: 'Indentation Guides',
    valueType: 'boolean',
    default: true,
    description: 'Show indentation guides.',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.guides.indentationColors',
    label: 'Colorized Indentation Guides',
    valueType: 'boolean',
    default: false,
    description: 'Colour indentation guides by nesting level.',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.folding',
    label: 'Code Folding',
    valueType: 'boolean',
    default: true,
    description: 'Enable code folding.',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.formatOnSave',
    label: 'Format on Save',
    valueType: 'boolean',
    default: false,
    description: 'Auto-format files on save (requires language formatter).',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.formatOnPaste',
    label: 'Format on Paste',
    valueType: 'boolean',
    default: false,
    description: 'Auto-format content when pasting into the editor.',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.formatter',
    label: 'Formatter',
    valueType: 'string',
    default: 'prettier',
    description: 'Formatter engine: Prettier, or Biome (faster, experimental).',
    group: 'editor',
    agentAccess: 'read',
    enum: ['prettier', 'biome']
  },
  {
    key: 'editor.autoSave',
    label: 'Auto Save',
    valueType: 'string',
    default: 'off',
    description: 'When to auto-save dirty files.',
    group: 'editor',
    agentAccess: 'write-gated',
    enum: ['off', 'afterDelay', 'onFocusChange']
  },
  {
    key: 'editor.autoSaveDelay',
    label: 'Auto Save Delay',
    valueType: 'number',
    default: 1000,
    description: 'Delay in ms before auto-save triggers (when afterDelay).',
    group: 'editor',
    agentAccess: 'write-gated',
    min: 100,
    max: 60000,
    step: 100,
    unit: 'ms',
    uiControl: 'input'
  },
  {
    key: 'editor.externalCommand',
    label: 'External Editor Command',
    valueType: 'string',
    default: '',
    description:
      'Command that opens files in an external editor, e.g. "code". Blank uses the system default app.',
    group: 'editor',
    agentAccess: 'read'
  },
  {
    key: 'editor.externalArgs',
    label: 'External Editor Arguments',
    valueType: 'string',
    default: '-g {file}:{line}',
    description:
      'Argument template for opening a file at a specific line. Use {file} for the file path and {line} for the line number.',
    group: 'editor',
    agentAccess: 'read'
  },
  {
    key: 'editor.renderLineHighlight',
    label: 'Current Line Highlight',
    valueType: 'string',
    default: 'line',
    description: 'How the line containing the cursor is highlighted.',
    group: 'editor',
    agentAccess: 'write-gated',
    enum: ['none', 'gutter', 'line', 'all']
  },
  {
    key: 'editor.lineHeight',
    label: 'Line Height',
    valueType: 'number',
    default: 0,
    description:
      'Line height: below 8 is a multiplier, 8 or more is pixels. 0 uses 1.5× the font size.',
    group: 'editor',
    agentAccess: 'write-gated',
    min: 0,
    max: 80,
    step: 1,
    uiControl: 'input'
  },
  {
    key: 'editor.scrollBeyondLastLine',
    label: 'Scroll Beyond Last Line',
    valueType: 'boolean',
    default: true,
    description: 'Allow scrolling past the last line of the file.',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.autoClosingPairs',
    label: 'Auto Closing Pairs',
    valueType: 'boolean',
    default: true,
    description: 'Automatically insert the closing bracket or quote as you type.',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.matchBrackets',
    label: 'Match Brackets',
    valueType: 'boolean',
    default: true,
    description: 'Highlight the bracket matching the one at the cursor.',
    group: 'editor',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.padding.top',
    label: 'Padding Top',
    valueType: 'number',
    default: 0,
    description: 'Padding above the first line, in pixels.',
    group: 'editor',
    agentAccess: 'write-gated',
    min: 0,
    max: 100,
    step: 1,
    unit: 'px'
  },
  {
    key: 'editor.padding.bottom',
    label: 'Padding Bottom',
    valueType: 'number',
    default: 0,
    description: 'Padding below the last line, in pixels.',
    group: 'editor',
    agentAccess: 'write-gated',
    min: 0,
    max: 100,
    step: 1,
    unit: 'px'
  },
  {
    key: 'editor.quickSuggestions',
    label: 'Quick Suggestions',
    valueType: 'boolean',
    default: true,
    description: 'Show autocomplete suggestions automatically while typing.',
    group: 'languageServers',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.suggestOnTriggerCharacters',
    label: 'Suggest on Trigger Characters',
    valueType: 'boolean',
    default: true,
    description: 'Show suggestions when typing trigger characters such as ".".',
    group: 'languageServers',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.acceptSuggestionOnEnter',
    label: 'Accept Suggestion on Enter',
    valueType: 'boolean',
    default: true,
    description: 'Whether Enter accepts the selected suggestion instead of inserting a newline.',
    group: 'languageServers',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.tabCompletion',
    label: 'Tab Completion',
    valueType: 'boolean',
    default: false,
    description: 'Whether the Tab key accepts the selected suggestion instead of indenting.',
    group: 'languageServers',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.wordBasedSuggestions',
    label: 'Word Based Suggestions',
    valueType: 'boolean',
    default: true,
    description: 'Offer completions drawn from words already in the document.',
    group: 'languageServers',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.hover.enabled',
    label: 'Hover Tooltips',
    valueType: 'boolean',
    default: true,
    description: 'Show hover tooltips with type information and documentation.',
    group: 'languageServers',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of the Editor panel (panels.enabled.editor)
  },
  {
    key: 'editor.hover.delay',
    label: 'Hover Delay',
    valueType: 'number',
    default: 300,
    description: 'Delay in milliseconds before the hover tooltip appears.',
    group: 'languageServers',
    agentAccess: 'write-gated',
    min: 0,
    max: 2000,
    step: 50,
    unit: 'ms'
  },

  {
    key: 'editor.lsp.enabled',
    label: 'Language Servers',
    valueType: 'boolean',
    default: true,
    description:
      'Run language servers for supported files: completions, problems, hover docs and go-to-definition.',
    group: 'languageServers',
    agentAccess: 'write-gated',
    tier: 'ungated' // LSP only attaches inside the Editor panel, which is already gated
  },
  {
    key: 'editor.lsp.diagnostics',
    label: 'Problems',
    valueType: 'boolean',
    default: true,
    description: 'Underline errors and warnings reported by the language server.',
    group: 'languageServers',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.lsp.completions',
    label: 'Server Completions',
    valueType: 'boolean',
    default: true,
    description: 'Include language-server suggestions in the completion popup.',
    group: 'languageServers',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.lsp.hover',
    label: 'Server Hover Documentation',
    valueType: 'boolean',
    default: true,
    description:
      'Ask the language server for type information when hovering a symbol. Needs Hover Tooltips on.',
    group: 'languageServers',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.lsp.clickToDefinition',
    label: 'Click to Definition',
    valueType: 'boolean',
    default: true,
    description: 'Ctrl-click (Cmd-click on macOS) a symbol to jump to its definition.',
    group: 'languageServers',
    agentAccess: 'write-gated'
  },
  {
    key: 'editor.lsp.syncDelay',
    label: 'Sync Delay',
    valueType: 'number',
    default: 250,
    description:
      'Milliseconds after you stop typing before an edit is sent to the language server.',
    group: 'languageServers',
    agentAccess: 'write-gated',
    min: 0,
    max: 2000,
    step: 50,
    unit: 'ms'
  },
  {
    key: 'editor.lsp.disabled',
    label: 'Servers',
    valueType: 'string[]',
    default: [],
    description:
      'Language servers you switched off, by id. Managed from the Language Servers list.',
    group: 'languageServers',
    agentAccess: 'write-gated'
  },

  {
    key: 'terminal.fontFamily',
    label: 'Font Family',
    valueType: 'string',
    default: 'Menlo, Courier New, monospace',
    description: 'Font stack for the terminal (separate from editor).',
    group: 'terminal',
    agentAccess: 'write-gated'
  },
  {
    key: 'terminal.fontSize',
    label: 'Font Size',
    valueType: 'number',
    default: 14,
    description: 'Terminal font size in pixels.',
    group: 'terminal',
    agentAccess: 'write-gated',
    min: 8,
    max: 24,
    step: 1,
    unit: 'px'
  },
  {
    key: 'terminal.defaultShell',
    label: 'Default Shell',
    valueType: 'string',
    default: 'auto',
    description: 'Shell used for new terminals. Auto detects the platform default.',
    group: 'terminal',
    agentAccess: 'read',
    enum: ['auto', 'pwsh', 'powershell', 'zsh', 'bash', 'fish', 'sh']
  },
  {
    key: 'terminal.cursorBlink',
    label: 'Cursor Blink',
    valueType: 'boolean',
    default: true,
    description: 'Blink the terminal cursor.',
    group: 'terminal',
    agentAccess: 'write-gated'
  },
  {
    key: 'terminal.cursorStyle',
    label: 'Cursor Style',
    valueType: 'string',
    default: 'block',
    description: 'Terminal cursor shape.',
    group: 'terminal',
    agentAccess: 'write-gated',
    enum: ['block', 'underline', 'bar']
  },
  {
    key: 'terminal.scrollback',
    label: 'Scrollback',
    valueType: 'number',
    default: 5000,
    description: 'Maximum number of lines in the terminal scrollback buffer.',
    group: 'terminal',
    agentAccess: 'write-gated',
    min: 100,
    max: 100000,
    step: 100,
    uiControl: 'input'
  },
  {
    key: 'terminal.copyOnSelect',
    label: 'Copy on Select',
    valueType: 'boolean',
    default: false,
    description: 'Automatically copy selected text to clipboard.',
    group: 'terminal',
    agentAccess: 'write-gated'
  },
  {
    key: 'terminal.rightClickPaste',
    label: 'Right-Click Paste',
    valueType: 'boolean',
    default: false,
    description:
      'Paste on right-click instead of opening the terminal menu. Shift+right-click still opens it.',
    group: 'terminal',
    agentAccess: 'write-gated'
  },
  {
    key: 'terminal.shiftEnterNewline',
    label: 'Shift+Enter Newline',
    valueType: 'boolean',
    default: true,
    description:
      'Send Shift+Enter as a newline escape sequence (for Claude Code and similar CLI apps).',
    group: 'terminal',
    agentAccess: 'write-gated'
  },
  {
    key: 'terminal.padding',
    label: 'Padding',
    valueType: 'number',
    default: 4,
    description: 'Padding in pixels around the terminal content.',
    group: 'terminal',
    agentAccess: 'write-gated',
    min: 0,
    max: 32,
    step: 4,
    unit: 'px'
  },
  {
    key: 'terminal.gpuAcceleration',
    label: 'GPU Rendering',
    valueType: 'boolean',
    default: false,
    description:
      'Draw the terminal with WebGL for faster scrolling. Falls back if WebGL is unavailable.',
    group: 'terminal',
    agentAccess: 'write-gated'
  },
  {
    key: 'terminal.defaultCwd',
    label: 'Default Directory',
    valueType: 'string',
    default: 'activeRepo',
    description: 'Where new terminals open: the active repo or the PM root.',
    group: 'terminal',
    agentAccess: 'write-gated',
    enum: ['activeRepo', 'pmRoot']
  },

  {
    key: 'appearance.colorMode',
    label: 'Color Mode',
    valueType: 'string',
    default: 'dark',
    description: 'Light, dark, or follow the operating system. Every theme has both.',
    group: 'appearance',
    agentAccess: 'write-gated',
    enum: ['system', 'light', 'dark']
  },
  {
    key: 'theme.colorSource',
    label: 'Color Source',
    valueType: 'string',
    default: 'kleron',
    description:
      'Use Kleron colors, or sync the desktop palette from Noctalia, matugen, KDE or Omarchy on Linux.',
    group: 'appearance',
    agentAccess: 'write-gated',
    enum: [...THEME_COLOR_SOURCES],
    tier: 'ungated' // appearance preference available in every experience mode
  },
  {
    key: 'theme.systemAccent',
    label: 'Use System Accent Color',
    valueType: 'boolean',
    default: false,
    description:
      'Take the primary color from your operating system accent color, and follow it when it changes.',
    group: 'appearance',
    agentAccess: 'write-gated',
    tier: 'ungated' // appearance preference available in every experience mode
  },
  {
    key: 'theme.name',
    label: 'Theme',
    valueType: 'string',
    default: DEFAULT_THEME_ID,
    description:
      'The built-in theme that colors the app. The editor and terminal take their background from it.',
    group: 'appearance',
    agentAccess: 'write-gated',
    enum: BUILT_IN_THEMES.map((theme) => theme.id)
  },
  {
    key: 'theme.activeCustomId',
    label: 'Custom theme',
    valueType: 'string',
    nullable: true,
    default: null,
    description: 'Active custom theme file ID, or null when using a built-in theme.',
    group: 'appearance',
    agentAccess: 'write-gated',
    tier: 'ungated' // appearance preference available in every experience mode
  },
  {
    key: 'theme.darkSurface',
    label: 'Dark Surfaces',
    valueType: 'string',
    default: 'default',
    description:
      'How deep backgrounds sit in dark mode: the theme default, dim (one step deeper) or OLED true black.',
    group: 'appearance',
    agentAccess: 'write-gated',
    enum: [...DARK_SURFACES]
  },
  {
    key: 'theme.overrides',
    label: 'Theme Overrides',
    valueType: 'record',
    default: {},
    description:
      'Override individual theme tokens: colors, surfaces, text, fonts, radius and motion.',
    group: 'appearance',
    agentAccess: 'write-gated'
  },
  {
    key: 'theme.customCssEnabled',
    label: 'Enable Custom CSS',
    valueType: 'boolean',
    default: false,
    description:
      'Apply custom CSS overrides after the active theme and Polish. Toggle off anytime without deleting your CSS.',
    group: 'appearance',
    tier: 'ungated', // appearance preference available in every experience mode
    agentAccess: 'write-gated'
  },
  {
    key: 'theme.customCss',
    label: 'Custom CSS',
    valueType: 'string',
    default: '',
    description:
      'Custom CSS applied after theme tokens and Polish when enabled, synced with your active portable theme on save.',
    group: 'appearance',
    tier: 'ungated', // sub-setting of theme.customCssEnabled
    agentAccess: 'write-gated'
  },
  {
    key: 'appearance.terminalAnsiPalette',
    label: 'ANSI Palette',
    valueType: 'string',
    enum: ['default', 'solarized', 'oneDark', 'dracula'],
    default: 'default',
    description: 'Curated ANSI color palette for the terminal.',
    group: 'terminal',
    agentAccess: 'write-gated'
  },
  {
    key: 'appearance.uiScale',
    label: 'UI Scale',
    valueType: 'number',
    default: 1.0,
    description: 'UI zoom level.',
    group: 'appearance',
    agentAccess: 'write-gated',
    enum: UI_SCALE_STEPS.map(String)
  },
  {
    key: 'appearance.polish.depth',
    label: 'Depth',
    valueType: 'boolean',
    default: false,
    description: 'Soft surface shadows, grounded press settle, and recessed input fields.',
    group: 'appearance',
    tier: 'ungated', // appearance preference available in every experience mode
    agentAccess: 'write-gated'
  },
  {
    key: 'appearance.polish.sheen',
    label: 'Sheen',
    valueType: 'boolean',
    default: false,
    description: 'Hue-matched lit top edges, subtle tonal control shading, and a soft focus halo.',
    group: 'appearance',
    tier: 'ungated', // appearance preference available in every experience mode
    agentAccess: 'write-gated'
  },
  {
    key: 'appearance.polish.glass',
    label: 'Glass',
    valueType: 'boolean',
    default: false,
    description: 'Frosted popovers, menus, and dialogs, with a translucent window behind panels.',
    group: 'appearance',
    tier: 'ungated', // appearance preference available in every experience mode
    agentAccess: 'write-gated'
  },
  {
    key: 'appearance.polish.glassCanvas',
    label: 'Glass Window Transparency',
    valueType: 'boolean',
    default: true,
    description: 'Make the window canvas behind panels translucent when Glass is enabled.',
    group: 'appearance',
    tier: 'ungated', // sub-setting of appearance.polish.glass
    agentAccess: 'write-gated'
  },
  {
    key: 'appearance.polish.glassCanvasOpacity',
    label: 'Window Canvas Opacity',
    valueType: 'number',
    default: 70,
    min: 0,
    max: 100,
    step: 5,
    unit: '%',
    description: 'Opacity of the themed canvas tint over the translucent window background.',
    group: 'appearance',
    tier: 'ungated', // sub-setting of appearance.polish.glass
    agentAccess: 'write-gated'
  },
  {
    key: 'appearance.hubBackdrop',
    label: 'Hub Backdrop',
    valueType: 'string',
    default: 'halftone',
    enum: [...HUB_BACKDROP_STYLES],
    description:
      'Background branding behind the Hub: shimmering hex halftone, static watermarks, or off.',
    group: 'appearance',
    tier: 'ungated', // appearance preference available in every experience mode
    agentAccess: 'write-gated'
  },
  {
    key: 'explorer.hideIgnoredFiles',
    label: 'Hide Ignored Files',
    valueType: 'boolean',
    default: false,
    description: 'Hide git-ignored files and folders in the Explorer. Off shows them dimmed.',
    group: 'files',
    agentAccess: 'write-gated'
  },
  {
    key: 'explorer.search.maxResults',
    label: 'Search Result Limit',
    valueType: 'number',
    default: 2000,
    description: 'Most matches a workspace search returns before it stops.',
    group: 'files',
    agentAccess: 'write-gated',
    min: 100,
    max: 100000,
    step: 100,
    uiControl: 'input',
    tier: 'ungated' // sub-setting of the Explorer panel
  },
  {
    key: 'explorer.deleteUndoSeconds',
    label: 'Delete Undo Window',
    valueType: 'number',
    default: 8,
    description:
      'How long the Undo toast stays after an Explorer delete. Afterwards the items go to the OS trash.',
    group: 'files',
    agentAccess: 'read',
    min: 3,
    max: 60,
    step: 1,
    unit: 's',
    tier: 'ungated' // sub-setting of the Explorer panel
  },

  {
    key: 'preview.captureScreenshots',
    label: 'Capture Screenshots',
    valueType: 'boolean',
    default: false,
    description: 'Automatically capture element screenshots during inspection.',
    group: 'preview',
    agentAccess: 'write-gated'
  },
  {
    key: 'preview.autoStartOnProjectOpen',
    label: 'Auto-Start on Project Open',
    valueType: 'boolean',
    default: false,
    description: 'Automatically start the Browser dev server when a project is opened.',
    group: 'preview',
    agentAccess: 'read'
  },
  {
    key: 'preview.defaultCwd',
    label: 'Target Folder',
    valueType: 'string',
    default: 'activeRepo',
    description: 'Which folder the Browser dev server runs in: the active repo or the PM root.',
    group: 'preview',
    agentAccess: 'write-gated',
    enum: ['activeRepo', 'pmRoot']
  },
  {
    key: 'preview.defaultZoom',
    label: 'Default Zoom',
    valueType: 'number',
    default: 1,
    description:
      'Page zoom new Browser sessions start at (1 = 100%). Change it live from the Browser toolbar.',
    group: 'preview',
    agentAccess: 'write-gated',
    min: 0.25,
    max: 5,
    uiControl: 'select'
  },
  {
    key: 'browser.insightsDefaultDock',
    label: 'Insights Default Dock',
    valueType: 'string',
    default: 'bottom',
    description: 'Where Insights docks inside the Browser panel by default: bottom or right.',
    group: 'preview',
    agentAccess: 'write-gated',
    enum: ['bottom', 'right'],
    tier: 'ungated' // sub-setting of the Browser panel
  },
  {
    key: 'browser.maxWarmTabs',
    label: 'Max Warm Tabs',
    valueType: 'number',
    default: 4,
    description: 'Maximum live Browser tabs kept warm in memory before inactive tabs hibernate.',
    group: 'preview',
    agentAccess: 'write-gated',
    min: 1,
    max: 8,
    step: 1,
    tier: 'ungated' // sub-setting of the Browser panel
  },
  {
    key: 'browser.disableCache',
    label: 'Disable Cache',
    valueType: 'boolean',
    default: false,
    description:
      'Bypass the HTTP cache on every Browser tab via CDP without clearing the shared app cache.',
    group: 'preview',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of the Browser panel
  },
  {
    key: 'browser.microRecordingFps',
    label: 'Micro-Recording Frame Rate',
    valueType: 'number',
    default: 10,
    description:
      'Capture rate (Hz) for Browser viewport and region micro-recordings (10 or 15 fps).',
    group: 'preview',
    agentAccess: 'write-gated',
    enum: ['10', '15'],
    uiControl: 'segmented',
    tier: 'ungated' // sub-setting of the Browser panel
  },
  {
    key: 'browser.microRecordingMaxSeconds',
    label: 'Micro-Recording Max Duration',
    valueType: 'number',
    default: 10,
    description:
      'Maximum capture length in seconds (3–15) before a Browser micro-recording stops automatically.',
    group: 'preview',
    agentAccess: 'write-gated',
    min: 3,
    max: 15,
    step: 1,
    tier: 'ungated' // sub-setting of the Browser panel
  },

  {
    key: 'contextCards.maxPinned',
    label: 'Max Pinned Context Cards',
    valueType: 'number',
    default: 5,
    description:
      'Most context cards pinned to a conversation at once. Adding one past the limit drops the oldest.',
    group: 'chat',
    agentAccess: 'write-gated',
    min: 1,
    max: 20,
    step: 1
  },
  {
    key: 'contextCards.autoDismissOnSend',
    label: 'Dismiss Context Cards on Send',
    valueType: 'boolean',
    default: true,
    description: 'Clear the context cards after you send a message.',
    group: 'chat',
    agentAccess: 'write-gated'
  },

  {
    key: 'media.waveformResolution',
    label: 'Waveform Detail',
    valueType: 'number',
    default: 96,
    description:
      'Number of bars drawn in the Media panel audio waveform — higher is more detailed but heavier to render.',
    group: 'files',
    agentAccess: 'write-gated',
    min: 24,
    max: 256,
    step: 1,
    unit: 'bars'
  },
  {
    key: 'media.defaultPlaybackSpeed',
    label: 'Default Playback Speed',
    valueType: 'number',
    default: 1,
    description: 'Playback speed audio and video start at in the Media panel.',
    group: 'files',
    agentAccess: 'write-gated',
    min: 0.5,
    max: 2,
    step: 0.25,
    unit: '×'
  },

  {
    key: 'git.history.scope',
    label: 'History Scope',
    valueType: 'string',
    default: 'all',
    description:
      'Which refs the History panel graph walks: every ref, local branches and tags, or only the checked-out branch.',
    group: 'files',
    agentAccess: 'write-gated',
    enum: ['all', 'local', 'current'],
    uiControl: 'select'
  },
  {
    key: 'git.history.maxCommits',
    label: 'History Commit Limit',
    valueType: 'number',
    default: 500,
    description: 'Most commits the History panel loads, newest first.',
    group: 'files',
    agentAccess: 'write-gated',
    min: 50,
    max: 5000,
    step: 50
  },

  {
    key: 'shortcuts',
    label: 'Keyboard Shortcuts',
    valueType: 'record',
    default: {},
    description: 'User shortcut overrides keyed by action ID.',
    group: 'shortcuts',
    agentAccess: 'read'
  },

  // Also toggled in place (the logo, the column's own button, the Spaces menu and its shortcuts);
  // Settings → Layout lists them so search finds them.
  {
    key: 'hub.columnExpanded',
    label: 'Spaces Column Expanded',
    valueType: 'boolean',
    default: true,
    description: 'In the Hub, show the Spaces column at full width. Off folds it to the strip.',
    group: 'layout',
    agentAccess: 'write-gated',
    tier: 'ungated' // The Hub ships in every mode.
  },
  {
    key: 'hub.rightColumnExpanded',
    label: 'Right Column Expanded',
    valueType: 'boolean',
    default: true,
    description:
      'In the Hub, show the right column (Needs you and Familiar). Off collapses it to Familiar’s glyph.',
    group: 'layout',
    agentAccess: 'write-gated',
    tier: 'ungated' // The Hub ships in every mode.
  },
  {
    key: 'hub.stripOpen',
    label: 'Spaces Strip Open',
    valueType: 'boolean',
    default: false,
    description:
      'Keep the Spaces strip open beside a space’s panels. The logo and the Toggle Spaces Strip shortcut open and close it too.',
    group: 'layout',
    agentAccess: 'write-gated',
    tier: 'ungated' // The Hub ships in every mode.
  },
  {
    key: 'hub.warmSpaces',
    label: 'Spaces Kept Ready',
    valueType: 'number',
    default: 3,
    description:
      'How many spaces keep their panels ready for instant switching. Each uses about 60 MB of memory.',
    group: 'layout',
    agentAccess: 'write-gated',
    min: 1,
    max: 8,
    step: 1,
    tier: { values: { lite: 2 } } // Each warm grid costs ~63 MB of renderer memory.
  },

  {
    key: 'layout.activePreset',
    label: 'Layout Preset',
    valueType: 'string',
    default: 'Orchestration',
    description:
      'The layout preset Chat Mode opens with. Switching presets in the header updates it.',
    group: 'layout',
    agentAccess: 'write-gated'
  },
  {
    key: 'layout.defaultMode',
    label: 'Default Mode',
    valueType: 'string',
    default: 'chat',
    description: "The mode Kleron opens in before you've picked one: Chat Mode or Editor Mode.",
    group: 'layout',
    agentAccess: 'write-gated',
    enum: ['chat', 'editor']
  },
  {
    key: 'layout.customLayouts',
    label: 'Custom Layouts (Chat Mode)',
    valueType: 'record',
    default: {},
    description: 'User-saved custom layout snapshots keyed by name (Chat Mode).',
    group: 'layout',
    agentAccess: 'read',
    hidden: true
  },
  {
    key: 'layout.editorCustomLayouts',
    label: 'Custom Layouts (Editor Mode)',
    valueType: 'record',
    default: {},
    description: 'User-saved custom layout snapshots keyed by name (Editor Mode).',
    group: 'layout',
    agentAccess: 'read',
    hidden: true
  },
  {
    key: 'layout.popoutBounds',
    label: 'Popout Window Bounds',
    valueType: 'record',
    default: {},
    description: 'Saved popout window positions and sizes keyed by panel ID.',
    group: 'layout',
    agentAccess: 'read',
    hidden: true
  },
  {
    key: 'layout.allowEditorMode',
    label: 'Allow Editor Mode',
    valueType: 'boolean',
    default: true,
    description:
      'Offer Editor Mode in the header toggle, command and shortcut. Off keeps Chat Mode only.',
    group: 'layout',
    agentAccess: 'write-gated',
    tier: { min: 'nimble' }
  },
  {
    key: 'workspace.chatToEditKeepChat',
    label: 'Keep Chat Open in Editor Mode',
    valueType: 'boolean',
    default: false,
    description:
      'Switching to Editor Mode keeps the chat you were in open as a panel beside the editor.',
    group: 'layout',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of layout.allowEditorMode
  },
  {
    key: 'workspace.editToChatFocusLatest',
    label: 'Return to the Latest Chat',
    valueType: 'boolean',
    default: true,
    description:
      'Switching back to Chat Mode shows the chat with a live turn, else the one you used last, in the chat zone.',
    group: 'layout',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of layout.allowEditorMode
  },
  {
    key: 'layout.edgeAutoHide',
    label: 'Auto-hide Edge Panels',
    valueType: 'boolean',
    default: false,
    description: 'New edge panel groups start collapsed and open on hover.',
    group: 'layout',
    agentAccess: 'write-gated'
  },

  panelEnabled('editor', 'Editor', 'nimble'),
  panelEnabled('terminal', 'Terminal', 'nimble'),
  panelEnabled('git', 'Git', 'nimble'),
  panelEnabled('preview', 'Browser', 'nimble'),
  panelEnabled('agents', 'Agents', 'nimble'),
  panelEnabled('insights', 'Insights', 'nimble'),
  panelEnabled('media', 'Media', 'lite'),
  panelEnabled('wellbeing', 'Wellbeing', 'lite'),
  panelEnabled('widget', 'Widget', 'advanced'),

  {
    key: 'workspaces.enabled',
    label: 'Multi-Folder Workspaces',
    valueType: 'boolean',
    default: true,
    description: 'Allow workspaces that span several folders. Off keeps one folder per project.',
    group: 'general',
    agentAccess: 'write-gated',
    tier: { min: 'advanced' }
  },

  {
    key: 'chat.defaultModel',
    label: 'Fallback Agent',
    valueType: 'string',
    default: 'claude-sonnet',
    description: "The agent new chats use when none was picked or the picked one isn't available.",
    group: 'chat',
    agentAccess: 'write-gated'
  },
  {
    key: 'chat.defaultCwd',
    label: 'Default Directory',
    valueType: 'string',
    default: 'activeRepo',
    description: 'Where new chats run: the active repo or the PM root. Pinned per conversation.',
    group: 'chat',
    agentAccess: 'write-gated',
    enum: ['activeRepo', 'pmRoot']
  },
  {
    key: 'chat.autoTitleRemote',
    label: 'Name Chats Without Ollama',
    valueType: 'boolean',
    default: true,
    description:
      "Without a local model, the chat's own cheapest model names chats that start as pins only.",
    tier: 'ungated', // a background helper; the chat itself is in every mode
    group: 'chat',
    agentAccess: 'read'
  },
  {
    key: 'chat.hud.providerUsage',
    label: 'Show Plan Usage',
    valueType: 'boolean',
    default: true,
    description:
      "Show the active provider's session usage as a bar next to the context bar. Click it for details.",
    group: 'chat',
    agentAccess: 'write-gated'
  },
  {
    key: 'chat.hud.bottomBarUsage',
    label: 'Plan Usage in Bottom Bar',
    valueType: 'boolean',
    default: true,
    description:
      'Show plan usage for your signed-in agent accounts in the bottom bar, checked every 30 minutes.',
    group: 'chat',
    agentAccess: 'write-gated',
    tier: { values: { lite: false } } // background polling and a busier bar are Nimble+ density
  },
  {
    key: 'chat.compaction.driftWarningCount',
    label: 'Context Drift Warning',
    valueType: 'number',
    default: 3,
    description:
      'After this many context compactions in one chat, the usage bar suggests continuing in a fresh chat.',
    group: 'chat',
    agentAccess: 'write-gated',
    min: 1,
    max: 20,
    step: 1,
    tier: 'ungated' // HUD display threshold: compaction visibility is on in every mode.
  },
  {
    key: 'chat.compaction.httpEnabled',
    label: 'Compact HTTP & Ollama Chats',
    valueType: 'boolean',
    default: true,
    description:
      'As an Ollama or HTTP gateway chat fills up, shorten old tool output and fold old turns into a summary.',
    group: 'chat',
    agentAccess: 'write-gated',
    tier: { min: 'lite' } // Keeps long local chats working; no setup, useful in every mode.
  },
  {
    key: 'chat.compaction.httpTriggerRatio',
    label: 'HTTP & Ollama Compaction Threshold',
    valueType: 'number',
    default: 0.78,
    description:
      'How full the context window gets (0.5 = half) before old turns fold into a summary.',
    group: 'chat',
    agentAccess: 'write-gated',
    min: 0.5,
    max: 0.95,
    step: 0.01,
    tier: 'ungated' // sub-setting of chat.compaction.httpEnabled
  },
  {
    key: 'chat.compaction.httpKeepToolTurns',
    label: 'Recent Tool Rounds Kept',
    valueType: 'number',
    default: 4,
    description:
      'How many of the latest tool rounds keep their full output when older tool output is shortened.',
    group: 'chat',
    agentAccess: 'write-gated',
    min: 1,
    max: 20,
    step: 1,
    tier: 'ungated' // sub-setting of chat.compaction.httpEnabled
  },
  {
    key: 'usage.readLogin.claude',
    label: 'Check Plan Usage',
    valueType: 'boolean',
    default: true,
    description:
      'Show your Claude plan limits from `claude auth status`, `claude -p /usage` and the plan name in `.claude.json`.',
    group: 'providers',
    agentAccess: 'read',
    item: 'claude',
    tier: 'ungated' // privacy control: every mode must be able to turn it off
  },
  {
    key: 'usage.readLogin.codex',
    label: 'Check Plan Usage',
    valueType: 'boolean',
    default: true,
    description:
      "Let Kleron run `codex login status` and read Codex's session logs to show your plan limits.",
    group: 'providers',
    agentAccess: 'read',
    item: 'openai',
    tier: 'ungated' // privacy control: every mode must be able to turn it off
  },
  {
    key: 'usage.readLogin.antigravity',
    label: 'Check Plan Usage',
    valueType: 'boolean',
    default: true,
    description:
      'On a Google sign-in, let Kleron run `agy usage --json` to show your Antigravity plan limits.',
    group: 'providers',
    agentAccess: 'read',
    item: 'antigravity',
    tier: 'ungated' // privacy control: every mode must be able to turn it off
  },
  {
    key: 'chat.maxConversations',
    label: 'Max Conversations',
    valueType: 'number',
    default: 50,
    description:
      'Most conversations kept per space. Past this, the oldest unpinned ones are deleted.',
    group: 'chat',
    agentAccess: 'read',
    min: 5,
    max: 500,
    step: 5
  },
  {
    key: 'chat.messageWindowSize',
    label: 'Message Window Size',
    valueType: 'number',
    default: 50,
    description:
      'How many recent messages load when a chat opens. Older ones sit behind "Show earlier messages".',
    group: 'chat',
    agentAccess: 'write-gated',
    min: 10,
    max: 500,
    step: 10
  },
  {
    key: 'chat.handoff.enabled',
    label: 'Mid-Chat Agent Handoff',
    valueType: 'boolean',
    default: true,
    description: 'Automatically carry conversation context when switching agents mid-chat.',
    group: 'chat',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'chat.handoff.mode',
    label: 'Handoff Context Mode',
    valueType: 'string',
    default: 'auto',
    description:
      'How context is carried on switch: auto sends verbatim under budget and summarizes above it.',
    group: 'chat',
    agentAccess: 'write-gated',
    enum: ['auto', 'verbatim', 'summary'],
    tier: { values: { lite: 'auto' } }
  },
  {
    key: 'chat.handoff.verbatimTokenBudget',
    label: 'Verbatim Token Budget',
    valueType: 'number',
    default: 40000,
    description:
      'Max estimated tokens to inject verbatim before switching to a summarized brief and recent tail.',
    group: 'chat',
    agentAccess: 'write-gated',
    min: 4000,
    max: 200000,
    step: 2000,
    unit: 'tokens',
    tier: 'ungated' // sub-setting of chat.handoff.enabled
  },
  {
    key: 'chat.handoff.keepRecentTurns',
    label: 'Recent Turns Kept Verbatim',
    valueType: 'number',
    default: 4,
    description: 'Number of most recent turns kept verbatim when a handoff is summarized.',
    group: 'chat',
    agentAccess: 'write-gated',
    min: 0,
    max: 20,
    step: 1,
    tier: 'ungated' // sub-setting of chat.handoff.enabled
  },
  {
    key: 'chat.claudeStreamInput',
    label: 'Persistent Claude Session',
    valueType: 'boolean',
    default: true,
    description:
      'Send prompts to Claude Code over one persistent session instead of one run per message.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'claude'
  },
  {
    key: 'chat.claudeStreamReplies',
    label: 'Stream Replies',
    valueType: 'boolean',
    default: true,
    description:
      "Show Claude's reply as it is written instead of block by block. Needs Persistent Claude Session.",
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'claude',
    tier: 'ungated' // sub-setting of chat.claudeStreamInput
  },
  {
    key: 'chat.claudeSessionIdleTimeoutMinutes',
    label: 'Idle Timeout (minutes)',
    valueType: 'number',
    default: 30,
    description: 'Minutes of inactivity before an idle chat session is ended.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'claude',
    min: 1,
    max: 480,
    step: 1,
    unit: 'min'
  },
  {
    key: 'chat.permissionMode',
    label: 'Default Permission Mode',
    valueType: 'string',
    default: 'default',
    description:
      'The permission mode new chats start in: Default asks per tool, Auto runs tools, Plan plans first.',
    group: 'chat',
    agentAccess: 'read',
    enum: ['default', 'auto', 'plan']
  },
  {
    key: 'chat.lastComposerSelection',
    label: 'New Chats Start With',
    valueType: 'record',
    default: { agentId: '', effort: '' },
    description:
      'The agent and effort new chats open with. Updates whenever you change them in the composer.',
    group: 'chat',
    agentAccess: 'read'
  },
  {
    key: 'chat.verbosityMode',
    label: 'Chat Verbosity',
    valueType: 'string',
    default: 'default',
    description: 'How much tool activity and agent thinking appears in the chat transcript.',
    group: 'chat',
    agentAccess: 'write-gated',
    enum: [...CHAT_VERBOSITY_MODES]
  },
  {
    key: 'chat.density',
    label: 'Chat Density',
    valueType: 'string',
    default: 'cozy',
    description:
      'Vertical spacing between messages and transcript blocks, and the line height of message text.',
    group: 'chat',
    agentAccess: 'write-gated',
    enum: [...CHAT_DENSITIES]
  },
  {
    key: 'chat.queue.autoSend',
    label: 'Auto-Send Queued Messages',
    valueType: 'boolean',
    default: true,
    description: 'Send messages queued during a turn automatically when the turn finishes.',
    group: 'chat',
    agentAccess: 'write-gated'
  },
  {
    key: 'chat.autoContinue.enabled',
    label: 'Continue Cut-Off Turns',
    valueType: 'boolean',
    default: false,
    description:
      "Carry on by itself when an agent's process dies mid-turn. Uses quota with nobody there. Chats have their own switch.",
    group: 'chat',
    // It spends the user's quota, so an agent can't turn it on.
    agentAccess: 'read',
    tier: { min: 'nimble' }
  },
  {
    key: 'chat.retry.keepAnswers',
    label: 'Keep Earlier Answers on Retry',
    valueType: 'boolean',
    default: true,
    description:
      'Keep the answer that a retry replaces, with arrows on the reply to go back to it. Off, a retry deletes it.',
    group: 'chat',
    agentAccess: 'write-gated',
    tier: 'ungated' // Retry is in every mode, and losing an answer suits none of them
  },
  {
    key: 'chat.subagents.expandByDefault',
    label: 'Expand Subagents by Default',
    valueType: 'boolean',
    default: false,
    description: 'Open subagent cards expanded, showing their prompt, activity and result.',
    group: 'chat',
    agentAccess: 'write-gated'
  },
  {
    key: 'chat.tools.autoExpandMode',
    label: 'Tool Call Expansion',
    valueType: 'string',
    default: 'active-only',
    description: 'Whether tool-call cards expand while running, stay collapsed, or stay expanded.',
    group: 'chat',
    agentAccess: 'write-gated',
    enum: ['active-only', 'always', 'never'],
    uiControl: 'select'
  },
  {
    key: 'chat.tools.maxVisibleCalls',
    label: 'Max Visible Tool Calls',
    valueType: 'number',
    default: 4,
    description:
      'Tool calls shown per round before the rest fold behind "Show all". Kleron tool calls always show.',
    group: 'chat',
    agentAccess: 'write-gated',
    min: 1,
    max: 20,
    step: 1
  },
  {
    key: 'chat.rolodex.enabled',
    label: 'Chat Rolodex',
    valueType: 'boolean',
    default: true,
    description:
      'Show a strip of dots on the right edge of each chat. Hover to preview a mark, click to jump to it.',
    group: 'chat',
    agentAccess: 'write-gated',
    tier: { min: 'lite' } // a navigation aid with no setup, useful in every mode
  },
  rolodexMark('user', 'Your Messages', 'medium', 'Mark each message you send.'),
  rolodexMark('reply', 'Agent Replies', 'small', 'Mark the start of each agent reply.'),
  rolodexMark(
    'tools',
    'Tool Rounds',
    'off',
    'Mark each round of tool calls and file edits inside a reply.'
  ),
  rolodexMark('error', 'Errors', 'large', 'Mark agent errors and failed tool calls.'),
  rolodexMark('plan', 'Plans', 'medium', 'Mark plan cards.'),
  rolodexMark('question', 'Questions', 'medium', 'Mark questions the agent asks you to answer.'),
  rolodexMark('diff', 'Changes', 'small', 'Mark end-of-turn change summaries.'),
  rolodexMark('artifact', 'Artifacts', 'small', 'Mark artifact cards.'),
  rolodexMark('image', 'Images', 'off', 'Mark screenshots and images the agent shows.'),
  {
    key: 'chat.allowMultipleChats',
    label: 'Allow Multiple Open Chats',
    valueType: 'boolean',
    default: true,
    description: 'Allow several chats open side by side. Off keeps one open chat.',
    group: 'chat',
    agentAccess: 'write-gated',
    tier: { min: 'nimble' }
  },
  {
    key: 'chat.showGroupIconOnTabs',
    label: 'Show Group Icon on Tabs',
    valueType: 'boolean',
    default: true,
    description:
      "Display a chat group's icon and subtle color tint on open chat tabs from that group.",
    group: 'chat',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'chat.showSpinOffActions',
    label: 'Show Spin-Off Actions',
    valueType: 'boolean',
    default: true,
    description: 'Offer "Spin off side chat" on replies, tool results, errors and code blocks.',
    group: 'chat',
    agentAccess: 'write-gated',
    // Extra per-element chrome; Lite keeps the message row minimal.
    tier: { min: 'nimble' }
  },
  {
    key: 'chat.showRewindAction',
    label: 'Show Rewind Action',
    valueType: 'boolean',
    default: true,
    description:
      'Offer "Rewind to here" on your messages. It removes that message and all after it.',
    group: 'chat',
    agentAccess: 'write-gated',
    // It deletes messages for good, which Lite's one simple chat can do without.
    tier: { min: 'nimble' }
  },
  {
    key: 'chat.allowFafo',
    label: 'Allow FAFO',
    valueType: 'boolean',
    default: true,
    description:
      'Offer FAFO, which runs an agent directly in your checkout. Off runs every chat in a worktree.',
    group: 'chat',
    agentAccess: 'read',
    tier: { min: 'nimble' }
  },
  {
    key: 'chat.showEffortPicker',
    label: 'Show Effort Picker',
    valueType: 'boolean',
    default: true,
    description:
      'Show the reasoning effort picker in the composer. Hidden, chats use the effort ceiling.',
    group: 'chat',
    agentAccess: 'write-gated',
    tier: { min: 'nimble' }
  },
  {
    key: 'chat.effortCeiling',
    label: 'Effort Ceiling',
    valueType: 'string',
    default: 'unlimited',
    description: 'The highest reasoning effort any chat, card kickoff or task may use.',
    group: 'chat',
    agentAccess: 'write-gated',
    enum: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode', 'unlimited'],
    tier: { values: { lite: 'medium' } }
  },
  {
    key: 'chat.allowAutoPermission',
    label: 'Allow Auto Permission Mode',
    valueType: 'boolean',
    default: true,
    description: 'Offer the Auto permission mode, where the agent runs tools without asking.',
    group: 'chat',
    agentAccess: 'read',
    tier: { min: 'nimble' }
  },

  {
    key: 'artifacts.enabled',
    label: 'Artifacts',
    valueType: 'boolean',
    default: true,
    description:
      'Let agents publish HTML, SVG, Markdown and Mermaid documents to the Artifact panel.',
    group: 'artifacts',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'artifacts.networkAllowlist',
    label: 'Network Allowlist',
    valueType: 'string[]',
    default: [...DEFAULT_ARTIFACT_NETWORK_ALLOWLIST],
    description:
      'Hosts an HTML artifact may load scripts, styles and fonts from. Everything else is blocked.',
    group: 'artifacts',
    agentAccess: 'read'
  },
  {
    key: 'artifacts.refineExecutor',
    label: 'Refine Artifacts With',
    valueType: 'string',
    default: 'local-agent',
    description:
      'Where the artifact Refine action runs. The Refine dialog remembers your last choice.',
    group: 'artifacts',
    agentAccess: 'read'
  },
  {
    key: 'artifacts.refineAgent',
    label: 'Refine Model',
    valueType: 'string',
    default: '',
    description: "The model Refine uses. Blank uses the executor's own default.",
    group: 'artifacts',
    agentAccess: 'write-gated'
  },
  {
    key: 'artifacts.codexCloudEnvId',
    label: 'Codex Cloud Environment ID',
    valueType: 'string',
    default: '',
    description:
      'Codex cloud environment ID that Refine passes as `--env`. Required to refine on Codex cloud.',
    group: 'artifacts',
    agentAccess: 'read'
  },

  {
    key: 'chat.speech.enabled',
    label: 'Enable Voice',
    valueType: 'boolean',
    default: false,
    description: 'Master switch for voice input and output in chat.',
    group: 'voice',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'chat.speech.tts.enabled',
    label: 'Read Messages Aloud',
    valueType: 'boolean',
    default: false,
    description: 'Show a Speak control on assistant messages to read them aloud.',
    group: 'voice',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of chat.speech.enabled
  },
  {
    key: 'chat.speech.tts.provider',
    label: 'Voice Engine',
    valueType: 'string',
    default: 'piper',
    description: 'Piper is bundled and offline. System uses your OS voices, which vary in quality.',
    group: 'voice',
    agentAccess: 'write-gated',
    enum: ['system', 'piper'],
    uiControl: 'select'
  },
  {
    key: 'chat.speech.tts.voice',
    label: 'Speaking Voice',
    valueType: 'string',
    default: '',
    description: 'Selected voice id (provider-native). Empty uses the provider default.',
    group: 'voice',
    agentAccess: 'write-gated'
  },
  {
    key: 'chat.speech.tts.rate',
    label: 'Speaking Rate',
    valueType: 'number',
    default: 1.0,
    description: 'Speech playback rate (0.5 = slower, 2.0 = faster).',
    group: 'voice',
    agentAccess: 'write-gated',
    min: 0.5,
    max: 2,
    step: 0.05,
    unit: '×'
  },
  {
    key: 'chat.speech.stt.enabled',
    label: 'Dictate Prompts',
    valueType: 'boolean',
    default: false,
    description:
      'Show a mic button for dictating prompts. Transcripts are inserted for review, never sent.',
    group: 'voice',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of chat.speech.enabled
  },
  {
    key: 'chat.speech.stt.provider',
    label: 'Recognition Engine',
    valueType: 'string',
    default: 'whisper',
    description:
      'Whisper runs offline and downloads a model on first use. System may use a network service.',
    group: 'voice',
    agentAccess: 'write-gated',
    enum: ['system', 'whisper'],
    uiControl: 'select'
  },
  {
    key: 'chat.speech.stt.language',
    label: 'Spoken Language',
    valueType: 'string',
    default: 'auto',
    description: "Spoken language for transcription — 'auto' to detect, or a code like 'en'.",
    group: 'voice',
    agentAccess: 'write-gated'
  },
  {
    key: 'chat.speech.stt.model',
    label: 'Whisper Model',
    valueType: 'string',
    default: 'base',
    description:
      'Larger Whisper models are more accurate but slower and bigger to download (78 to 488 MB).',
    group: 'voice',
    agentAccess: 'write-gated',
    enum: ['tiny', 'tiny.en', 'base', 'base.en', 'small', 'small.en']
  },
  {
    key: 'chat.speech.stt.binaryPath',
    label: 'Custom whisper-cli Path',
    valueType: 'string',
    default: '',
    description: 'Path to a custom whisper-cli binary. Empty uses the bundled one.',
    group: 'voice',
    agentAccess: 'read'
  },
  {
    key: 'chat.speech.stt.modelPath',
    label: 'Custom Whisper Model Path',
    valueType: 'string',
    default: '',
    description:
      'Path to a custom GGML model file. Empty downloads and manages the selected model automatically.',
    group: 'voice',
    agentAccess: 'read'
  },

  {
    key: 'dependencies.gatingEnabled',
    label: 'Disable Options for Missing Tools',
    valueType: 'boolean',
    default: true,
    description:
      "Disable agent and speech options whose CLI or binary isn't detected. Off enables everything.",
    group: 'general',
    agentAccess: 'read'
  },

  {
    key: 'agents.mcp.enabled',
    label: 'Agent Bridge (MCP)',
    valueType: 'boolean',
    default: true,
    description:
      "Attach Kleron's MCP server to agent sessions for questions, task lists, delegates and app tools.",
    group: 'bridge',
    agentAccess: 'read',
    tier: { min: 'lite' }
  },
  {
    key: 'agents.mcp.interactionTimeoutMinutes',
    label: 'Interaction Timeout (minutes)',
    valueType: 'number',
    default: 30,
    min: 1,
    max: 240,
    step: 1,
    unit: 'min',
    description:
      'Minutes a blocking agent question (kleron_ask_user, plan approval) waits for a user response before failing.',
    group: 'bridge',
    agentAccess: 'read'
  },
  {
    key: 'agents.mcp.interactionAckSeconds',
    label: 'Tool-Call Hold (seconds)',
    valueType: 'number',
    default: 45,
    min: 5,
    max: 55,
    step: 5,
    unit: 's',
    description:
      "Seconds a question holds the agent's tool call open. Keep it below the CLIs' 60s limit.",
    group: 'bridge',
    agentAccess: 'read'
  },
  {
    key: 'agents.mcp.strictClaudeConfig',
    label: 'Strict MCP Config',
    valueType: 'boolean',
    default: false,
    description:
      "Load only Kleron's MCP server in Claude sessions, ignoring your user and project MCP configs.",
    group: 'providers',
    agentAccess: 'read',
    item: 'claude'
  },
  {
    key: 'agents.planFlow.enabled',
    label: 'Plan Mode for Non-Claude Agents',
    valueType: 'boolean',
    default: true,
    description:
      'Plan mode for Codex and similar agents: read-only planning, then a plan-approval card.',
    group: 'providers',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'agents.showBackgroundTasks',
    label: 'Show Background Tasks',
    valueType: 'boolean',
    default: true,
    description:
      "Show an agent's in-flight background tasks and sub-agents on its Agents panel run card.",
    group: 'providers',
    agentAccess: 'write-gated'
  },
  {
    key: 'agents.memoryLimit',
    label: 'Agent Memory Limit',
    valueType: 'string',
    default: 'auto',
    enum: AGENT_MEMORY_LIMIT_VALUES,
    description:
      'Memory cap per agent CLI session on Linux (systemd scope). Auto uses 25% of RAM; Off disables containment.',
    group: 'providers',
    agentAccess: 'read',
    tier: 'ungated' // safety containment on Linux; applies across all modes
  },
  {
    key: 'agents.tableColumns',
    label: 'Agents Table Columns',
    valueType: 'record',
    default: {},
    description:
      'Which values get their own column in the Agents table. Set from its Columns menu.',
    group: 'providers',
    agentAccess: 'read',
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
      'Sampling temperature for the local agent loop (Ollama, OpenRouter, Vercel AI Gateway).',
    group: 'ollama',
    agentAccess: 'write-gated'
  },
  {
    key: 'agents.delegator.enabled',
    label: 'Enable Delegator',
    valueType: 'boolean',
    default: false,
    description:
      'Offer kleron_delegate tools so agents can delegate subtasks to any model or let Smart Routing pick one.',
    group: 'delegation',
    agentAccess: 'read',
    tier: { min: 'advanced' }
  },
  {
    key: 'agents.delegator.defaultDelegate',
    label: 'Default Delegate Model',
    valueType: 'string',
    default: '',
    description:
      'Fallback model used when a kleron_delegate call omits one and Smart Routing is off, e.g. claude:haiku.',
    group: 'delegation',
    agentAccess: 'write-gated'
  },
  {
    key: 'agents.delegator.assertiveness',
    label: 'Orchestrator Steer Strength',
    valueType: 'string',
    default: 'insist',
    description:
      'How firmly orchestrators (Claude, Antigravity, Kiro) are steered to delegates. Force disables Claude subagents.',
    group: 'delegation',
    agentAccess: 'read',
    enum: ['suggest', 'encourage', 'insist', 'force'],
    uiControl: 'select'
  },
  {
    key: 'agents.delegator.playbookWikiDoc',
    label: 'Delegation Playbook Wiki Doc',
    valueType: 'string',
    default: '',
    description:
      'Optional project wiki doc (e.g. "delegation-playbook") orchestrators are told to read before delegating.',
    group: 'delegation',
    agentAccess: 'write-gated'
  },
  {
    key: 'agents.delegator.allowBash',
    label: 'Allow Shell Commands',
    valueType: 'boolean',
    default: false,
    description: 'Let delegates run allowlisted shell commands. Off refuses every command.',
    group: 'delegation',
    agentAccess: 'read'
  },
  {
    key: 'agents.delegator.commandAllowlist',
    label: 'Allowed Shell Commands',
    valueType: 'string[]',
    default: [...DEFAULT_DELEGATE_COMMAND_ALLOWLIST],
    description:
      'Shell commands a delegate may run, matched as a prefix. Hard denials still apply.',
    group: 'delegation',
    agentAccess: 'read'
  },
  {
    key: 'agents.delegator.timeoutMinutes',
    label: 'Job Time Limit (minutes)',
    valueType: 'number',
    default: 30,
    min: 1,
    max: 240,
    step: 1,
    unit: 'min',
    description: 'The longest one delegate job may run. A shorter timeout on the call still wins.',
    group: 'delegation',
    agentAccess: 'read'
  },
  {
    key: 'agents.delegator.idleTimeoutSeconds',
    label: 'Idle Timeout (seconds)',
    valueType: 'number',
    default: 300,
    min: 0,
    max: 3600,
    step: 30,
    unit: 's',
    description:
      'Stop a delegate that shows no activity for this long. 0 turns the idle check off.',
    group: 'delegation',
    agentAccess: 'read'
  },
  {
    key: 'agents.delegator.maxIterations',
    label: 'Tool Round Limit',
    valueType: 'number',
    default: 10,
    min: 1,
    max: 50,
    step: 1,
    description: 'Tool-call rounds an HTTP delegate may take before it must give a final answer.',
    group: 'delegation',
    agentAccess: 'read'
  },
  {
    key: 'agents.delegator.onStop',
    label: 'When a Chat Is Stopped',
    valueType: 'string',
    default: 'cancel-all',
    description:
      "What Stop, Clear and Retry do to a chat's delegates. Switching models or compacting never stops them.",
    group: 'delegation',
    agentAccess: 'write-gated',
    enum: [...DELEGATE_STOP_POLICIES],
    uiControl: 'select',
    tier: 'ungated' // sub-setting of agents.delegator.enabled
  },
  {
    key: 'agents.delegator.router.enabled',
    label: 'Smart Routing',
    valueType: 'boolean',
    default: false,
    description:
      'When a delegate call omits the model, profile the task and pick one from the tier ladder.',
    group: 'routing',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of agents.delegator.enabled
  },
  {
    key: 'agents.delegator.router.profiles',
    label: 'Routing Profiles',
    valueType: 'record',
    default: defaultRoutingProfiles(),
    description:
      'Named routing profiles: a tier ladder of delegate models plus threshold and escalation rules.',
    group: 'routing',
    agentAccess: 'read'
  },
  {
    key: 'agents.delegator.router.activeProfile',
    label: 'Default Routing Profile',
    valueType: 'string',
    default: DEFAULT_ROUTING_PROFILE_ID,
    description: "The routing profile a kleron_delegate call uses when it doesn't name one.",
    group: 'routing',
    agentAccess: 'write-gated'
  },
  {
    key: 'agents.delegator.router.sessionBudgetUsd',
    label: 'Session Budget (USD)',
    valueType: 'number',
    default: 0,
    min: 0,
    step: 0.5,
    description:
      'Past this delegate spend (USD) in one chat, routing picks only local or cheap models. 0 = no limit.',
    group: 'delegation',
    agentAccess: 'read'
  },
  {
    key: 'agents.delegator.router.dailyBudgetUsd',
    label: 'Daily Budget (USD)',
    valueType: 'number',
    default: 0,
    min: 0,
    step: 0.5,
    description:
      'Past this delegate spend (USD) today, routing picks only local or cheap models. 0 = no limit.',
    group: 'delegation',
    agentAccess: 'read'
  },
  {
    key: 'agents.delegator.router.exposePreviewTool',
    label: 'Route Preview Tool',
    valueType: 'boolean',
    default: false,
    description:
      'Give agents kleron_delegate_route, which shows the model routing would pick without running it.',
    group: 'delegation',
    agentAccess: 'write-gated'
  },
  {
    key: 'agents.preview.control',
    label: 'Let Agents Drive the Browser',
    valueType: 'boolean',
    default: true,
    description:
      'Let agents navigate, reload and read the live Browser. Each session asks for approval first.',
    group: 'bridge',
    agentAccess: 'read',
    tier: { min: 'advanced' }
  },
  {
    key: 'agents.preview.allowEvaluate',
    label: 'Allow Browser Evaluate',
    valueType: 'boolean',
    default: false,
    description: 'Let agents run JavaScript in the Browser, after a separate per-session approval.',
    group: 'bridge',
    agentAccess: 'read'
  },
  {
    key: 'agents.preview.allowInput',
    label: 'Allow Browser Input',
    valueType: 'boolean',
    default: false,
    description:
      'Let agents click, type and scroll in the Browser, after a separate per-session approval.',
    group: 'bridge',
    agentAccess: 'read'
  },
  {
    key: 'agents.mcp.alwaysAllow',
    label: 'Always-Allowed Tools',
    valueType: 'string[]',
    default: [],
    description:
      'Kleron tools you chose to always allow from a permission prompt. Remove one to be asked again.',
    group: 'bridge',
    agentAccess: 'read'
  },
  {
    key: 'chat.codexMultiTurn',
    label: 'Resume Sessions (Codex, Cursor)',
    valueType: 'boolean',
    default: true,
    description:
      'Resume Cursor sessions to keep context between messages. Off runs each fresh. Codex always resumes.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'openai'
  },
  {
    key: 'chat.codexSandbox',
    label: 'Sandbox Codex Chats',
    valueType: 'boolean',
    default: false,
    description:
      'Run Codex chats in its workspace-write sandbox: project-only edits, no network for commands. Git commits still work.',
    group: 'providers',
    agentAccess: 'read',
    item: 'openai',
    tier: 'ungated' // safety control: every mode must be able to turn it on
  },
  {
    key: 'chat.cursorSandbox',
    label: 'Sandbox Cursor Chats',
    valueType: 'boolean',
    default: false,
    description:
      "Not supported yet: Cursor needs --force for Kleron's tools, and --force turns its sandbox off.",
    group: 'providers',
    agentAccess: 'read',
    item: 'cursor',
    tier: 'ungated', // safety control: every mode must be able to turn it on
    // Retired from the UI and the spawn: kept so stored values still load.
    hidden: true
  },

  {
    key: 'kanban.enabled',
    label: 'Kanban Board',
    valueType: 'boolean',
    default: true,
    description: 'Enable the .kleron/ kanban board and its kleron_kanban_* agent tools.',
    group: 'kanban',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'kanban.autoInitBoard',
    label: 'Auto-Initialize Board',
    valueType: 'boolean',
    default: false,
    description:
      'Create the board when a project without one opens. Off creates it on the first card write.',
    group: 'kanban',
    agentAccess: 'write-gated'
  },
  {
    key: 'kanban.showTriageSection',
    label: 'Show Triage Section',
    valueType: 'boolean',
    default: true,
    description: 'Show cards with the triage status in a collapsible section above the board.',
    group: 'kanban',
    agentAccess: 'write-gated'
  },
  {
    key: 'kanban.confirmCardDelete',
    label: 'Confirm Card Delete',
    valueType: 'boolean',
    default: true,
    description: 'Show a confirmation dialog before deleting a kanban card.',
    group: 'kanban',
    agentAccess: 'read'
  },
  {
    key: 'kanban.autoDoneOnMerge',
    label: 'Auto-Done on Merge',
    valueType: 'boolean',
    default: true,
    description:
      'When a worktree bound to a card is merged, move that card to the "done" column automatically.',
    group: 'kanban',
    agentAccess: 'write-gated'
  },
  {
    key: 'kanban.moveToInProgressOnKickoff',
    label: 'Move to In-Progress on Kickoff',
    valueType: 'boolean',
    default: true,
    description:
      'Move a card to the "in-progress" column automatically when its agent is kicked off.',
    group: 'kanban',
    agentAccess: 'write-gated'
  },
  {
    key: 'kanban.cardProperties',
    label: 'Card Properties',
    valueType: 'record',
    default: { ...DEFAULT_KANBAN_CARD_PROPERTIES },
    description: 'Choose which metadata properties appear on each board card.',
    group: 'kanban',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of kanban.enabled
  },
  {
    key: 'kanban.hiddenColumns',
    label: 'Hidden Columns',
    valueType: 'string[]',
    default: [],
    description:
      'Column IDs hidden from the board view — toggled from the Kanban toolbar Columns menu, not edited here.',
    group: 'kanban',
    agentAccess: 'read',
    hidden: true,
    tier: 'ungated' // sub-setting of kanban.enabled
  },
  {
    key: 'kanban.collapsedColumns',
    label: 'Collapsed Columns',
    valueType: 'string[]',
    default: [],
    description:
      'Column IDs collapsed to slim vertical rails on the board — toggled directly on each column.',
    group: 'kanban',
    agentAccess: 'read',
    hidden: true,
    tier: 'ungated' // sub-setting of kanban.enabled
  },
  {
    key: 'kanban.boardGroupBy',
    label: 'Board Grouping',
    valueType: 'string',
    default: 'none',
    description: 'Group cards inside each board column by workstream, or show a flat list.',
    group: 'kanban',
    agentAccess: 'write-gated',
    enum: ['none', 'workstream'],
    tier: 'ungated' // sub-setting of kanban.enabled
  },
  {
    key: 'kanban.listGroupBy',
    label: 'List Grouping',
    valueType: 'string',
    default: 'status',
    description: 'Group cards in the Kanban List view by status or by workstream.',
    group: 'kanban',
    agentAccess: 'write-gated',
    enum: ['status', 'workstream'],
    tier: 'ungated' // sub-setting of kanban.enabled
  },
  {
    key: 'kanban.viewMode',
    label: 'View Mode',
    valueType: 'string',
    default: 'board',
    description: 'The active Kanban layout, board or list. Switched from the Kanban header.',
    group: 'kanban',
    agentAccess: 'read',
    hidden: true,
    enum: ['board', 'list'],
    tier: 'ungated' // sub-setting of kanban.enabled
  },
  {
    key: 'kanban.inspectorMode',
    label: 'Card Inspector Layout',
    valueType: 'string',
    default: 'bottom',
    description:
      'Open the card inspector as a bottom split below the board or push it full-canvas.',
    group: 'kanban',
    agentAccess: 'write-gated',
    enum: ['bottom', 'push'],
    tier: 'ungated' // sub-setting of kanban.enabled
  },
  {
    key: 'kanban.inspectorBottomSize',
    label: 'Inspector Bottom Split Size',
    valueType: 'number',
    default: 42,
    description:
      'Percentage height of the bottom card inspector pane. Set by dragging the splitter.',
    group: 'kanban',
    agentAccess: 'read',
    hidden: true,
    min: 20,
    max: 75,
    step: 1,
    unit: '%',
    tier: 'ungated' // sub-setting of kanban.enabled
  },
  {
    key: 'kanban.inspectorBodySplitSize',
    label: 'Inspector Body Split Size',
    valueType: 'number',
    default: 66,
    description:
      'Percentage width of the editorial pane inside the card inspector. Set by dragging the splitter.',
    group: 'kanban',
    agentAccess: 'read',
    hidden: true,
    min: 35,
    max: 80,
    step: 1,
    unit: '%',
    tier: 'ungated' // sub-setting of kanban.enabled
  },
  {
    key: 'kanban.suggestChecks',
    label: 'Suggest Checks',
    valueType: 'boolean',
    default: true,
    description:
      'Offer to set up .kleron/checks.json on the board when the project has typecheck, lint or test tooling.',
    group: 'kanban',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of kanban.enabled; checks stay opt-in through the banner.
  },
  {
    key: 'kanban.checksSuggestionDismissed',
    label: 'Dismissed Checks Suggestions',
    valueType: 'string[]',
    default: [],
    description:
      'Projects whose "Set up checks" banner was dismissed. Set from the board banner, not edited here.',
    group: 'kanban',
    agentAccess: 'read',
    hidden: true,
    tier: 'ungated' // sub-setting of kanban.suggestChecks
  },
  {
    key: 'kanban.blockShellChecks',
    label: 'Block Checks in Agent Shell',
    valueType: 'boolean',
    default: true,
    description:
      'Block configured project checks in the agent shell while working a card; targeted runs stay allowed.',
    group: 'kanban',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of kanban.enabled
  },
  {
    key: 'kanban.defaultBoardStorage',
    label: 'Default Board Storage',
    valueType: 'string',
    default: 'exclude',
    description:
      'How new boards are handled in git: local via .git/info/exclude (zero repo diff), .gitignore, or tracked.',
    group: 'kanban',
    agentAccess: 'read',
    enum: ['exclude', 'gitignore', 'tracked'],
    uiControl: 'select',
    tier: 'ungated' // sub-setting of kanban.enabled; available in Lite+.
  },
  {
    key: 'kanban.localBoardBannerDismissed',
    label: 'Dismissed Local Board Banners',
    valueType: 'string[]',
    default: [],
    description:
      'Projects whose "Keep this board local?" banner was dismissed. Set from the board banner, not edited here.',
    group: 'kanban',
    agentAccess: 'read',
    hidden: true,
    tier: 'ungated' // sub-setting of kanban.enabled
  },

  {
    key: 'prose.rails.navigator',
    label: 'Show Navigator',
    valueType: 'boolean',
    default: true,
    description:
      'Show the navigator rail beside the Prose editor: pinned folders, recent docs and loose tabs.',
    group: 'prose',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'prose.rails.toc',
    label: 'Show Prose Table of Contents',
    valueType: 'boolean',
    default: true,
    description: 'Show the table-of-contents rail beside the Prose editor.',
    group: 'prose',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'prose.openIn',
    label: 'Open Markdown In',
    valueType: 'string',
    default: 'prose',
    description:
      'Where markdown files outside your pinned folders and the wiki open. Pinned files always open in Prose.',
    group: 'prose',
    agentAccess: 'write-gated',
    enum: ['prose', 'editor'],
    tier: 'ungated' // a routing choice, the same in every mode; Prose itself is Lite
  },
  {
    key: 'prose.autosave',
    label: 'Autosave',
    valueType: 'boolean',
    default: true,
    description:
      'Save Prose docs after a typing pause, on blur and on tab switch. Off saves by hand.',
    group: 'prose',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'prose.autosaveDelayMs',
    label: 'Autosave Delay',
    valueType: 'number',
    default: 1000,
    description: 'Idle time in milliseconds before a Prose doc autosaves.',
    group: 'prose',
    agentAccess: 'write-gated',
    min: 250,
    max: 10000,
    step: 250,
    unit: 'ms',
    tier: 'ungated' // sub-setting of prose.autosave
  },
  {
    key: 'prose.navigator.showAssets',
    label: 'Show Assets Folders',
    valueType: 'boolean',
    default: false,
    description: 'List the assets/ folders that hold images pasted or dropped into Prose docs.',
    group: 'prose',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of prose.rails.navigator
  },
  {
    key: 'prose.ai.enabled',
    label: 'Inline AI Actions',
    valueType: 'boolean',
    default: true,
    description:
      'Offer Rewrite, Expand, Summarize and Continue in Prose docs, run as delegate jobs.',
    group: 'prose',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },

  {
    key: 'wiki.enabled',
    label: 'Wiki',
    valueType: 'boolean',
    default: true,
    description: 'Enable the .kleron/wiki/ vault and its kleron_wiki_* agent tools.',
    group: 'wiki',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'wiki.autoCreateVault',
    label: 'Auto-Create Vault',
    valueType: 'boolean',
    default: false,
    description:
      'Create .kleron/wiki/ when a project without one opens. Off creates it on the first doc write.',
    group: 'wiki',
    agentAccess: 'write-gated'
  },
  {
    key: 'wiki.kickoffLinkExpansionLimit',
    label: 'Kickoff Expansion Limit',
    valueType: 'number',
    default: 8192,
    description:
      'Most characters inlined from each linked wiki doc when a card is kicked off (32k total cap).',
    group: 'wiki',
    agentAccess: 'write-gated',
    min: 512,
    max: 65536,
    step: 512,
    unit: 'chars',
    uiControl: 'input'
  },
  {
    key: 'wiki.defaultMode',
    label: 'Default View Mode',
    valueType: 'string',
    default: 'read',
    description: 'Which view a wiki doc opens in: Read or Edit. Switchable from the wiki toolbar.',
    group: 'wiki',
    agentAccess: 'write-gated',
    enum: ['read', 'edit']
  },
  {
    key: 'wiki.showToc',
    label: 'Show Wiki Table of Contents',
    valueType: 'boolean',
    default: true,
    description: 'Show the table-of-contents rail alongside the wiki read view.',
    group: 'wiki',
    agentAccess: 'write-gated'
  },
  {
    key: 'wiki.showMeta',
    label: 'Show Metadata',
    valueType: 'boolean',
    default: false,
    description:
      'Show the frontmatter metadata rail (key/value properties) alongside the wiki read view.',
    group: 'wiki',
    agentAccess: 'write-gated'
  },
  {
    key: 'wiki.showBacklinks',
    label: 'Show Backlinks',
    valueType: 'boolean',
    default: true,
    description: 'Show the backlinks footer (docs/cards that link here) in the wiki read view.',
    group: 'wiki',
    agentAccess: 'write-gated'
  },

  {
    key: 'workstreams.enabled',
    label: 'Workstreams',
    valueType: 'boolean',
    default: false,
    description:
      'Group cards into workstreams, like epics, with stable tags such as WA-12. The List view can group cards by them.',
    group: 'kanban',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'workstreams.typeName',
    label: 'Type Name',
    valueType: 'string',
    default: 'Workstream',
    description:
      'The noun used for a workstream throughout the UI, e.g. Workstream, Phase, Epic or Track.',
    group: 'kanban',
    agentAccess: 'write-gated'
  },
  {
    key: 'workstreams.typeInitial',
    label: 'Tag Prefix',
    valueType: 'string',
    default: '',
    description:
      'Prefix for generated workstream tags. Leave blank to derive one from each project name.',
    group: 'kanban',
    agentAccess: 'write-gated'
  },
  {
    key: 'workstreams.numberingModel',
    label: 'Numbering Model',
    valueType: 'string',
    default: 'alpha',
    description:
      'How workstream tags are numbered: alpha (WA, WB), integer (W1, W2) or decimal (W2.4).',
    group: 'kanban',
    agentAccess: 'write-gated',
    enum: ['alpha', 'integer', 'decimal']
  },
  {
    key: 'workstreams.forceAssignment',
    label: 'Require Assignment',
    valueType: 'boolean',
    default: false,
    description:
      "Require every card to belong to a workstream. New cards prompt for one; agents can't skip it.",
    group: 'kanban',
    agentAccess: 'write-gated'
  },
  {
    key: 'workstreams.allowProjectOverride',
    label: 'Allow Project Override',
    valueType: 'boolean',
    default: true,
    description: 'Let a project override these defaults in .kleron/workstreams.json.',
    group: 'kanban',
    agentAccess: 'read'
  },
  {
    key: 'workstreams.streamsCollapsed',
    label: 'Collapsed List Groups',
    valueType: 'string[]',
    default: [],
    description: 'Collapsed group keys in the List view. Set from the group headers.',
    group: 'kanban',
    agentAccess: 'read',
    hidden: true
  },

  {
    key: 'trackers.enabled',
    label: 'External Trackers',
    valueType: 'boolean',
    default: true,
    description:
      'Pull Stories and issues from Jira, GitHub Issues, Linear, or URLs into Workstreams.',
    group: 'kanban',
    agentAccess: 'read',
    tier: { min: 'nimble' }
  },
  {
    key: 'trackers.jira.baseUrl',
    label: 'Jira Base URL',
    valueType: 'string',
    default: '',
    description:
      'Your Jira site URL, e.g. https://company.atlassian.net or a Server/Data Center host.',
    group: 'kanban',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of trackers.enabled
  },
  {
    key: 'trackers.jira.authMode',
    label: 'Jira Auth Mode',
    valueType: 'string',
    default: 'cloud',
    enum: ['cloud', 'pat'],
    uiControl: 'select',
    description:
      'Jira Cloud uses email + API token (REST v3); Server and Data Center use a Personal Access Token.',
    group: 'kanban',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of trackers.enabled
  },
  {
    key: 'trackers.jira.email',
    label: 'Jira Email',
    valueType: 'string',
    default: '',
    description:
      'Account email paired with your Jira Cloud API token (not used for Server/DC PATs).',
    group: 'kanban',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of trackers.enabled
  },
  {
    key: 'trackers.jira.token',
    label: 'Jira API Token',
    valueType: 'string',
    default: '',
    description:
      'Jira Cloud API token or Server/DC Personal Access Token. Stored encrypted via the OS keyring.',
    group: 'kanban',
    agentAccess: 'hidden',
    secret: true,
    tier: 'ungated' // sub-setting of trackers.enabled
  },
  {
    key: 'trackers.github.token',
    label: 'GitHub Token (Fallback)',
    valueType: 'string',
    default: '',
    description:
      'Optional GitHub PAT used when the gh CLI is unavailable or signed out. Stored encrypted.',
    group: 'kanban',
    agentAccess: 'hidden',
    secret: true,
    tier: 'ungated' // sub-setting of trackers.enabled
  },
  {
    key: 'trackers.linear.apiKey',
    label: 'Linear API Key',
    valueType: 'string',
    default: '',
    description:
      'Personal Linear API key for read-only GraphQL issue lookups. Stored encrypted via the OS keyring.',
    group: 'kanban',
    agentAccess: 'hidden',
    secret: true,
    tier: 'ungated' // sub-setting of trackers.enabled
  },

  {
    key: 'archive.wiki',
    label: 'Archive Deleted Docs',
    valueType: 'boolean',
    default: true,
    description: 'Move deleted wiki docs to .kleron/wiki/.arch/ instead of removing them.',
    group: 'wiki',
    agentAccess: 'read'
  },
  {
    key: 'archive.kanban',
    label: 'Archive Deleted Cards',
    valueType: 'boolean',
    default: true,
    description: 'Move deleted cards to .kleron/board/.arch/ instead of removing them.',
    group: 'kanban',
    agentAccess: 'read'
  },

  {
    key: 'models.favorites',
    label: 'Favorite Models',
    valueType: 'string[]',
    default: [],
    description: 'Starred models pinned to the top of the model picker Quick page.',
    group: 'providers',
    agentAccess: 'read',
    hidden: true,
    tier: 'ungated' // personal picker preference across all modes
  },
  {
    key: 'models.recent',
    label: 'Recent Models',
    valueType: 'string[]',
    default: [],
    description: 'Most recently selected models shown on the model picker Quick page, capped at 5.',
    group: 'providers',
    agentAccess: 'read',
    hidden: true,
    tier: 'ungated' // personal picker preference across all modes
  },
  {
    key: 'models.brandOrder',
    label: 'Brand Order',
    valueType: 'string[]',
    default: [],
    description: 'Custom display order of provider brands in the model picker rail.',
    group: 'providers',
    agentAccess: 'read',
    hidden: true,
    tier: 'ungated' // personal picker preference across all modes
  },
  {
    key: 'models.hiddenBrands',
    label: 'Hidden Brands',
    valueType: 'string[]',
    default: [],
    description: 'Provider brands hidden from the model picker rail and default search.',
    group: 'providers',
    agentAccess: 'read',
    hidden: true,
    tier: 'ungated' // personal picker preference across all modes
  },

  {
    key: 'ollama.enabled',
    label: 'Use local models (Ollama)',
    valueType: 'boolean',
    default: false,
    description:
      'Off: Kleron never contacts or starts Ollama. No startup checks, model lists or local pickers.',
    group: 'ollama',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'ollama.baseUrl',
    label: 'Server URL',
    valueType: 'string',
    default: 'http://localhost:11434',
    description: 'Where Kleron reaches the Ollama API.',
    group: 'ollama',
    agentAccess: 'read'
  },
  {
    key: 'ollama.model',
    label: 'Default Model',
    valueType: 'string',
    default: 'gemma3:4b',
    description:
      'Default Ollama model for helper features. A missing one falls back to an installed model.',
    group: 'ollama',
    agentAccess: 'write-gated'
  },
  {
    key: 'ollama.models',
    label: 'Model per feature',
    valueType: 'record',
    default: {},
    description:
      'The Ollama model each background feature runs on. A feature without one uses the starred default.',
    group: 'ollama',
    agentAccess: 'read'
  },
  {
    key: 'ollama.numCtx',
    label: 'Context Window',
    valueType: 'number',
    default: 16384,
    min: 2048,
    max: 131072,
    step: 1024,
    uiControl: 'input',
    description:
      "Context window (num_ctx) for the local agent loop. Ollama's 4096 default forgets earlier turns.",
    group: 'ollama',
    agentAccess: 'write-gated'
  },
  {
    key: 'ollama.delegateNumCtx',
    label: 'Delegate Context Window',
    valueType: 'number',
    default: 0,
    min: 0,
    max: 131072,
    step: 1024,
    description: 'Context (num_ctx) for delegate jobs. 0 = the same as Context Window.',
    group: 'ollama',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of ollama.numCtx
  },
  {
    key: 'ollama.keepAlive',
    label: 'Keep Alive',
    valueType: 'string',
    default: 'default',
    description:
      'How long Ollama keeps a model loaded after a request (keep_alive). Default leaves it to Ollama (5 minutes).',
    group: 'ollama',
    agentAccess: 'write-gated'
  },
  {
    key: 'ollama.diskBudgetMiB',
    label: 'Model Disk Budget',
    valueType: 'number',
    default: 0,
    min: 0,
    max: 10485760,
    step: 1024,
    unit: 'GB',
    description: 'Disk space models pulled in Kleron may use, in GB. 0 = no limit.',
    group: 'ollama',
    agentAccess: 'read', // a disk limit is the user's safeguard, so agents can't lift it
    tier: 'ungated' // sub-setting of ollama.enabled
  },
  {
    key: 'ollama.diskReserveMiB',
    label: 'Free Disk Space to Keep',
    valueType: 'number',
    default: 0,
    min: 0,
    max: 10485760,
    step: 1024,
    unit: 'GB',
    description:
      'Free space a pull must leave, in GB. 0 = 5 GB when a budget is set, else no limit.',
    group: 'ollama',
    agentAccess: 'read', // a disk limit is the user's safeguard, so agents can't lift it
    tier: 'ungated' // sub-setting of ollama.diskBudgetMiB
  },
  {
    key: 'ollama.evalAutoEvict',
    label: 'Remove Losing Models',
    valueType: 'boolean',
    default: false,
    description:
      'After an evaluation, delete the losing models you agreed to. Only ones Kleron pulled.',
    group: 'ollama',
    agentAccess: 'read', // it lets models be deleted, so only the user turns it on
    tier: 'ungated' // sub-setting of ollama.enabled
  },
  {
    key: 'ollama.evalBestBy',
    label: 'Best Model Means',
    valueType: 'string',
    default: 'speed',
    description:
      'Which correct model wins an evaluation: the fastest, the smallest, or a balance of both.',
    group: 'ollama',
    agentAccess: 'read', // it decides which models may be deleted, so only the user changes it
    enum: [...EVAL_BEST_BY],
    tier: 'ungated' // sub-setting of ollama.enabled
  },
  {
    key: 'ollama.hwfit.manualVramMiB',
    label: 'GPU Memory Override',
    valueType: 'number',
    default: 0,
    min: 0,
    max: 1048576,
    step: 1024,
    unit: 'GB',
    description: 'GPU memory to assume when checking which models fit, in GB. 0 = detect it.',
    group: 'ollama',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of ollama.enabled
  },
  {
    key: 'ollama.modelProfiles',
    label: 'Model Runtime Profiles',
    valueType: 'record',
    default: {},
    description:
      'Per-model Ollama runtime settings, keyed by model name. Edit them from Runtime… on each installed model.',
    group: 'ollama',
    agentAccess: 'read',
    hidden: true
  },
  {
    key: 'openrouter.apiKey',
    label: 'OpenRouter API Key',
    valueType: 'string',
    default: '',
    description:
      'OpenRouter API key. Stored encrypted via the OS keyring when available; never shown back in the UI.',
    group: 'providers',
    agentAccess: 'hidden',
    item: 'openrouter',
    secret: true
  },
  {
    key: 'anthropic.apiKey',
    label: 'Anthropic API Key',
    valueType: 'string',
    default: '',
    description:
      'Claude Console API key, used only by Familiar runs billed on API credits. Kept in the OS keyring.',
    group: 'providers',
    agentAccess: 'hidden',
    item: 'claude',
    secret: true
  },
  {
    key: 'openrouter.baseUrl',
    label: 'Base URL',
    valueType: 'string',
    default: 'https://openrouter.ai/api/v1',
    description: 'OpenRouter API base URL.',
    group: 'providers',
    agentAccess: 'read',
    item: 'openrouter'
  },
  {
    key: 'openrouter.referer',
    label: 'HTTP-Referer',
    valueType: 'string',
    default: '',
    description:
      'Optional HTTP-Referer sent with OpenRouter requests for app attribution (e.g. https://kleron.app).',
    group: 'providers',
    agentAccess: 'read',
    item: 'openrouter'
  },
  {
    key: 'openrouter.title',
    label: 'App Title',
    valueType: 'string',
    default: 'Kleron',
    description: 'Optional X-Title / app name sent with OpenRouter requests for app attribution.',
    group: 'providers',
    agentAccess: 'read',
    item: 'openrouter'
  },
  {
    key: 'vercelGateway.apiKey',
    label: 'Vercel AI Gateway API Key',
    valueType: 'string',
    default: '',
    description:
      'Vercel AI Gateway API key. Stored encrypted via the OS keyring when available; never shown back in the UI.',
    group: 'providers',
    agentAccess: 'hidden',
    item: 'vercel-gateway',
    secret: true
  },
  {
    key: 'vercelGateway.baseUrl',
    label: 'Base URL',
    valueType: 'string',
    default: 'https://ai-gateway.vercel.sh/v1',
    description: 'Vercel AI Gateway API base URL.',
    group: 'providers',
    agentAccess: 'read',
    item: 'vercel-gateway'
  },
  {
    key: 'typesafe.apiKey',
    label: 'TypeSafe API Key',
    valueType: 'string',
    default: '',
    description: 'TypeSafe API key for the decision model. Kept in the OS keyring.',
    group: 'routing',
    agentAccess: 'hidden',
    secret: true
  },
  {
    key: 'decision.transports',
    label: 'Decision Transport Order',
    valueType: 'string[]',
    default: ['vercel-gateway', 'typesafe', 'openrouter'],
    description:
      'Order in which decision transports are tried. Those without an API key are skipped.',
    group: 'routing',
    agentAccess: 'read'
  },
  {
    key: 'decision.model',
    label: 'Decision Model',
    valueType: 'string',
    default: 'jev-latest',
    description: "Decision model id, mapped to each transport's own id for Jev.",
    group: 'routing',
    agentAccess: 'write-gated'
  },
  {
    key: 'decision.timeoutMs',
    label: 'Decision Timeout (ms)',
    valueType: 'number',
    default: 1500,
    min: 250,
    max: 60_000,
    step: 250,
    unit: 'ms',
    uiControl: 'input',
    description:
      'How long one transport gets to answer before the next is tried. A late decision is worth less than a fallback.',
    group: 'routing',
    agentAccess: 'write-gated'
  },
  {
    key: 'antigravity.enabled',
    label: 'Use Antigravity',
    valueType: 'boolean',
    default: false,
    description:
      "Run Gemini chats through Google's agy CLI, which owns your sign-in. Off never starts agy.",
    group: 'providers',
    agentAccess: 'read',
    item: 'antigravity',
    tier: 'ungated' // an informed opt-in: off by default in every mode, never mode-enabled
  },
  {
    key: 'antigravity.turnTimeoutMs',
    label: 'Turn Timeout (seconds)',
    valueType: 'number',
    default: 120_000,
    min: 30_000,
    max: 600_000,
    step: 10_000,
    unit: 'ms',
    description: 'How long a Gemini turn may go without progress before Kleron cancels it.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'antigravity'
  },
  {
    key: 'antigravity.suspendTimeoutDuringTools',
    label: 'Keep Turn Alive During Running Tools',
    valueType: 'boolean',
    default: true,
    description:
      'Pause the turn inactivity timeout while an Antigravity tool call or background task is running.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'antigravity'
  },
  {
    key: 'antigravity.taskLogMaxMb',
    label: 'Task Log Size Limit (MB)',
    valueType: 'number',
    default: 10,
    min: 0,
    max: 500,
    step: 5,
    unit: 'MB',
    description:
      'Cancel a turn if an Antigravity task log exceeds this size in MB (guards SSD wear). 0 disables.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'antigravity'
  },
  {
    key: 'antigravity.apiAuth',
    label: 'Sign In With',
    valueType: 'string',
    default: 'google',
    description:
      'How agy signs in: a Google account (chat and delegates), or a Gemini API key or Vertex, which also run Familiars.',
    group: 'providers',
    agentAccess: 'read',
    item: 'antigravity',
    enum: ['google', 'api-key', 'vertex'],
    tier: 'ungated' // sub-setting of antigravity.enabled
  },
  {
    key: 'antigravity.geminiApiKey',
    label: 'Gemini API Key',
    valueType: 'string',
    default: '',
    description:
      'Gemini API key from AI Studio, passed to agy as GEMINI_API_KEY. Kept in the OS keyring.',
    group: 'providers',
    agentAccess: 'hidden',
    item: 'antigravity',
    secret: true,
    tier: 'ungated' // sub-setting of antigravity.apiAuth
  },
  {
    key: 'kiro.turnTimeoutMs',
    label: 'Turn Timeout (seconds)',
    valueType: 'number',
    default: 120_000,
    min: 30_000,
    max: 600_000,
    step: 10_000,
    unit: 'ms',
    description:
      'How long a Kiro prompt may stall with its process alive before Kleron cancels it.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'kiro'
  },
  {
    key: 'kiro.idleTimeoutMinutes',
    label: 'Idle Timeout (minutes)',
    valueType: 'number',
    default: 30,
    min: 1,
    max: 480,
    step: 1,
    unit: 'min',
    description:
      'Minutes an idle Kiro process may sit before Kleron stops it. The next message resumes the session.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'kiro'
  },
  {
    key: 'muse.turnTimeoutMs',
    label: 'Turn Timeout (seconds)',
    valueType: 'number',
    default: 120_000,
    min: 30_000,
    max: 600_000,
    step: 10_000,
    unit: 'ms',
    description:
      'How long a Muse prompt may stall with its process alive before Kleron cancels it.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'muse'
  },
  {
    key: 'muse.suspendTimeoutDuringTools',
    label: 'Keep Turn Alive During Running Tools',
    valueType: 'boolean',
    default: true,
    description:
      'Pause the turn timeout while a Muse tool runs, so long builds and tests are not cancelled.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'muse'
  },
  {
    key: 'muse.idleTimeoutMinutes',
    label: 'Idle Timeout (minutes)',
    valueType: 'number',
    default: 30,
    min: 1,
    max: 480,
    step: 1,
    unit: 'min',
    description:
      'Minutes an idle Muse process may sit before Kleron stops it. The next message resumes the session.',
    group: 'providers',
    agentAccess: 'write-gated',
    item: 'muse'
  },
  {
    key: 'secrets.allowPlaintextFallback',
    label: 'Allow Plaintext Fallback',
    valueType: 'boolean',
    default: false,
    description:
      'Store API keys as plaintext in settings.json when no OS keyring is available. Off refuses.',
    group: 'providers',
    agentAccess: 'read'
  },

  {
    key: 'wellbeing.enabled',
    label: 'Enable Wellbeing',
    valueType: 'boolean',
    default: false,
    description: 'Turn on wellbeing reminders, alerts and timers. Everything below needs this on.',
    group: 'wellbeing',
    agentAccess: 'write-gated',
    tier: { min: 'lite' }
  },
  {
    key: 'wellbeing.hydration.enabled',
    label: 'Hydration Reminder',
    valueType: 'boolean',
    default: false,
    description: 'Enable hydration reminders.',
    group: 'wellbeing',
    agentAccess: 'write-gated',
    item: 'hydration',
    tier: 'ungated' // sub-setting of wellbeing.enabled
  },
  {
    key: 'wellbeing.hydration.intervalMinutes',
    label: 'Hydration Interval',
    valueType: 'number',
    default: 30,
    description: 'Hydration reminder interval in minutes.',
    group: 'wellbeing',
    agentAccess: 'write-gated',
    item: 'hydration',
    min: 10,
    max: 90,
    step: 5,
    unit: 'min'
  },
  {
    key: 'wellbeing.hydration.brutalMode',
    label: 'Hydration: Lock App Until Dismissed',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when hydration reminder fires.',
    group: 'wellbeing',
    agentAccess: 'read',
    item: 'hydration'
  },
  {
    key: 'wellbeing.posture.enabled',
    label: 'Posture Check',
    valueType: 'boolean',
    default: false,
    description: 'Enable posture check reminders.',
    group: 'wellbeing',
    agentAccess: 'write-gated',
    item: 'posture',
    tier: 'ungated' // sub-setting of wellbeing.enabled
  },
  {
    key: 'wellbeing.posture.intervalMinutes',
    label: 'Posture Interval',
    valueType: 'number',
    default: 30,
    description: 'Posture check interval in minutes.',
    group: 'wellbeing',
    agentAccess: 'write-gated',
    item: 'posture',
    min: 5,
    max: 120,
    step: 5,
    unit: 'min'
  },
  {
    key: 'wellbeing.posture.brutalMode',
    label: 'Posture: Lock App Until Dismissed',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when posture check fires.',
    group: 'wellbeing',
    agentAccess: 'read',
    item: 'posture'
  },
  {
    key: 'wellbeing.getUp.enabled',
    label: 'Get Up Timer',
    valueType: 'boolean',
    default: false,
    description: 'Remind you to get up and move. The reminder stays until you dismiss it.',
    group: 'wellbeing',
    agentAccess: 'write-gated',
    item: 'getUp',
    tier: 'ungated' // sub-setting of wellbeing.enabled
  },
  {
    key: 'wellbeing.getUp.intervalMinutes',
    label: 'Get Up Interval',
    valueType: 'number',
    default: 60,
    description: 'Get-up reminder interval in minutes.',
    group: 'wellbeing',
    agentAccess: 'write-gated',
    item: 'getUp',
    min: 15,
    max: 240,
    step: 15,
    unit: 'min'
  },
  {
    key: 'wellbeing.getUp.brutalMode',
    label: 'Get Up: Lock App Until Dismissed',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when get-up reminder fires.',
    group: 'wellbeing',
    agentAccess: 'read',
    item: 'getUp'
  },
  {
    key: 'wellbeing.extremeUsage.enabled',
    label: 'Extreme Usage Alert',
    valueType: 'boolean',
    default: false,
    description: "Alert once a day after you've been active in Kleron for the hours set below.",
    group: 'wellbeing',
    agentAccess: 'write-gated',
    item: 'extremeUsage',
    tier: 'ungated' // sub-setting of wellbeing.enabled
  },
  {
    key: 'wellbeing.extremeUsage.maxHours',
    label: 'Extreme Usage Max Hours',
    valueType: 'number',
    default: 8,
    description: 'Hours of cumulative daily usage before alert fires.',
    group: 'wellbeing',
    agentAccess: 'write-gated',
    item: 'extremeUsage',
    min: 2,
    max: 16,
    step: 1,
    unit: 'h'
  },
  {
    key: 'wellbeing.extremeUsage.brutalMode',
    label: 'Extreme Usage: Lock App Until Dismissed',
    valueType: 'boolean',
    default: false,
    description: 'Soft-lock the app when extreme usage alert fires.',
    group: 'wellbeing',
    agentAccess: 'read',
    item: 'extremeUsage'
  },
  {
    key: 'wellbeing.dynamicTimers',
    label: 'Custom Timers',
    valueType: 'record',
    default: {},
    description: 'User-defined custom wellbeing timers (max 5).',
    group: 'wellbeing',
    agentAccess: 'read'
  },

  {
    key: 'notifications.toastPosition',
    label: 'Toast Position',
    valueType: 'string',
    default: 'bottom-right',
    description: 'Where in-app toasts appear on screen.',
    group: 'notifications',
    agentAccess: 'write-gated',
    enum: ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'],
    tier: 'ungated' // placement only; every mode shows toasts
  },
  {
    key: 'notifications.os.enabled',
    label: 'Desktop Notifications',
    valueType: 'boolean',
    default: true,
    description:
      "Raise an OS notification when something needs you while Kleron isn't focused. Failed actions always show.",
    group: 'notifications',
    agentAccess: 'write-gated',
    tier: { min: 'lite' } // Every mode wants to hear when an agent waits.
  },
  {
    key: 'notifications.os.when',
    label: 'Desktop Notifications: When',
    valueType: 'string',
    default: 'unfocused',
    description:
      'Only while no Kleron window is focused (another app or workspace counts), or always.',
    group: 'notifications',
    agentAccess: 'write-gated',
    enum: ['unfocused', 'always'],
    uiControl: 'select',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.os.attention',
    label: 'Desktop: Needs Your Input',
    valueType: 'boolean',
    default: true,
    description: 'A permission prompt or a question from an agent is waiting on you.',
    group: 'notifications',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.os.turnComplete',
    label: 'Desktop: Turn Finished',
    valueType: 'boolean',
    default: true,
    description: 'A chat turn finished.',
    group: 'notifications',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.os.turnError',
    label: 'Desktop: Agent Error',
    valueType: 'boolean',
    default: true,
    description: 'A chat turn ended in an agent error.',
    group: 'notifications',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.os.familiar',
    label: 'Desktop: Familiar Notices',
    valueType: 'boolean',
    default: true,
    description: "The squad's pings. Settings → Squad → Pings picks which events.",
    group: 'notifications',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.os.wellbeing',
    label: 'Desktop: Wellbeing',
    valueType: 'boolean',
    default: true,
    description: 'Wellbeing reminders and dynamic timers.',
    group: 'notifications',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of notifications.os.enabled
  },
  {
    key: 'notifications.ntfy.enabled',
    label: 'Phone Notifications (ntfy)',
    valueType: 'boolean',
    default: false,
    description:
      'Push events to your phone through ntfy. Pushes carry only the event type, agent and project.',
    group: 'notifications',
    agentAccess: 'read',
    tier: { min: 'nimble' } // Needs an external relay and a phone app.
  },
  {
    key: 'notifications.ntfy.when',
    label: 'Phone Notifications: When',
    valueType: 'string',
    default: 'away',
    description:
      'Away (screen locked or idle 5 minutes), while no Kleron window is focused, or always.',
    group: 'notifications',
    agentAccess: 'read',
    enum: ['away', 'unfocused', 'always'],
    uiControl: 'select',
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.attention',
    label: 'Phone: Needs Your Input',
    valueType: 'boolean',
    default: true,
    description:
      'A permission prompt or a question from an agent is waiting on you. Sent at high priority.',
    group: 'notifications',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.turnComplete',
    label: 'Phone: Turn Finished',
    valueType: 'boolean',
    default: true,
    description: 'A chat turn finished.',
    group: 'notifications',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.turnError',
    label: 'Phone: Agent Error',
    valueType: 'boolean',
    default: true,
    description: 'A chat turn ended in an agent error. Sent at high priority.',
    group: 'notifications',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.familiar',
    label: 'Phone: Familiar Notices',
    valueType: 'boolean',
    default: true,
    description: "The squad's pings. Settings → Squad → Pings picks which events.",
    group: 'notifications',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.wellbeing',
    label: 'Phone: Wellbeing',
    valueType: 'boolean',
    default: false,
    description: 'Wellbeing reminders and dynamic timers.',
    group: 'notifications',
    agentAccess: 'read',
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
    agentAccess: 'hidden',
    secret: true,
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },
  {
    key: 'notifications.ntfy.topic',
    label: 'ntfy Topic',
    valueType: 'string',
    default: '',
    description:
      "The topic your phone's ntfy app subscribes to. Anyone who knows it can read it, so make it hard to guess.",
    group: 'notifications',
    agentAccess: 'hidden',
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
    agentAccess: 'hidden',
    secret: true,
    tier: 'ungated' // sub-setting of notifications.ntfy.enabled
  },

  {
    key: 'insights.defaultTab',
    label: 'Insights Default Tab',
    valueType: 'string',
    default: 'console',
    description: 'Which tab opens by default in Insights.',
    group: 'preview',
    agentAccess: 'write-gated',
    enum: ['console', 'network', 'storage', 'a11y']
  },

  {
    key: 'widgets.enabled',
    label: 'Widgets',
    valueType: 'record',
    default: {},
    description: 'Per-widget enabled/disabled state. Widgets not listed here default to enabled.',
    group: 'widgets',
    agentAccess: 'read',
    tier: 'ungated' // per-widget toggles under panels.enabled.widget
  },
  {
    key: 'widgets.devMode',
    label: 'Widget Dev Mode',
    valueType: 'boolean',
    default: false,
    description:
      "Record custom widgets' console and errors, and let agents reload widgets and read those logs.",
    group: 'widgets',
    agentAccess: 'read',
    tier: 'ungated' // off in every mode: an opt-in tool for widget authors
  },
  {
    key: 'widgets.allowBackends',
    label: 'Allow Companion Backends',
    valueType: 'boolean',
    default: true,
    description:
      'Let approved widgets run local companion processes. Off acts as a global kill switch; consent is still required.',
    group: 'widgets',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of panels.enabled.widget
  },
  {
    key: 'widgets.delegateMaxTier',
    label: 'Widget Delegate Max Tier',
    valueType: 'string',
    default: 'cheap',
    description:
      'Highest model tier a widget may use for read-only AI delegate tasks. Clamps higher manifest requests.',
    group: 'widgets',
    agentAccess: 'read',
    enum: [...WIDGET_DELEGATE_TIERS],
    tier: 'ungated' // sub-setting of panels.enabled.widget
  },

  {
    key: 'familiar.enabled',
    label: 'Enable Familiars',
    valueType: 'boolean',
    default: false,
    description:
      'Run the squad: Familiars that each own a domain and work its cards in their own worktrees.',
    group: 'squad',
    agentAccess: 'read',
    tier: { min: 'advanced' } // Advanced only, off by default.
  },
  // Squad caps: defaults with no ceilings.
  {
    key: 'familiar.squad.maxDomains',
    label: 'Domains Switched On',
    valueType: 'number',
    default: 10,
    min: 1,
    step: 1,
    description: 'The most Familiars switched on at once. A default, not a ceiling.',
    group: 'squad',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.maxConcurrent',
    label: 'Jobs at Once',
    valueType: 'number',
    default: 2,
    min: 1,
    step: 1,
    description: 'The most jobs the squad works at once. Each Familiar works one job at a time.',
    group: 'squad',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.allowanceUsdPerWeek',
    label: 'Weekly Allowance (USD)',
    valueType: 'number',
    default: 5,
    min: 0,
    step: 1,
    description: 'What the squad may spend each week on API-billed brands. Resets on Monday.',
    group: 'squad',
    agentAccess: 'read',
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
    description: 'No new job starts once any subscription window is this full. 0.8 means 80%.',
    group: 'squad',
    agentAccess: 'read',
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
    group: 'squad',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.routingConfidence',
    label: 'Routing Confidence',
    valueType: 'number',
    default: 0.67,
    min: 0,
    max: 1,
    step: 0.01,
    description:
      'How sure Jev must be to assign a card on its own. Below it, Jev asks you and learns from the answer.',
    group: 'squad',
    agentAccess: 'write-gated',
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
      "How long a Familiar's Hub thread grows before older messages fold into a summary.",
    group: 'squad',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.queueWhilePaused',
    label: 'Queue Squad jobs while paused',
    valueType: 'boolean',
    default: false,
    description:
      'Queue scheduled triggers and Agent To Do cards as parked jobs while the squad or a Familiar is paused.',
    group: 'squad',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.avatarGaze',
    label: 'Avatar cursor gaze',
    valueType: 'boolean',
    default: true,
    description:
      'Subtly turn and look toward your cursor when it approaches a Familiar avatar. Always off under Reduced Motion.',
    group: 'squad',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.defaultAgent',
    label: 'Default agent',
    valueType: 'string',
    default: 'claude-sonnet',
    description:
      'Model Familiar Squad jobs and threads use when neither the card nor the Familiar overrides it.',
    group: 'squad',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.defaultEffort',
    label: 'Default effort',
    valueType: 'string',
    default: 'medium',
    description:
      'Reasoning effort Familiar Squad jobs and threads use when neither the card nor the Familiar overrides it.',
    group: 'squad',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.squad.smartRouting',
    label: 'Smart model routing',
    valueType: 'boolean',
    default: true,
    description:
      'Use Smart Routing to choose a model sized to each Squad job when the card does not specify one.',
    group: 'squad',
    agentAccess: 'write-gated',
    tier: 'ungated' // sub-setting of familiar.enabled (Advanced)
  },
  {
    key: 'familiar.notify.needsYou',
    label: 'Ping: Needs You',
    valueType: 'boolean',
    default: true,
    description:
      'When a Familiar asks you something, ping your phone and post the ask to the chat app.',
    group: 'squad',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.notify.brief',
    label: 'Ping: Brief',
    valueType: 'boolean',
    default: false,
    description:
      "When Orin's morning pass is ready, ping your phone (ntfy) and say so in the chat app.",
    group: 'squad',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.notify.done',
    label: 'Ping: Done',
    valueType: 'boolean',
    default: false,
    description: 'When a job finishes, ping your phone (ntfy) and say so in the chat app.',
    group: 'squad',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.notify.stuck',
    label: 'Ping: Stuck',
    valueType: 'boolean',
    default: false,
    description:
      'When a job runs out of tries, ping your phone (ntfy) and post its ask to the chat app, even with Needs You off.',
    group: 'squad',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.closeToTray',
    label: 'Close to Tray',
    valueType: 'boolean',
    default: true,
    description:
      'Closing the window hides Kleron to the system tray so background work can keep running. Quit from the tray menu.',
    group: 'general',
    agentAccess: 'write-gated',
    tier: 'ungated' // app lifecycle setting
  },
  {
    key: 'familiar.startAtLogin',
    label: 'Start at Login',
    valueType: 'boolean',
    default: false,
    description: 'Launch Kleron hidden when you sign in so it stays ready in the background.',
    group: 'general',
    agentAccess: 'read',
    tier: 'ungated' // app lifecycle setting
  },
  {
    key: 'familiar.keepAwake',
    label: 'Keep Awake While Working',
    valueType: 'boolean',
    default: true,
    description:
      'Keep the machine awake during chat turns and delegates. Off on battery; a turn waiting for you does not hold it.',
    group: 'general',
    agentAccess: 'read',
    tier: 'ungated' // app lifecycle setting
  },
  {
    key: 'familiar.connector.enabled',
    label: 'Chat App',
    valueType: 'boolean',
    default: false,
    description:
      "Each Familiar posts to a private Discord channel as itself, asks with buttons. Bot chats aren't end-to-end encrypted.",
    group: 'squad',
    agentAccess: 'read',
    item: 'discord',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.provider',
    label: 'Chat App Provider',
    valueType: 'string',
    default: 'discord',
    description: 'Which chat app the connector talks to.',
    enum: ['discord', 'telegram'],
    // The chat app comes back on squad events in P2.
    hidden: true,
    group: 'squad',
    agentAccess: 'read',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.answerAsks',
    label: 'Answer Asks',
    valueType: 'boolean',
    default: true,
    description:
      "Let the chat app's buttons answer squad asks, posts and deletes included, with no second confirm.",
    group: 'squad',
    agentAccess: 'read',
    item: 'discord',
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'familiar.connector.discord.token',
    label: 'Bot Token',
    valueType: 'string',
    default: '',
    description:
      'Developer Portal → your app → Bot → Reset Token, with the Message Content intent on. A new token unpairs.',
    group: 'squad',
    agentAccess: 'hidden',
    item: 'discord',
    secret: true,
    tier: 'ungated' // sub-setting of familiar.enabled
  },
  {
    key: 'storage.historyRetentionDays',
    label: 'Keep History For',
    valueType: 'number',
    default: 90,
    min: 7,
    max: 3650,
    step: 1,
    unit: 'days',
    uiControl: 'input',
    description:
      'Days to keep finished delegate routes and squad jobs, asks and briefs. Pruned at startup; chats stay.',
    group: 'storage',
    agentAccess: 'read'
  }
] as const
