// help.ts — on-demand Kleron product guide tool (`kleron_help`, WS64-4 / Q10).
// Keeps system prompts lean by letting agents look up accurate, live-derived
// documentation for panels, Experience Modes, keyboard & mouse shortcuts,
// settings tabs, and core workflows only when the user asks.

import { z } from 'zod'
import {
  CHECKS_FILE,
  CHECKS_FILE_VERSION,
  CHECK_BLOCKING,
  CHECK_DEFAULTS,
  CHECK_PARSERS,
  CHECK_STAGES,
  REPORT_DIR_TOKEN,
  REPORT_PARSERS
} from '../../shared/checks'
import { PANEL_METADATA, type PanelMeta } from '../../shared/panels'
import {
  EXPERIENCE_MODE_COPY,
  MODE_ORDER,
  SETTINGS_METADATA,
  SETTINGS_SECTIONS,
  SETTINGS_SECTION_CATEGORIES,
  resolveModeDefaults
} from '../../shared/settings'
import {
  SHORTCUT_DEFAULTS,
  SHORTCUT_SCOPE_LABELS,
  formatShortcut,
  getDefaultShortcut,
  getShortcutScope,
  type ShortcutAction,
  type ShortcutScope
} from '../../shared/shortcuts'
import { settingsService } from '../services/SettingsService'
import { defineTool, textResult } from './core'
import { gateAlways } from './gate'

export type HelpTopicId =
  | 'overview'
  | 'modes'
  | 'panels'
  | 'shortcuts'
  | 'spaces'
  | 'chat'
  | 'delegation'
  | 'kanban'
  | 'checks'
  | 'wiki'
  | 'preview'
  | 'squad'
  | 'settings'

interface HelpTopicSpec {
  id: HelpTopicId
  title: string
  summary: string
  aliases: readonly string[]
  keywords: readonly string[]
  relatedTopics: readonly HelpTopicId[]
  buildContent: (queryTokens: readonly string[]) => string
}

/** Concise purpose descriptions for user-facing panels (keyed by PANEL_METADATA id). */
const PANEL_DESCRIPTIONS: Record<string, string> = {
  chat: 'Primary conversation panel for pairing with AI agents, running tools, reviewing plans, and approving actions.',
  explorer:
    'Workspace file tree, quick search across files, and file operations (create, rename, delete with undo).',
  terminal:
    'Integrated xterm.js shell terminal with multi-instance tabs and customizable shell/theme.',
  agents: 'Live view of running agent sessions, subagents, delegate jobs, and background tasks.',
  git: 'Stage/unstage hunks, commit, switch branches, inspect diffs, and manage isolated agent worktrees.',
  history: 'Git commit log and diff viewer for the repository or current file.',
  prose:
    'Distraction-free markdown writing and reading surface with navigator, table of contents, and inline AI actions.',
  wiki: 'Git-tracked project wiki vault (.kleron/wiki/) supporting [[wikilinks]], backlinks, metadata, and table of contents.',
  editor:
    'CodeMirror 6 code editor with tabbed files, diff review mode, syntax highlighting, and LSP IntelliSense.',
  preview:
    'Embedded Browser for your local dev server with viewport controls, screenshots, docked Insights, and optional agent control.',
  media: 'Image, audio (with waveform), video, and PDF viewer.',
  artifact:
    'Interactive rendered artifacts (HTML, SVG, Mermaid, charts, code) published by agents into the project.',
  insights:
    'Developer tools paired with Browser (docked inside Browser or standalone): console logs, network requests, and storage inspection.',
  wellbeing: 'Configurable hydration, posture, get-up, and extended-usage break reminders.',
  settings:
    'Application, Chat, Agents, Models & Providers, Workspace, and Projects configuration screen.',
  kanban:
    'Git-tracked Obsidian-compatible kanban board (.kleron/) with cards, workstreams, kickoffs, and automated checks.',
  checks:
    'Live and historical project check runs (.kleron/checks.json) with failure digests, live logs, and setup actions.'
}

const MOUSE_ERGONOMICS_LINES = [
  '- **Middle-click** (`auxclick`): Open or focus a target in an existing matching panel or tab (reuses an open panel, or opens one if none is open). Works on Wiki sidebar items/recents and inline `[[wikilinks]]`, Artifacts links, Explorer tree items, Kanban cards and spec links, and Chat file/doc/card pills.',
  '- **Shift+middle-click**: Force opening the target in a new panel or split (for multi-instance panels such as Editor, Wiki, Artifact, and Media). Programmatic opens stay in the main grid, off the edge rails.',
  '- **Double-click Kanban workstream header**: Opens that workstream’s scoped board view (single-click selection and collapse stay unaffected).'
]

function readShortcutOverrides(): Record<string, string> {
  try {
    const raw = settingsService.get('shortcuts')
    return raw && typeof raw === 'object' ? (raw as Record<string, string>) : {}
  } catch {
    // settings may not be initialized in unit tests; fall back to defaults
    return {}
  }
}

function tokenize(query?: string): string[] {
  if (!query) return []
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean)
}

function matchesAllTokens(haystack: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true
  const lower = haystack.toLowerCase()
  return tokens.every((t) => lower.includes(t))
}

