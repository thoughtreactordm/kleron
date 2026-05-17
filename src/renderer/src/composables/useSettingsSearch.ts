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
  editor: 'Editor Monaco',
  terminal: 'Terminal',
  appearance: 'Appearance Theme',
  layout: 'Layout',
  git: 'Git Version Control History',
  preview: 'Preview',
  contextCards: 'Context Cards',
  panels: 'Panel Defaults',
  chat: 'Chat',
  ai: 'AI Local Models Ollama',
  pi: 'Pi Agent',
  wellbeing: 'Wellbeing Health',
  widgets: 'Widgets',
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
    id: 'startup.openTimeline',
    section: 'startup',
    label: 'Open Timeline on project open',
    description: 'Automatically open the Timeline panel whenever a project is opened'
  },

  // General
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
    id: 'editor.theme',
    section: 'editor',
    label: 'Color Theme',
    description: 'Monaco editor color theme'
  },
  // Editor — Display
  {
    id: 'editor.minimap',
    section: 'editor',
    label: 'Minimap',
    description: 'Show the code minimap on the right side'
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
    id: 'editor.smoothScrolling',
    section: 'editor',
    label: 'Smooth Scrolling',
    description: 'Animate scrolling in the editor'
  },
  {
    id: 'editor.stickyScroll',
    section: 'editor',
    label: 'Sticky Scroll',
    description: 'Show sticky class function scope headers while scrolling'
  },
  // Editor — Cursor
  {
    id: 'editor.cursorBlinking',
    section: 'editor',
    label: 'Cursor Blinking',
    description: 'Cursor animation style'
  },
  {
    id: 'editor.cursorStyle',
    section: 'editor',
    label: 'Cursor Style',
    description: 'Cursor shape'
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
    id: 'editor.bracketPairColorization',
    section: 'editor',
    label: 'Bracket Pair Colorization',
    description: 'Colorize matching bracket pairs'
  },
  {
    id: 'editor.guides.indentation',
    section: 'editor',
    label: 'Indentation Guides',
    description: 'Show indentation guide lines'
  },
  {
    id: 'editor.guides.bracketPairs',
    section: 'editor',
    label: 'Bracket Pair Guides',
    description: 'Show bracket pair guide lines'
  },
  {
    id: 'editor.folding',
    section: 'editor',
    label: 'Code Folding',
    description: 'Enable code folding in the gutter'
  },
  {
    id: 'editor.linkedEditing',
    section: 'editor',
    label: 'Linked Editing',
    description: 'Edit matching HTML XML tags simultaneously'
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

  // Terminal — Layout
  {
    id: 'terminal.panelLayout',
    section: 'terminal',
    label: 'Panel Layout',
    description:
      'How the terminal panel is positioned relative to the Explorer and Timeline side panels'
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
    id: 'terminal.padding',
    section: 'terminal',
    label: 'Terminal Padding',
    description: 'Padding in pixels around the terminal content'
  },

  // Appearance
  {
    id: 'appearance.uiFont',
    section: 'appearance',
    label: 'UI Font',
    description: 'Override the default UI font Nunito Sans with a system font'
  },
  {
    id: 'appearance.visualStyle',
    section: 'appearance',
    label: 'Visual Style',
    description: 'App-wide surface dressing layered on top of the selected colors'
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
    id: 'appearance.editorMatchUI',
    section: 'appearance',
    label: 'Match UI',
    description: 'Auto-derive Monaco editor colors from the active UI palette'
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
      'The panel layout applied when opening the app or switching projects Planning Building Debugging Review'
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
    id: 'preview.autoStartOnProjectOpen',
    section: 'preview',
    label: 'Auto-start on Project Open',
    description: 'Automatically start the preview dev server when a project is opened'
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
    section: 'panels',
    label: 'File Explorer',
    description: 'Show the File Explorer panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.terminal',
    section: 'panels',
    label: 'Terminal',
    description: 'Show the Terminal panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.timeline',
    section: 'panels',
    label: 'Timeline',
    description: 'Show the Timeline panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.git',
    section: 'panels',
    label: 'Git',
    description: 'Show the Git panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.editor',
    section: 'panels',
    label: 'Editor',
    description: 'Show the Editor panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.markdown',
    section: 'panels',
    label: 'Markdown',
    description: 'Show the Markdown panel on launch when no saved layout exists'
  },
  {
    id: 'panels.defaultVisible.preview',
    section: 'panels',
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
    id: 'chat.showThinkingBlocks',
    section: 'chat',
    label: 'Show Thinking Blocks',
    description: 'Show agent thinking reasoning blocks in the chat transcript'
  },
  {
    id: 'chat.giphyApiKey',
    section: 'chat',
    label: 'GIPHY API Key',
    description: 'Required for the GIF picker in chat GIPHY search disabled until set'
  },

  // AI / Local Models
  {
    id: 'ollama.baseUrl',
    section: 'ai',
    label: 'Ollama Base URL',
    description: 'Ollama server URL default localhost 11434'
  },
  {
    id: 'ollama.model',
    section: 'ai',
    label: 'Default Model',
    description: 'Ollama default model llama mistral'
  },
  {
    id: 'ollama.models',
    section: 'ai',
    label: 'Per-Feature Model Overrides',
    description: 'Insights Tab Naming Commit Draft model overrides'
  },

  // Pi Agent
  {
    id: 'pi.models',
    section: 'pi',
    label: 'Pi Agent Models',
    description:
      'Pi coding agent models available in Chat model picker provider model-id anthropic claude'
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
      const searchText = `${entry.label} ${entry.description}`.toLowerCase()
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
