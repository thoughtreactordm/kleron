// ---------------------------------------------------------------------------
// Settings sections — the tabs of the Settings screen
// ---------------------------------------------------------------------------
// Every setting's metadata `group` names one of these sections, so the sidebar,
// the page headings and settings search all derive from this list plus
// SETTINGS_METADATA instead of being maintained by hand in the renderer.
// ---------------------------------------------------------------------------

export const SETTINGS_SECTION_CATEGORIES = [
  'App',
  'Chat',
  'Agents',
  'Models & Providers',
  'Workspace',
  'Projects'
] as const

export type SettingsSectionCategory = (typeof SETTINGS_SECTION_CATEGORIES)[number]

export interface SettingsSectionDef {
  id: string
  label: string
  icon: string
  category: SettingsSectionCategory
  description: string
  /** Extra words that should match every setting in the section when searched. */
  keywords?: string
}

export const SETTINGS_SECTIONS = [
  // ── App ──────────────────────────────────────────────────────────────────
  {
    id: 'general',
    label: 'General',
    icon: 'i-tabler-adjustments-horizontal',
    category: 'App',
    description: 'Launch behavior, system tray, setup, installed tools and diagnostics.',
    keywords: 'startup launch onboarding tray login autostart'
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: 'i-tabler-palette',
    category: 'App',
    description: 'Color mode, accent colors, UI font and scale.',
    keywords: 'theme colors'
  },
  {
    id: 'layout',
    label: 'Layout',
    icon: 'i-tabler-layout-dashboard',
    category: 'App',
    description: 'Workspace mode and panel layout presets.',
    keywords: 'panels preset'
  },
  {
    id: 'shortcuts',
    label: 'Keyboard Shortcuts',
    icon: 'i-tabler-keyboard',
    category: 'App',
    description: 'View and customize keyboard bindings.',
    keywords: 'keybindings hotkeys'
  },
  {
    id: 'notifications',
    label: 'Notifications',
    icon: 'i-tabler-bell',
    category: 'App',
    description: 'Where toasts appear, and which events raise a desktop notification.',
    keywords: 'notify alerts toasts desktop os focus'
  },
  {
    id: 'storage',
    label: 'Storage',
    icon: 'i-tabler-disc',
    category: 'App',
    description:
      'What Kleron keeps on disk, by category and by space, and the caches and leftovers you can clear.',
    keywords: 'disk space size cache clear vacuum compact cleanup delete orphaned logs backups'
  },
  {
    id: 'wellbeing',
    label: 'Wellbeing',
    icon: 'i-tabler-heartbeat',
    category: 'App',
    description: 'Reminders, alerts, and timers for healthy work habits.',
    keywords: 'health breaks'
  },
  {
    id: 'remote',
    label: 'Remote',
    icon: 'i-tabler-device-mobile',
    category: 'App',
    description:
      'Reach your chats and Familiars from a phone on your tailnet: the gateway, and the devices you have paired with it.',
    keywords:
      'phone mobile android tailscale tailnet pair pairing device devices gateway kleron remote'
  },
  {
    id: 'widgets',
    label: 'Widgets',
    icon: 'i-tabler-components',
    category: 'App',
    description: 'Built-in and custom widgets — status items and full panels.',
    keywords: 'extensions plugins'
  },

  // ── Chat ─────────────────────────────────────────────────────────────────
  {
    id: 'chat',
    label: 'Chat',
    icon: 'i-tabler-message',
    category: 'Chat',
    description: 'New-conversation defaults, history, transcript and composer behavior.',
    keywords: 'conversation transcript composer context cards'
  },
  {
    id: 'voice',
    label: 'Voice',
    icon: 'i-tabler-microphone',
    category: 'Chat',
    description: 'Read replies aloud and dictate prompts.',
    keywords: 'speech tts stt whisper piper dictation microphone'
  },
  {
    id: 'artifacts',
    label: 'Artifacts',
    icon: 'i-tabler-file-code-2',
    category: 'Chat',
    description: 'Documents agents publish into the git-tracked artifact store.'
  },

  // ── Agents ───────────────────────────────────────────────────────────────
  {
    id: 'bridge',
    label: 'Agent Bridge (MCP)',
    icon: 'i-tabler-plug-connected',
    category: 'Agents',
    description:
      "Kleron's MCP server for agent sessions, the tools agents may use, and the MCP servers your agent CLIs have configured.",
    keywords: 'mcp model context protocol tools servers permissions preview'
  },
  {
    id: 'delegation',
    label: 'Delegation',
    icon: 'i-tabler-layout-board-split',
    category: 'Agents',
    description:
      'Let agents delegate bounded subtasks to other models — local, specialized, lower-cost, or smart-routed — with shell access, allowlists, time limits and budgets.',
    keywords: 'delegator delegate smart routing models'
  },
  {
    id: 'routing',
    label: 'Smart Routing',
    icon: 'i-tabler-route',
    category: 'Agents',
    description:
      'Pick a delegate model sized to each task, from routing profiles you define: one tier ladder and its tuning per profile, plus the decision transports that answer routing questions.',
    // Profile fields are search entries of their own (RS14): naming them here would match
    // every Routing entry and put a note on every profile for every field.
    keywords: 'router routing delegate profiles jev decisions'
  },
  {
    id: 'squad',
    label: 'Squad',
    icon: 'i-tabler-paw',
    category: 'Agents',
    description:
      'Your Familiars, each working its own domain: switch the squad and each Familiar on and off, and set the caps it works within.',
    keywords:
      'familiar familiars squad autonomous background agent domain domains pip orin nora maren sage cap caps allowance quota jobs built in'
  },

  // ── Models & Providers ───────────────────────────────────────────────────
  {
    id: 'providers',
    label: 'Providers',
    icon: 'i-tabler-robot',
    category: 'Models & Providers',
    description:
      "The agent CLIs, API gateways and local models Kleron can use: sign-in, API keys and each one's settings. Kleron never stores CLI logins; each CLI keeps its own.",
    keywords:
      'accounts login sign in signed out auth agents runtimes api keys secrets claude anthropic codex openai cursor antigravity gemini google kiro openrouter vercel gateway ollama'
  },
  {
    id: 'ollama',
    label: 'Local Models',
    icon: 'simple-icons:ollama',
    category: 'Models & Providers',
    description:
      'Your local Ollama server, installed models, which model each feature uses, and the local agent loop.',
    keywords: 'ollama local models'
  },

  // ── Workspace ────────────────────────────────────────────────────────────
  {
    id: 'editor',
    label: 'Editor',
    icon: 'i-tabler-code-circle',
    category: 'Workspace',
    description: 'Code editor font, display, behavior, formatting and saving.',
    keywords: 'codemirror'
  },
  {
    id: 'languageServers',
    label: 'Language Servers',
    icon: 'i-tabler-server-cog',
    category: 'Workspace',
    description: 'Autocomplete, hover documentation and the language servers behind them.',
    keywords: 'lsp intellisense autocomplete completions'
  },
  {
    id: 'prose',
    label: 'Prose',
    icon: 'i-tabler-feather',
    category: 'Workspace',
    description:
      'The Prose panel for writing markdown docs: where markdown opens, and its navigator and contents rails.',
    keywords: 'markdown writing docs notes navigator toc open editor'
  },
  {
    id: 'terminal',
    label: 'Terminal',
    icon: 'i-tabler-terminal-2',
    category: 'Workspace',
    description: 'Terminal font, colors, cursor, shell and behavior.',
    keywords: 'shell xterm'
  },
  {
    id: 'files',
    label: 'Files & Git',
    icon: 'i-tabler-folder-root',
    category: 'Workspace',
    description: 'File Explorer, media viewer, and Git panel behavior.',
    keywords: 'explorer git media version control history'
  },
  {
    id: 'preview',
    label: 'Browser',
    icon: 'i-tabler-player-play',
    category: 'Workspace',
    description: 'The Browser dev server, its build configurations, and the Insights dev tools.',
    keywords: 'preview insights dev server browser'
  },

  // ── Projects ─────────────────────────────────────────────────────────────
  {
    id: 'kanban',
    label: 'Kanban & Workstreams',
    icon: 'i-tabler-layout-kanban',
    category: 'Projects',
    description:
      'The git-tracked kanban board in .kleron/ — cards are Obsidian-compatible markdown — and workstream grouping.',
    keywords: 'project management board tasks cards workstreams'
  },
  {
    id: 'wiki',
    label: 'Wiki',
    icon: 'i-tabler-book',
    category: 'Projects',
    description: 'The git-tracked .kleron/wiki/ vault and its reader.',
    keywords: 'project management docs vault'
  }
] as const satisfies readonly SettingsSectionDef[]

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id']

export function getSettingsSection(id: SettingsSectionId): SettingsSectionDef {
  return SETTINGS_SECTIONS.find((s) => s.id === id) as SettingsSectionDef
}