function formatPanelLine(panel: PanelMeta): string {
  const desc = PANEL_DESCRIPTIONS[panel.id] ?? ''
  const flag = panel.featureKey ? `, flag: \`${panel.featureKey}\`` : ''
  const multi = panel.multiInstance ? ', multi-instance' : ''
  return `- **${panel.title}** (\`${panel.id}\` — default slot: ${panel.defaultSlot}, min mode: ${panel.minTier}${flag}${multi}): ${desc}`
}

function buildModesContent(): string {
  const metaByKey = new Map(SETTINGS_METADATA.map((m) => [m.key, m]))
  const sections: string[] = [
    'Experience Modes are layered defaults over Kleron settings. Any setting you customize explicitly survives mode switches unless you choose to reset customizations.',
    ''
  ]

  for (const mode of MODE_ORDER) {
    const copy = EXPERIENCE_MODE_COPY[mode]
    const layer = resolveModeDefaults(mode)
    const turnedOff = Object.entries(layer)
      .filter(([, v]) => v === false)
      .map(([k]) => metaByKey.get(k as keyof typeof layer)?.label ?? k)
    sections.push(`### ${copy.label} (\`${mode}\`)`)
    sections.push(copy.description)
    sections.push(`- Includes: ${copy.includes.join(', ')}.`)
    if (turnedOff.length > 0) {
      sections.push(`- Switched off by default: ${turnedOff.join(', ')}.`)
    } else {
      sections.push('- Switched off by default: None (Advanced is the full base layer).')
    }
    sections.push('')
  }

  sections.push('### Switching modes')
  sections.push(
    '- Use the Experience Mode switcher in Settings or Command Palette, or ask the agent to propose `kleron_change_settings` with `{ "changes": { "experience.mode": "lite" | "nimble" | "advanced" } }`.'
  )
  return sections.join('\n').trim()
}

function buildPanelsContent(tokens: readonly string[]): string {
  const userPanels = Object.values(PANEL_METADATA).filter((p) => !p.internal)
  const matchingPanels =
    tokens.length > 0
      ? userPanels.filter((p) =>
          matchesAllTokens(
            [
              p.id,
              p.title,
              p.defaultSlot,
              p.minTier,
              p.featureKey ?? '',
              ...(p.keywords ?? []),
              PANEL_DESCRIPTIONS[p.id] ?? ''
            ].join(' '),
            tokens
          )
        )
      : userPanels

  const lines: string[] = [
    'Kleron workspaces are dockable grids (Dockview) with a center area, split groups, and collapsible Edge Rails.',
    '',
    '### Chat Mode vs Editor Mode',
    '- **Chat Mode**: Chat sits in the center of the space grid alongside supporting panels.',
    '- **Editor Mode** (Nimble+): Code Editor takes center stage. Toggle modes via Command Palette or the `layout.toggleMode` shortcut.',
    '- Customize mode-switch behavior via `workspace.chatToEditKeepChat` (keep active chat open when switching Chat → Editor) and `workspace.editToChatFocusLatest` (focus the latest/streaming chat when returning Editor → Chat).',
    '',
    '### Built-in Layout Presets',
    '- **Orchestration** (default): Chat center, Kanban & Wiki on the right, Explorer & Agents on the left edge rail.',
    '- **Minimal**: Chat only, Explorer collapsed on the left edge rail.',
    '- **Writing**: Chat with Wiki on the right, Explorer collapsed on the left.',
    '- **Designer**: Chat with Preview, Editor, Terminal, and Insights; Explorer, Git, and Agents on the left.',
    '- **Agentic**: Chat with Terminal, Editor, and Kanban; Explorer, Agents, and Git on the left.',
    '- Each preset keeps its own arrangement per space: switching away and back reopens it as it was left. "Reset current preset" (header preset menu, or the `layout:reset-preset` command) puts the active one back to its original layout.',
    '',
    '### Edge Rails & Navigation',
    '- Edge rails hold preset-seeded panels plus any panel added via a rail’s `+` button or dragged there. Programmatic opens (clicking files, cards, docs, or palette commands) always land in the main grid.',
    ...MOUSE_ERGONOMICS_LINES,
    '',
    `### Panels (${matchingPanels.length})`
  ]

  for (const panel of matchingPanels) {
    lines.push(formatPanelLine(panel))
  }
  return lines.join('\n')
}

