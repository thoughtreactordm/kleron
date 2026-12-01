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
    icon: 'i-lucide-sliders-horizontal',
    category: 'App',
    description: 'Launch behavior, setup, installed tools and diagnostics.',
    keywords: 'startup launch onboarding'
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: 'i-lucide-palette',
    category: 'App',
    description: 'Color mode, accent colors, UI font and scale.',
    keywords: 'theme colors'
  },
  {
    id: 'layout',
    label: 'Layout',
    icon: 'i-lucide-layout-dashboard',
    category: 'App',
    description: 'Workspace mode and panel layout presets.',
    keywords: 'panels preset'
  },
  {
    id: 'shortcuts',
    label: 'Keyboard Shortcuts',
    icon: 'i-lucide-keyboard',
    category: 'App',
    description: 'View and customize keyboard bindings.',
    keywords: 'keybindings hotkeys'
  },
  {
    id: 'notifications',
    label: 'Notifications',
    icon: 'i-lucide-bell',
    category: 'App',
    description: 'Where toasts appear, and which events raise a desktop notification.',
    keywords: 'notify alerts toasts desktop os focus'
  },
  {
    id: 'storage',
    label: 'Storage',
    icon: 'i-lucide-hard-drive',
    category: 'App',
    description:
      'What Kleron keeps on disk, by category and by space, and the caches and leftovers you can clear.',
    keywords: 'disk space size cache clear vacuum compact cleanup delete orphaned logs backups'
  },
  {
    id: 'wellbeing',
    label: 'Wellbeing',
    icon: 'i-lucide-heart-pulse',
    category: 'App',
    description: 'Reminders, alerts, and timers for healthy work habits.',
    keywords: 'health breaks'
  },
  {
    id: 'widgets',
    label: 'Widgets',
    icon: 'i-lucide-blocks',
    category: 'App',
    description: 'Built-in and custom widgets — status items and full panels.',
    keywords: 'extensions plugins'
  },

  // ── Chat ─────────────────────────────────────────────────────────────────
  {
    id: 'chat',
    label: 'Chat',
    icon: 'i-lucide-message-square',
    category: 'Chat',
    description: 'New-conversation defaults, history, transcript and composer behavior.',
    keywords: 'conversation transcript composer context cards'
  },
  {
    id: 'voice',
    label: 'Voice',
    icon: 'i-lucide-mic',
    category: 'Chat',
    description: 'Read replies aloud and dictate prompts.',
    keywords: 'speech tts stt whisper piper dictation microphone'
  },
  {
    id: 'artifacts',
    label: 'Artifacts',
    icon: 'i-lucide-file-code-2',
    category: 'Chat',
    description: 'Documents agents publish into the git-tracked artifact store.'
  },

  // ── Agents ───────────────────────────────────────────────────────────────
  {
    id: 'agents',
    label: 'Agent Runtimes',
    icon: 'i-lucide-bot',
    category: 'Agents',
    description:
      'Per-agent behavior for Claude, Codex, Cursor, Antigravity and the local agent loop.',
    keywords: 'claude codex cursor antigravity gemini ollama agent'
  },
  {
    id: 'bridge',
    label: 'Agent Bridge (MCP)',
    icon: 'i-lucide-plug-zap',
    category: 'Agents',
    description:
      "Kleron's MCP server for agent sessions, the tools agents may use, and the MCP servers your agent CLIs have configured.",
    keywords: 'mcp model context protocol tools servers permissions preview'
  },
  {
    id: 'delegation',
    label: 'Delegation',
    icon: 'i-lucide-split',
    category: 'Agents',
    description:
      'Offload bounded subtasks to cheaper models: shell access, the allowlist, time limits and budgets.',
    keywords: 'delegator delegate'
  },
  {
    id: 'routing',
    label: 'Smart Routing',
    icon: 'i-lucide-route',
    category: 'Agents',
    description:
      'Pick a delegate model sized to each task, from routing profiles you define: one tier ladder and its tuning per profile, plus the decision transports that answer routing questions.',
    // Profile fields are search entries of their own (RS14): naming them here would match
    // every Routing entry and put a note on every profile for every field.
    keywords: 'router routing delegate profiles jev decisions'
  },
  {
    id: 'familiar',
    label: 'Familiar',
    icon: 'i-lucide-cat',
    category: 'Agents',
    description:
      'Run the Familiar squad, and how Kleron keeps it working: the tray, start at login, and its GitHub token.',
    keywords: 'familiar familiars squad autonomous background agent tray login github token'
  },
  {
    id: 'squad',
    label: 'Squad',
    icon: 'i-lucide-paw-print',
    category: 'Agents',
    description:
      'Your Familiars, each working its own domain: switch them on and off, change their looks and domain files, and set the caps the squad works within.',
    keywords:
      'familiar familiars squad domain domains vivi cid cap caps allowance quota jobs built in'
  },

  // ── Models & Providers ───────────────────────────────────────────────────
  {
    id: 'accounts',
    label: 'Accounts',
    icon: 'i-lucide-user-round-check',
    category: 'Models & Providers',
    description:
      'Which agent CLIs and providers you are signed in to, with a shortcut to sign back in. Kleron never stores CLI logins; each CLI keeps its own.',
    keywords: 'login sign in signed out auth authentication claude codex kiro antigravity'
  },
  {
    id: 'ollama',
    label: 'Local Models',
    icon: 'simple-icons:ollama',
    category: 'Models & Providers',
    description: 'Your local Ollama server, installed models, and which model each feature uses.',
    keywords: 'ollama local models'
  },
  {
    id: 'providers',
    label: 'Providers & Keys',
    icon: 'i-lucide-key-round',
    category: 'Models & Providers',
    description:
      'API keys and endpoints for hosted model providers. Keys are stored encrypted via the OS keyring when available.',
    keywords: 'api keys openrouter vercel gateway typesafe secrets'
  },

  // ── Workspace ────────────────────────────────────────────────────────────
  {
    id: 'editor',
    label: 'Editor',
    icon: 'i-lucide-code-2',
    category: 'Workspace',
    description: 'Code editor font, display, behavior, formatting and saving.',
    keywords: 'codemirror'
  },
  {
    id: 'languageServers',
    label: 'Language Servers',
    icon: 'i-lucide-server-cog',
    category: 'Workspace',
    description: 'Autocomplete, hover documentation and the language servers behind them.',
    keywords: 'lsp intellisense autocomplete completions'
  },
  {
    id: 'prose',
    label: 'Prose',
    icon: 'i-lucide-feather',
    category: 'Workspace',
    description:
      'The Prose panel for writing markdown docs: where markdown opens, and its navigator and contents rails.',
    keywords: 'markdown writing docs notes navigator toc open editor'
  },
  {
    id: 'terminal',
    label: 'Terminal',
    icon: 'i-lucide-terminal',
    category: 'Workspace',
    description: 'Terminal font, colors, cursor, shell and behavior.',
    keywords: 'shell xterm'
  },
  {
    id: 'files',
    label: 'Files & Git',
    icon: 'i-lucide-folder-git-2',
    category: 'Workspace',
    description: 'File Explorer, media viewer, and Git panel behavior.',
    keywords: 'explorer git media version control history'
  },
  {
    id: 'preview',
    label: 'Preview',
    icon: 'i-lucide-play',
    category: 'Workspace',
    description: 'The preview dev server, its build configurations, and the Insights dev tools.',
    keywords: 'insights dev server browser'
  },

  // ── Projects ─────────────────────────────────────────────────────────────
  {
    id: 'kanban',
    label: 'Kanban & Workstreams',
    icon: 'i-lucide-kanban-square',
    category: 'Projects',
    description:
      'The git-tracked kanban board in .kleron/ — cards are Obsidian-compatible markdown — and workstream grouping.',
    keywords: 'project management board tasks cards workstreams'
  },
  {
    id: 'wiki',
    label: 'Wiki',
    icon: 'i-lucide-book-open',
    category: 'Projects',
    description: 'The git-tracked .kleron/wiki/ vault and its reader.',
    keywords: 'project management docs vault'
  }
] as const satisfies readonly SettingsSectionDef[]

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id']

export function getSettingsSection(id: SettingsSectionId): SettingsSectionDef {
  return SETTINGS_SECTIONS.find((s) => s.id === id) as SettingsSectionDef
}