function buildShortcutsContent(tokens: readonly string[]): string {
  const overrides = readShortcutOverrides()
  const platform = process.platform
  const actions = Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]

  const grouped = new Map<ShortcutScope, { action: ShortcutAction; keybinding: string }[]>()

  for (const action of actions) {
    const raw = action in overrides ? overrides[action] : getDefaultShortcut(action, platform)
    const formatted = raw ? formatShortcut(raw, platform) : ''
    const scope = getShortcutScope(action)
    const scopeLabel = SHORTCUT_SCOPE_LABELS[scope]

    if (tokens.length > 0) {
      if (!matchesAllTokens(`${action} ${scope} ${scopeLabel} ${formatted} ${raw}`, tokens)) {
        continue
      }
    } else if (!formatted) {
      // Without a query, omit unbound actions to keep the response concise;
      // searching by query still surfaces unbound actions so users know they can bind them.
      continue
    }

    const bucket = grouped.get(scope) ?? []
    bucket.push({
      action,
      keybinding: formatted || '(unbound — customizable in Settings → Keyboard Shortcuts)'
    })
    grouped.set(scope, bucket)
  }

  const lines: string[] = [
    'All keyboard shortcuts can be viewed and rebound in **Settings → Keyboard Shortcuts** (`settings.toggle`).',
    '',
    '### Mouse & Pointer Shortcuts',
    ...MOUSE_ERGONOMICS_LINES,
    ''
  ]

  const scopeOrder: ShortcutScope[] = [
    'global',
    'chat',
    'editor',
    'explorer',
    'prose',
    'wiki',
    'kanban',
    'artifacts',
    'media'
  ]

  let count = 0
  for (const scope of scopeOrder) {
    const items = grouped.get(scope)
    if (!items || items.length === 0) continue
    lines.push(`### ${SHORTCUT_SCOPE_LABELS[scope]}`)
    for (const item of items) {
      lines.push(`- \`${item.action}\`: **${item.keybinding}**`)
      count++
    }
    lines.push('')
  }

  if (count === 0 && tokens.length > 0) {
    lines.push(
      'No keyboard shortcuts matched that query. Check Mouse & Pointer Shortcuts above or omit `query` to list all bound shortcuts.'
    )
  } else if (tokens.length === 0) {
    lines.push(
      'Tip: Pass a `query` (e.g. `topic: "shortcuts", query: "git"`) to inspect unbound actions that can be given custom bindings in Settings → Keyboard Shortcuts.'
    )
  }

  return lines.join('\n').trim()
}

function buildChecksContent(): string {
  const parsers = CHECK_PARSERS.map((p) => `\`"${p}"\``).join(', ')
  const reportParsers = REPORT_PARSERS.map((p) => `\`"${p}"\``).join(', ')
  const stages = CHECK_STAGES.map((s) => `\`"${s}"\``).join(', ')
  const blocking = CHECK_BLOCKING.map((b) => `\`"${b}"\``).join(', ')
  const defaultStages = JSON.stringify(CHECK_DEFAULTS.on)

  return [
    `Project checks live in git-tracked \`.kleron/${CHECKS_FILE}\` at the project (PM) root. When present, Kleron runs them automatically when a bound card moves to In Review (\`kleron_task_in_review\`), enables manual runs in the Checks panel, and exposes the \`kleron_run_checks\` tool.`,
    '',
    '### Top-level schema',
    `- \`version\` (number, required): must be \`${CHECKS_FILE_VERSION}\`.`,
    '- `checks` (array, required): ordered list of `CheckEntry` objects with unique `name` values (may be `[]`).',
    '',
    '### `CheckEntry` fields',
    '- `name` (`string`, required): unique display name for the check (e.g. `"typecheck"`, `"lint"`, `"test"`, `"godot-check"`).',
    `- \`command\` (\`string\`, required): shell command executed in \`cwd\`. May include \`${REPORT_DIR_TOKEN}\`, which Kleron replaces with a fresh temp directory per run.`,
    `- \`cwd\` (\`string\`, optional, default \`"${CHECK_DEFAULTS.cwd}"\`): working directory relative to the project or worktree root.`,
    `- \`timeoutSec\` (\`number\`, optional, default \`${CHECK_DEFAULTS.timeoutSec}\`): positive timeout in seconds.`,
    `- \`parser\` (${parsers}, optional, default \`"${CHECK_DEFAULTS.parser}"\`): how failure output is extracted into a short digest:`,
    '  - `"exit"`: exit code + error-line summary (safest default for custom or engine CLI tools).',
    '  - `"lines"`: parses `file:line:col` diagnostics (tsc, eslint, gcc/clang, rustc/cargo, go, mypy, ruff, pytest) or a custom `match` regex.',
    `  - ${reportParsers}: structured report parsers (read \`report\` relative to \`cwd\`, or stdout/stderr when \`report\` is omitted).`,
    `- \`report\` (\`string\`, optional): report file or directory path relative to \`cwd\`; only valid with report parsers (${reportParsers}). Commonly uses \`"${REPORT_DIR_TOKEN}/report.xml"\`.`,
    '- `match` (`string`, optional): JavaScript regex string; only valid when `parser` is `"lines"`. Must include a named `(?<message>...)` capture group; optional named groups: `file`, `line`, `column`, `code`, `severity`.',
    `- \`on\` (array of ${stages}, optional, default \`${defaultStages}\`): lifecycle stages that run this check.`,
    `- \`blocking\` (${blocking}, optional, default \`"${CHECK_DEFAULTS.blocking}"\`): \`"override"\` allows "Land anyway" on failure; \`"hard"\` blocks landing and skips remaining checks after a failure.`,
    '',
    '### Examples',
    'Web / TypeScript project:',
    '```json',
    JSON.stringify(
      {
        version: CHECKS_FILE_VERSION,
        checks: [
          { name: 'typecheck', command: 'npm run typecheck', parser: 'lines' },
          { name: 'lint', command: 'npm run lint', parser: 'lines' },
          { name: 'test', command: 'npm test -- --reporter=json', parser: 'vitest' }
        ]
      },
      null,
      2
    ),
    '```',
    '',
    'Non-web / custom CLI project (e.g. Godot, .NET, C++, or scripts):',
    '```json',
    JSON.stringify(
      {
        version: CHECKS_FILE_VERSION,
        checks: [
          {
            name: 'gdlint',
            command: 'gdlint scripts/',
            parser: 'lines',
            match: '^(?<file>[^:]+):(?<line>\\d+):\\s*(?<message>.+)$'
          },
          {
            name: 'godot-headless',
            command: 'godot --headless --quit --path .',
            parser: 'exit',
            timeoutSec: 120
          },
          {
            name: 'tests',
            command: `dotnet test --logger "junit;LogFilePath=${REPORT_DIR_TOKEN}/results.xml"`,
            parser: 'junit',
            report: `${REPORT_DIR_TOKEN}/results.xml`
          }
        ]
      },
      null,
      2
    ),
    '```',
    '',
    '### Authoring & running guidance',
    '- Built-in auto-detection only covers JS/TS (`package.json`), Python (`pyproject.toml`/`setup.cfg`/`requirements*.txt`), Rust (`Cargo.toml`), and Go (`go.mod`).',
    '- For Godot, .NET, C++, Unity, custom toolchains, or open-ended folders: inspect the project, verify candidate commands actually exist and run in this environment, and ask the user before writing `.kleron/checks.json` if there are no obvious automated checks.',
    '- Once `.kleron/checks.json` exists, prefer `kleron_run_checks` (or `kleron_task_in_review` for a bound card) over running configured check suites directly in a shell.'
  ].join('\n')
}

function buildSettingsContent(tokens: readonly string[]): string {
  const lines: string[] = [
    'Use `kleron_get_settings` (read-only) to inspect current values, defaults, enums, bounds, and `writableByAgent`.',
    'Use `kleron_change_settings` (`{ changes, reason }`) to propose changes to safe (`writableByAgent: true`) settings — every write shows a user approval card.',
    'Secret keys (API keys, tokens) are hidden and never returned or writable; security/permission-relaxing keys are read-only so you can check them and guide the user to toggle them manually in Settings.',
    ''
  ]

  for (const category of SETTINGS_SECTION_CATEGORIES) {
    const sections = SETTINGS_SECTIONS.filter((s) => {
      if (s.category !== category) return false
      if (tokens.length === 0) return true
      return matchesAllTokens(
        `${s.id} ${s.label} ${s.category} ${s.description} ${'keywords' in s ? s.keywords : ''}`,
        tokens
      )
    })
    if (sections.length === 0) continue
    lines.push(`### ${category}`)
    for (const s of sections) {
      lines.push(`- **${s.label}** (\`group: "${s.id}"\`): ${s.description}`)
    }
    lines.push('')
  }

  return lines.join('\n').trim()
}

const HELP_TOPICS: readonly HelpTopicSpec[] = [
  {
    id: 'overview',
    title: 'Kleron Overview',
    summary:
      'What Kleron is, Hub vs Spaces, Chat/Editor modes, and how agents inspect settings or help.',
    aliases: ['intro', 'getting-started', 'about', 'basics'],
    keywords: ['kleron', 'overview', 'hub', 'space', 'panels', 'electron', 'mcp', 'workflows'],
    relatedTopics: ['modes', 'panels', 'spaces', 'shortcuts'],
    buildContent: () =>
      [
        'Kleron is a local-first, panel-based desktop development workspace where you can work by hand, pair with AI agents in chat, or hand off kanban cards, backed by a git-tracked `.kleron/` kanban board and wiki.',
        '',
        '### Core concepts',
        '- **The Hub & Spaces**: The Hub is the home surface showing all your project Spaces and cross-space Hub chats. Switching between the Hub and a Space keeps the Space’s panel layout mounted.',
        '- **Experience Modes**: Lite (chat-first), Nimble (full dev workspace), and Advanced (multi-folder workspaces, widgets, agent preview control, delegation, Familiars).',
        '- **Chat Mode & Editor Mode**: Switch between Chat-centered and Editor-centered grids without losing open panels.',
        '- **Agent Self-Awareness**: Agents can query `kleron_help` for Kleron workflows, inspect non-secret settings with `kleron_get_settings`, and propose safe preference changes with approval-gated `kleron_change_settings`.',
        '',
        '### Quick navigation',
        '- Open the Command Palette (`commandPalette.toggle`) to jump to any panel, preset, file, or action.',
        '- Open Settings (`settings.toggle`) to configure appearance, agents, providers, shortcuts, and workspace behavior.'
      ].join('\n')
  },
  {
    id: 'modes',
    title: 'Experience Modes (Lite, Nimble, Advanced)',
    summary: 'What each Experience Mode turns on/off and how customizations survive mode switches.',
    aliases: ['experience-modes', 'experience', 'tiers', 'lite', 'nimble', 'advanced'],
    keywords: ['mode', 'lite', 'nimble', 'advanced', 'tier', 'defaults', 'customizations'],
    relatedTopics: ['overview', 'panels', 'settings'],
    buildContent: () => buildModesContent()
  },
  {
    id: 'panels',
    title: 'Panels, Presets & Layout',
    summary:
      'All panels, default slots, Experience Mode requirements, Layout Presets, Edge Rails, and Chat ↔ Editor mode.',
    aliases: ['layout', 'presets', 'rails', 'dockview', 'workspace-layout'],
    keywords: [
      'panel',
      'preset',
      'orchestration',
      'minimal',
      'writing',
      'designer',
      'agentic',
      'rail',
      'editor mode',
      'chat mode'
    ],
    relatedTopics: ['shortcuts', 'modes', 'spaces'],
    buildContent: buildPanelsContent
  },
  {
    id: 'shortcuts',
    title: 'Keyboard & Mouse Shortcuts',
    summary:
      'Default/customized keybindings by scope plus middle-click, Shift+middle-click, and workstream double-click.',
    aliases: ['keybindings', 'hotkeys', 'keys', 'mouse', 'navigation'],
    keywords: [
      'shortcut',
      'keybinding',
      'hotkey',
      'middle-click',
      'shift+middle-click',
      'auxclick',
      'double-click',
      'palette'
    ],
    relatedTopics: ['panels', 'settings'],
    buildContent: buildShortcutsContent
  },
  {
    id: 'spaces',
    title: 'The Hub & Spaces',
    summary:
      'Managing projects as Spaces, multi-folder workspaces, warm spaces, and cross-space Hub chats.',
    aliases: ['hub', 'projects', 'workspaces', 'multi-folder'],
    keywords: [
      'hub',
      'space',
      'project',
      'workspace',
      'multi-folder',
      'warm',
      'dispatch',
      'open',
      'create'
    ],
    relatedTopics: ['overview', 'panels', 'chat'],
    buildContent: () =>
      [
        '- **The Hub**: Your home dashboard across all projects. Toggle to/from the Hub (`spaces.goToHub`) without tearing down your active Space’s panel layout.',
        '- **Spaces**: Each open project lives in a Space with its own panel layout, chats, git repo, and `.kleron/` kanban/wiki. Kleron keeps recent Spaces warm (`hub.warmSpaces`) for instant switching.',
        '- **Multi-Folder Workspaces** (Advanced, `workspaces.enabled`): Add additional folders to a Space (`workspace.addFolder`); one folder is designated the PM root (owning `.kleron/`). Agents use `kleron_workspace_info` to see all roots.',
        '- **Hub Chats**: A chat started in the Hub can list Spaces (`kleron_spaces_list`) and dispatch bounded work to a specific Space (`kleron_space_dispatch`).',
        '- **Opening & Creating Projects**: Open existing folders (`project.open` / `kleron_open_project`) or scaffold a new git + kanban project (`kleron_create_project`).'
      ].join('\n')
  },
  {
    id: 'chat',
    title: 'Chat, Agents & Isolation',
    summary:
      'Supported agent CLIs/HTTP providers, git worktree isolation vs FAFO, permissions, effort, context cards, and voice.',
    aliases: ['agents', 'models', 'providers', 'worktrees', 'fafo', 'voice', 'speech'],
    keywords: [
      'chat',
      'claude',
      'codex',
      'cursor',
      'kiro',
      'antigravity',
      'ollama',
      'openrouter',
      'vercel',
      'worktree',
      'fafo',
      'effort',
      'permission',
      'context card',
      'rolodex',
      'voice',
      'tts',
      'stt'
    ],
    relatedTopics: ['delegation', 'spaces', 'settings'],
    buildContent: () =>
      [
        '### Supported Providers',
        '- **Agent CLIs / ACP**: Claude Code, Codex, Cursor, Kiro, Antigravity (each keeps its own CLI login).',
        '- **HTTP & Local Providers**: Ollama (local models), OpenRouter, Vercel AI Gateway.',
        '',
        '### Isolation (Worktrees vs FAFO)',
        '- By default (and always in Lite mode), code-changing chats run in an isolated git worktree (`wt/*`) so your working checkout stays untouched until you review and Apply changes.',
        '- **FAFO** (`chat.allowFafo`, Nimble+, manual Settings toggle): Lets a chat edit your checkout directly without a worktree.',
        '',
        '### Chat Productivity Features',
        '- **Permission Modes**: Control whether tools ask before running (`chat.permissionMode` / `chat.allowAutoPermission` are read-only for agents and changed manually in Settings → Chat).',
        '- **Effort Levels**: Tune reasoning effort per turn (capped by `chat.effortCeiling`; `max` and `ultracode` are Claude-only).',
        '- **Pinned Context Cards**: Pin files, cards, or wiki docs into a chat prompt (`contextCards.pinSelection`).',
        '- **Chat Groups & Search**: Organize chats into named groups (`kleron_chat_group_*`), read related chats — the chat this one was spun off from, its spin-offs, and its group (`kleron_chat_peek`), and full-text search past transcripts (`kleron_chat_search`).',
        '- **Chat Rolodex**: Quick-jump timeline markers for messages, tool rounds, plans, diffs, and artifacts (`chat.rolodex.enabled`).',
        '- **Voice**: Dictate prompts (Whisper / system STT) and read replies aloud (Piper / system TTS) under Settings → Voice.'
      ].join('\n')
  },
  {
    id: 'delegation',
    title: 'Delegation & Smart Routing',
    summary:
      'Offloading read/search/codegen subtasks to cheaper or local models via routing profiles and budgets.',
    aliases: ['delegator', 'routing', 'smart-routing', 'profiles'],
    keywords: [
      'delegate',
      'delegator',
      'smart routing',
      'profile',
      'tier',
      'budget',
      'allowBash',
      'ollama',
      'cheap'
    ],
    relatedTopics: ['chat', 'settings', 'squad'],
    buildContent: () =>
      [
        '- **Delegation** (`agents.delegator.enabled`, Advanced, manual Settings toggle): Exposes `kleron_delegate`, `kleron_delegate_await`, `kleron_delegate_status`, and `kleron_delegate_cancel` so an orchestrator agent can offload read-and-digest, search, or bounded authoring subtasks to cheaper or local models.',
        '- **Read-only by default**: Delegates only read/grep/list inside the workspace unless called with `needs: ["write"]`. Shell execution is blocked unless the user manually enables `agents.delegator.allowBash` in Settings → Delegation.',
        '- **Smart Routing** (`agents.delegator.router.enabled`): Automatically selects a model tier (`local`, `cheap`, `standard`, `strong`) based on `taskClass` (`read-digest`, `search`, `codegen`, `review`, `writing`, `reasoning`) and the active Routing Profile (e.g. profiles that exclude local GPU models).',
        '- **Budgets & Caps**: Session/daily USD budgets, iteration limits, and job timeouts live in Settings → Delegation (read-only for agents).'
      ].join('\n')
  },
  {
    id: 'kanban',
    title: 'Kanban, Workstreams & Checks',
    summary:
      'Git-tracked .kleron/ kanban board, Obsidian-compatible markdown cards, card kickoffs, automated In Review checks, and workstreams.',
    aliases: ['board', 'cards', 'workstreams', 'trackers', 'tasks'],
    keywords: [
      'kanban',
      'card',
      'board',
      'workstream',
      'checks',
      'checks.json',
      'in review',
      'kickoff',
      'jira',
      'github',
      'linear',
      'double-click'
    ],
    relatedTopics: ['checks', 'wiki', 'chat', 'shortcuts'],
    buildContent: () =>
      [
        '- **Git-tracked Board**: Cards live as Obsidian-compatible markdown files in `.kleron/` (or local-only storage via `kanban.defaultBoardStorage`).',
        '- **Card Kickoffs & Lifecycle**: Pin or kick off a card into a chat to work it on a dedicated branch/worktree. Agents use `kleron_kanban_*`, `kleron_task_status`, `kleron_task_in_review`, and `kleron_task_blocked`.',
        '- **Automated Checks (`.kleron/checks.json`)**: When configured, moving a bound card to In Review (`kleron_task_in_review`) automatically runs project checks (lint, typecheck, tests) and bounces the card back with a failure digest if anything fails. Call `kleron_help({ topic: "checks" })` for the full `.kleron/checks.json` schema and examples.',
        '- **Workstreams** (`workstreams.enabled`): Group cards into numbered workstreams (e.g. `WS64-4`). **Double-click a workstream header** in Kanban to open that workstream’s scoped board view.',
        '- **External Trackers** (Nimble+, `trackers.enabled`): Optionally pull/sync issues from Jira, GitHub, or Linear (configured manually in Settings → Kanban & Workstreams).'
      ].join('\n')
  },
  {
    id: 'checks',
    title: 'Project Checks (.kleron/checks.json)',
    summary:
      'Exact .kleron/checks.json schema, parsers, stages, blocking modes, examples, and kleron_run_checks behavior.',
    aliases: ['checks.json', 'check-config', 'verify', 'in-review-checks', 'check'],
    keywords: [
      'checks',
      'checks.json',
      '.kleron/checks.json',
      'schema',
      'parser',
      'exit',
      'lines',
      'junit',
      'sarif',
      'vitest',
      'jest',
      'match',
      'report',
      'reportDir',
      'blocking',
      'timeoutSec',
      'verify',
      'gate',
      'push',
      'kleron_run_checks',
      'godot'
    ],
    relatedTopics: ['kanban', 'panels', 'chat'],
    buildContent: buildChecksContent
  },
  {
    id: 'wiki',
    title: 'Wiki & Prose',
    summary:
      'Git-tracked .kleron/wiki/ vault with [[wikilinks]] and backlinks, plus the Prose markdown editor.',
    aliases: ['prose', 'docs', 'markdown', 'vault'],
    keywords: ['wiki', 'prose', 'wikilink', 'backlinks', 'markdown', 'toc', 'vault', 'notes'],
    relatedTopics: ['kanban', 'panels', 'shortcuts'],
    buildContent: () =>
      [
        '- **Project Wiki** (`.kleron/wiki/`, `wiki.enabled`): Git-tracked markdown documentation with `[[wikilinks]]`, backlinks, frontmatter metadata, and a Table of Contents.',
        '- **Prose Panel**: Dedicated markdown writing/reading panel with file Navigator, TOC rail, autosave, and optional Inline AI Actions (`prose.ai.enabled`). Configure whether markdown files open in Prose or Editor via `prose.openIn`.',
        '- **Agent Wiki Tools**: Agents can list, read, search, create, update, and open wiki docs (`kleron_wiki_*`, `kleron_open_doc`).',
        '- **Navigation**: Middle-click any wiki sidebar item or `[[wikilink]]` to focus/reuse a Wiki panel, or `Shift+middle-click` to open it in a new split.'
      ].join('\n')
  },
  {
    id: 'preview',
    title: 'Browser, Insights & Artifacts',
    summary:
      'Embedded dev server Browser, docked or standalone Insights console/network/storage tools, optional agent control, and interactive Artifacts.',
    aliases: ['insights', 'artifacts', 'browser', 'dev-server'],
    keywords: [
      'preview',
      'browser',
      'insights',
      'artifact',
      'screenshot',
      'console',
      'network',
      'dom',
      'evaluate',
      'zoom'
    ],
    relatedTopics: ['panels', 'settings'],
    buildContent: () =>
      [
        '- **Browser** (Nimble+, `panels.enabled.preview`): Formerly Preview. Runs and embeds your project’s dev server inside Kleron with zoom, viewport presets, element picker, screenshots, and docked Insights.',
        '- **Insights** (Nimble+, `panels.enabled.insights`): Live console logs, network requests, and storage paired with Browser — docked inside Browser by default (`browser.insightsDefaultDock`) or undockable to a standalone panel.',
        '- **Agent Browser Control** (Advanced, `agents.preview.control`, manual Settings toggle): Lets agents navigate, take screenshots, inspect DOM snapshots, and read console/network logs (`kleron_preview_*`). Executing JS (`agents.preview.allowEvaluate`) and clicking/typing (`agents.preview.allowInput`) require separate manual opt-ins and per-session approval.',
        '- **Artifacts** (Lite+, `artifacts.enabled`): Rich interactive HTML, SVG, Mermaid, or code documents published by agents (`kleron_create_artifact`) into the project artifact store, constrained by `artifacts.networkAllowlist`.'
      ].join('\n')
  },
  {
    id: 'squad',
    title: 'Familiars & Squad',
    summary:
      'Autonomous background domain agents, spend/concurrency caps, Hub threads, and Familiar Library.',
    aliases: ['familiars', 'familiar', 'background-agents'],
    keywords: [
      'familiar',
      'squad',
      'autonomous',
      'allowance',
      'quota',
      'library',
      'discord',
      'connector'
    ],
    relatedTopics: ['spaces', 'delegation', 'settings'],
    buildContent: () =>
      [
        '- **Familiars** (`familiar.enabled`, Advanced, off by default, manual Settings toggle): Autonomous background agents that own specific domains and work within strict weekly spend allowances, concurrency limits, and hard-line safety rules.',
        '- **Hub Threads & Jobs**: Talk to a Familiar in its Hub thread (or address it with `!name`); code changes run as bounded jobs in Space worktrees, never directly in the thread.',
        '- **Caps & Connectors**: Weekly USD allowance, max concurrent jobs, off-desk notifications, and Discord connector settings live in Settings → Squad (read-only for agents).'
      ].join('\n')
  },
  {
    id: 'settings',
    title: 'Settings & Agent Configuration Tools',
    summary:
      'All Settings tabs by category plus how kleron_get_settings and kleron_change_settings work.',
    aliases: ['preferences', 'config', 'configuration', 'mcp', 'security'],
    keywords: [
      'settings',
      'tab',
      'secret',
      'read-only',
      'write-gated',
      'approval',
      'mcp',
      'bridge'
    ],
    relatedTopics: ['modes', 'shortcuts', 'overview'],
    buildContent: buildSettingsContent
  }
]

const TOPIC_BY_ID = new Map<HelpTopicId, HelpTopicSpec>(HELP_TOPICS.map((t) => [t.id, t]))

function resolveTopic(raw: string): HelpTopicSpec | undefined {
  const needle = raw.trim().toLowerCase()
  if (!needle) return undefined
  const direct = TOPIC_BY_ID.get(needle as HelpTopicId)
  if (direct) return direct
  return HELP_TOPICS.find(
    (t) => t.aliases.some((a) => a.toLowerCase() === needle) || t.title.toLowerCase() === needle
  )
}

export const HELP_TOPIC_IDS: readonly HelpTopicId[] = HELP_TOPICS.map((t) => t.id)

export const kleronHelp = defineTool({
  name: 'kleron_help',
  description:
    'Look up Kleron’s built-in feature guide on demand (read-only, no approval required). ' +
    'Covers Experience Modes, panels & layout presets, keyboard and mouse shortcuts (including ' +
    'middle-click / Shift+middle-click), Hub & Spaces, Chat & Providers, Delegation, Kanban & ' +
    'Workstreams, Project Checks (.kleron/checks.json schema), Wiki & Prose, Live Preview & ' +
    'Artifacts, Familiars, and Settings groups. Call with no arguments for the topic index, with ' +
    '`topic` for a focused guide, or with `query` to search across features, panels, and shortcuts.',
  inputSchema: {
    topic: z
      .string()
      .optional()
      .describe(
        `Topic id or alias (${HELP_TOPIC_IDS.join(', ')}). Omit to list all topics or search broadly with \`query\`.`
      ),
    query: z
      .string()
      .optional()
      .describe(
        'Case-insensitive keyword search across topics, panels, shortcuts, and settings groups.'
      )
  },
  gate: gateAlways,
  async handler({ topic, query }) {
    const tokens = tokenize(query)

    if (!topic?.trim() && tokens.length === 0) {
      return textResult(
        JSON.stringify({
          topics: HELP_TOPICS.map((t) => ({
            id: t.id,
            title: t.title,
            summary: t.summary,
            aliases: t.aliases
          })),
          hint: 'Call kleron_help({ topic: "<id>" }) for a full section, or kleron_help({ query: "<keywords>" }) to search across panels, shortcuts, and guides. Use kleron_get_settings to inspect live setting values.'
        })
      )
    }

    if (topic?.trim()) {
      const resolved = resolveTopic(topic)
      if (resolved) {
        return textResult(
          JSON.stringify({
            topic: resolved.id,
            title: resolved.title,
            summary: resolved.summary,
            content: resolved.buildContent(tokens),
            relatedTopics: resolved.relatedTopics
          })
        )
      }
      // Unknown topic name: fall back to searching using it as a query if none was passed.
      const fallbackTokens = tokens.length > 0 ? tokens : tokenize(topic)
      const fallbackMatches = searchAll(fallbackTokens)
      if (fallbackMatches.sections.length === 0) {
        return textResult(
          JSON.stringify({
            error: `Unknown help topic "${topic}".`,
            availableTopics: HELP_TOPICS.map((t) => ({
              id: t.id,
              title: t.title,
              summary: t.summary
            }))
          }),
          true
        )
      }
      return textResult(
        JSON.stringify({
          note: `No exact topic "${topic}"; showing search matches instead.`,
          availableTopics: HELP_TOPIC_IDS,
          ...fallbackMatches
        })
      )
    }

    const result = searchAll(tokens)
    return textResult(
      JSON.stringify({
        query: query?.trim(),
        ...result,
        ...(result.sections.length === 0
          ? {
              availableTopics: HELP_TOPICS.map((t) => ({
                id: t.id,
                title: t.title,
                summary: t.summary
              }))
            }
          : {})
      })
    )
  }
})

function searchAll(tokens: readonly string[]): {
  sections: { topic: HelpTopicId; title: string; summary: string; content: string }[]
  matchedPanels: { id: string; title: string; defaultSlot: string; minTier: string }[]
  matchedShortcuts: { action: string; scope: string; keybinding: string }[]
} {
  const sections: { topic: HelpTopicId; title: string; summary: string; content: string }[] = []

  for (const spec of HELP_TOPICS) {
    const metaHaystack = [
      spec.id,
      spec.title,
      spec.summary,
      ...spec.aliases,
      ...spec.keywords
    ].join(' ')
    const fullContent = spec.buildContent([])
    const matchesMeta = matchesAllTokens(metaHaystack, tokens)
    const matchesBody = matchesAllTokens(fullContent, tokens)
    if (matchesMeta || matchesBody) {
      sections.push({
        topic: spec.id,
        title: spec.title,
        summary: spec.summary,
        // Narrow dynamic topics (panels/shortcuts/settings) by tokens when matched via body
        content:
          spec.id === 'shortcuts' || spec.id === 'panels' || spec.id === 'settings'
            ? spec.buildContent(matchesMeta ? [] : tokens)
            : fullContent
      })
    }
  }

  const matchedPanels = Object.values(PANEL_METADATA)
    .filter((p) => !p.internal)
    .filter((p) =>
      matchesAllTokens(
        [
          p.id,
          p.title,
          p.defaultSlot,
          p.minTier,
          p.featureKey ?? '',
          ...(p.keywords ?? []),
          PANEL_DESCRIPTIONS[p.id] ?? ''
        ].join(' '),
        tokens
      )
    )
    .map((p) => ({
      id: p.id,
      title: p.title,
      defaultSlot: p.defaultSlot,
      minTier: p.minTier
    }))

  const overrides = readShortcutOverrides()
  const platform = process.platform
  const matchedShortcuts: { action: string; scope: string; keybinding: string }[] = []
  for (const action of Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]) {
    const raw = action in overrides ? overrides[action] : getDefaultShortcut(action, platform)
    const keybinding = raw ? formatShortcut(raw, platform) : '(unbound)'
    const scope = getShortcutScope(action)
    const scopeLabel = SHORTCUT_SCOPE_LABELS[scope]
    if (matchesAllTokens(`${action} ${scope} ${scopeLabel} ${keybinding}`, tokens)) {
      matchedShortcuts.push({ action, scope: scopeLabel, keybinding })
    }
  }

  return {
    sections: sections.slice(0, 4),
    matchedPanels,
    matchedShortcuts: matchedShortcuts.slice(0, 20)
  }
}
