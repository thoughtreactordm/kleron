/**
 * Lightweight Blueprint schema, validation helpers, and the 6 built-in Blueprints (Spec HB21).
 * Pure and Electron-free so main, renderer, and Vitest can import it directly.
 */

export type BlueprintId = string

export const BLUEPRINT_CATEGORIES = [
  'Software',
  'Hardware',
  'Interactive',
  'Writing',
  'General',
  'Custom'
] as const

export type BlueprintCategory = (typeof BLUEPRINT_CATEGORIES)[number]

export const BLUEPRINT_LAYOUT_PRESETS = [
  'Standard',
  'Agentic',
  'Designer',
  'Minimal',
  'Writing'
] as const

export type BlueprintLayoutPreset = (typeof BLUEPRINT_LAYOUT_PRESETS)[number]

export interface BlueprintWikiSeed {
  title: string
  slug: string
  content: string
}

export interface BlueprintKanbanSeed {
  title: string
  status?: string
  labels?: string[]
}

export interface BlueprintDefinition {
  id: BlueprintId
  name: string
  tagline: string
  category: BlueprintCategory
  icon: string
  builtin: boolean
  recommendedPreset: BlueprintLayoutPreset
  recommendedPanels: string[]
  gitignore: string
  agentsMd: string
  setupPlaybook: string
  wikiSeed: BlueprintWikiSeed[]
  kanbanSeed: BlueprintKanbanSeed[]
  sourceSpace?: string
  filePath?: string
  createdAt?: string
}

export interface SaveSpaceAsBlueprintInput {
  name: string
  tagline: string
  icon?: string
  category?: BlueprintCategory
  layoutPreset?: string
  panels?: string[]
  setupPlaybook?: string
  spacePath?: string
  sourceSpace?: string
}

export const BlueprintSchema = {
  version: 1,
  categories: BLUEPRINT_CATEGORIES,
  layoutPresets: BLUEPRINT_LAYOUT_PRESETS,
  requiredFields: [
    'id',
    'name',
    'tagline',
    'category',
    'icon',
    'recommendedPreset',
    'recommendedPanels',
    'gitignore',
    'agentsMd',
    'setupPlaybook',
    'wikiSeed',
    'kanbanSeed'
  ] as const
} as const

export type BlueprintValidationResult =
  { ok: true; blueprint: BlueprintDefinition } | { ok: false; errors: string[] }

const VALID_CATEGORIES = new Set<string>(BLUEPRINT_CATEGORIES)
const VALID_PRESETS = new Set<string>(BLUEPRINT_LAYOUT_PRESETS)

/** Normalize layout presets, mapping legacy `'Orchestration'` to `'Standard'`. */
export function normalizeBlueprintLayoutPreset(value: unknown): BlueprintLayoutPreset | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === 'Orchestration') return 'Standard'
  return VALID_PRESETS.has(trimmed) ? (trimmed as BlueprintLayoutPreset) : null
}

/** Convert a blueprint name or id into a safe filesystem slug (lowercase ASCII + hyphens). */
export function slugifyBlueprintId(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Validate and normalize an untrusted blueprint payload (e.g. from `~/.kleron/blueprints/*.json`). */
export function validateBlueprint(raw: unknown): BlueprintValidationResult {
  if (!isPlainObject(raw)) {
    return { ok: false, errors: ['Blueprint must be a JSON object.'] }
  }

  const errors: string[] = []

  const id = typeof raw.id === 'string' ? slugifyBlueprintId(raw.id) : ''
  if (!id) errors.push('`id` must be a non-empty alphanumeric slug.')

  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (!name) errors.push('`name` must be a non-empty string.')

  const tagline = typeof raw.tagline === 'string' ? raw.tagline.trim() : null
  if (tagline === null) errors.push('`tagline` must be a string.')

  const category =
    typeof raw.category === 'string' && VALID_CATEGORIES.has(raw.category)
      ? (raw.category as BlueprintCategory)
      : null
  if (!category) {
    errors.push(`\`category\` must be one of: ${BLUEPRINT_CATEGORIES.join(', ')}.`)
  }

  const icon = typeof raw.icon === 'string' ? raw.icon.trim() : ''
  if (!icon) errors.push('`icon` must be a non-empty string.')

  if (raw.builtin !== undefined && typeof raw.builtin !== 'boolean') {
    errors.push('`builtin` must be a boolean when provided.')
  }

  const recommendedPreset = normalizeBlueprintLayoutPreset(raw.recommendedPreset)
  if (!recommendedPreset) {
    errors.push(
      `\`recommendedPreset\` must be one of: ${BLUEPRINT_LAYOUT_PRESETS.join(', ')} (or legacy "Orchestration").`
    )
  }

  const recommendedPanels: string[] = []
  if (!Array.isArray(raw.recommendedPanels)) {
    errors.push('`recommendedPanels` must be an array of strings.')
  } else {
    for (let i = 0; i < raw.recommendedPanels.length; i++) {
      const entry = raw.recommendedPanels[i]
      if (typeof entry !== 'string' || !entry.trim()) {
        errors.push(`\`recommendedPanels[${i}]\` must be a non-empty string.`)
      } else {
        recommendedPanels.push(entry.trim())
      }
    }
  }

  const gitignore = typeof raw.gitignore === 'string' ? raw.gitignore : null
  if (gitignore === null) errors.push('`gitignore` must be a string.')

  const agentsMd = typeof raw.agentsMd === 'string' ? raw.agentsMd : null
  if (agentsMd === null) errors.push('`agentsMd` must be a string.')

  const setupPlaybook = typeof raw.setupPlaybook === 'string' ? raw.setupPlaybook : null
  if (setupPlaybook === null) errors.push('`setupPlaybook` must be a string.')

  const wikiSeed: BlueprintWikiSeed[] = []
  if (!Array.isArray(raw.wikiSeed)) {
    errors.push('`wikiSeed` must be an array.')
  } else {
    for (let i = 0; i < raw.wikiSeed.length; i++) {
      const entry = raw.wikiSeed[i]
      if (!isPlainObject(entry)) {
        errors.push(`\`wikiSeed[${i}]\` must be an object.`)
        continue
      }
      const title = typeof entry.title === 'string' ? entry.title.trim() : ''
      const slug = typeof entry.slug === 'string' ? slugifyBlueprintId(entry.slug) : ''
      const content = typeof entry.content === 'string' ? entry.content : null
      if (!title || !slug || content === null) {
        errors.push(
          `\`wikiSeed[${i}]\` must have non-empty \`title\`, \`slug\`, and string \`content\`.`
        )
      } else {
        wikiSeed.push({ title, slug, content })
      }
    }
  }

  const kanbanSeed: BlueprintKanbanSeed[] = []
  if (!Array.isArray(raw.kanbanSeed)) {
    errors.push('`kanbanSeed` must be an array.')
  } else {
    for (let i = 0; i < raw.kanbanSeed.length; i++) {
      const entry = raw.kanbanSeed[i]
      if (!isPlainObject(entry)) {
        errors.push(`\`kanbanSeed[${i}]\` must be an object.`)
        continue
      }
      const title = typeof entry.title === 'string' ? entry.title.trim() : ''
      if (!title) {
        errors.push(`\`kanbanSeed[${i}].title\` must be a non-empty string.`)
        continue
      }
      if (entry.status !== undefined && typeof entry.status !== 'string') {
        errors.push(`\`kanbanSeed[${i}].status\` must be a string when provided.`)
        continue
      }
      if (
        entry.labels !== undefined &&
        (!Array.isArray(entry.labels) || !entry.labels.every((l) => typeof l === 'string'))
      ) {
        errors.push(`\`kanbanSeed[${i}].labels\` must be a string array when provided.`)
        continue
      }
      const card: BlueprintKanbanSeed = { title }
      if (typeof entry.status === 'string' && entry.status.trim()) card.status = entry.status.trim()
      if (Array.isArray(entry.labels) && entry.labels.length > 0) {
        card.labels = entry.labels.map((l) => l.trim()).filter(Boolean)
      }
      kanbanSeed.push(card)
    }
  }

  if (raw.sourceSpace !== undefined && typeof raw.sourceSpace !== 'string') {
    errors.push('`sourceSpace` must be a string when provided.')
  }
  if (raw.filePath !== undefined && typeof raw.filePath !== 'string') {
    errors.push('`filePath` must be a string when provided.')
  }
  if (raw.createdAt !== undefined && typeof raw.createdAt !== 'string') {
    errors.push('`createdAt` must be a string when provided.')
  }

  if (errors.length > 0) return { ok: false, errors }

  const blueprint: BlueprintDefinition = {
    id,
    name,
    tagline: tagline!,
    category: category!,
    icon,
    builtin: Boolean(raw.builtin),
    recommendedPreset: recommendedPreset!,
    recommendedPanels,
    gitignore: gitignore!,
    agentsMd: agentsMd!,
    setupPlaybook: setupPlaybook!,
    wikiSeed,
    kanbanSeed,
    ...(typeof raw.sourceSpace === 'string' && raw.sourceSpace.trim()
      ? { sourceSpace: raw.sourceSpace.trim() }
      : {}),
    ...(typeof raw.filePath === 'string' && raw.filePath.trim()
      ? { filePath: raw.filePath.trim() }
      : {}),
    ...(typeof raw.createdAt === 'string' && raw.createdAt.trim()
      ? { createdAt: raw.createdAt.trim() }
      : {})
  }

  return { ok: true, blueprint }
}

export const BUILT_IN_BLUEPRINTS: readonly BlueprintDefinition[] = [
  {
    id: 'web',
    name: 'Web App',
    tagline: 'Preview-first layout with live browser checks and accessibility conventions.',
    category: 'Software',
    icon: 'i-tabler-world',
    builtin: true,
    recommendedPreset: 'Designer',
    recommendedPanels: ['Explorer', 'Editor', 'Preview', 'Terminal'],
    gitignore:
      [
        'node_modules/',
        'dist/',
        'build/',
        '.output/',
        '.next/',
        '.nuxt/',
        '.svelte-kit/',
        'coverage/',
        '.env',
        '.env.local',
        '.env.*.local',
        '*.log',
        '.DS_Store',
        'Thumbs.db'
      ].join('\n') + '\n',
    agentsMd: `# AGENTS.md

## Project Focus
Web application workspace. Keep the UI responsive, accessible, and verified in Kleron's live Preview panel before calling work done.

## Conventions
- Prefer the chosen framework and design-system primitives over one-off custom CSS.
- Check both desktop and narrow viewports plus keyboard navigation and contrast when changing UI.
- Never hardcode secrets or API keys in client bundles; keep environment configuration in \`.env.local\` (gitignored) with safe example keys in \`.env.example\`.
- Run lint, typecheck, and unit tests before wrapping up a task.
`,
    setupPlaybook:
      'Confirm the preferred frontend stack (framework, package manager, styling) if not already mentioned in chat. Scaffold a fresh project using its official CLI in the terminal rather than copying stale boilerplate, configure `.kleron/checks.json` for lint/typecheck/tests, and verify the dev server renders cleanly in the Preview panel.',
    wikiSeed: [
      {
        slug: 'architecture',
        title: 'Architecture & Stack',
        content:
          '# Architecture & Stack\n\nRecord the chosen framework, routing, state management, and deployment target here as the app takes shape.\n'
      },
      {
        slug: 'design-notes',
        title: 'Design & Accessibility Notes',
        content:
          '# Design & Accessibility Notes\n\nCapture visual tokens, responsive breakpoints, and accessibility invariants checked in the Preview panel.\n'
      }
    ],
    kanbanSeed: [
      { title: 'Choose stack and scaffold fresh web app', status: 'todo', labels: ['setup'] },
      { title: 'Verify dev server and live reload in Preview', status: 'todo', labels: ['setup'] },
      { title: 'Configure lint, typecheck, and test checks', status: 'todo', labels: ['quality'] }
    ]
  },
  {
    id: 'embedded',
    name: 'Embedded & Electronics',
    tagline: 'Serial-ready setup for ESP32, RP2040, Arduino, or STM32 firmware.',
    category: 'Hardware',
    icon: 'i-tabler-cpu',
    builtin: true,
    recommendedPreset: 'Agentic',
    recommendedPanels: ['Explorer', 'Editor', 'Terminal', 'Wiki'],
    gitignore:
      [
        '.pio/',
        'build/',
        'cmake-build-*/',
        'sdkconfig.old',
        '*.bin',
        '*.elf',
        '*.hex',
        '*.uf2',
        '*.map',
        '.vscode/.browse.c_cpp.db*',
        '.DS_Store',
        'Thumbs.db'
      ].join('\n') + '\n',
    agentsMd: `# AGENTS.md

## Project Focus
Embedded firmware & electronics workspace.

## Hardware Safety Rules
- **Always ask explicit user approval** before flashing firmware, erasing memory, or writing to serial/USB device ports (e.g. \`/dev/ttyUSB*\`, \`/dev/ttyACM*\`, \`COM*\`).
- Never assume pin assignments, voltage levels (3.3V vs 5V), or board revisions — verify against \`.kleron/wiki/pinout.md\`.
- Keep pure domain logic (DSP, protocol framing, state machines) decoupled from HAL drivers so it can run in fast host-side unit tests.
- Document every pin change, peripheral bus, and build flag in the project wiki.
`,
    setupPlaybook:
      'Confirm the target board/MCU (e.g. ESP32-S3, RP2040, STM32) and toolchain (PlatformIO, ESP-IDF, Pico SDK, Embassy Rust, Arduino CLI). Initialize the fresh project config with the chosen toolchain, fill in `.kleron/wiki/pinout.md` with board pins and power notes, and verify a clean compile build before requesting permission to flash hardware.',
    wikiSeed: [
      {
        slug: 'pinout',
        title: 'Pinout & Wiring Map',
        content:
          '# Pinout & Wiring Map\n\n| Signal | GPIO / Pin | Direction | Voltage / Notes |\n| --- | --- | --- | --- |\n| TBD | - | - | Document connections before powering hardware |\n'
      },
      {
        slug: 'hardware-notes',
        title: 'Board, Power & Flashing Notes',
        content:
          '# Board, Power & Flashing Notes\n\nDocument the exact board revision, serial port, baud rate, and build/flash commands here.\n'
      }
    ],
    kanbanSeed: [
      {
        title: 'Confirm target MCU and initialize firmware toolchain',
        status: 'todo',
        labels: ['hardware']
      },
      { title: 'Document pinout and wiring map in wiki', status: 'todo', labels: ['docs'] },
      {
        title: 'Verify clean firmware build and serial monitor',
        status: 'todo',
        labels: ['firmware']
      }
    ]
  },
  {
    id: 'game',
    name: 'Game Dev',
    tagline: 'Design-doc wiki, milestone board, and clean ignores for Godot, Bevy, or Three.js.',
    category: 'Interactive',
    icon: 'i-tabler-device-gamepad-2',
    builtin: true,
    recommendedPreset: 'Agentic',
    recommendedPanels: ['Explorer', 'Editor', 'Kanban', 'Terminal'],
    gitignore:
      [
        '.godot/',
        '.import/',
        'target/',
        'build/',
        'dist/',
        'exports/',
        'node_modules/',
        '*.tmp',
        '.DS_Store',
        'Thumbs.db'
      ].join('\n') + '\n',
    agentsMd: `# AGENTS.md

## Project Focus
Interactive game development workspace.

## Conventions
- Keep gameplay rules, simulation state, and progression math decoupled from rendering and engine glue so core mechanics stay testable.
- Respect frame-budget constraints: avoid unnecessary per-frame allocations in hot loops.
- Keep \`.kleron/wiki/game-design-doc.md\` and asset license/attribution notes current as mechanics evolve.
- Never commit engine cache folders or large generated export binaries.
`,
    setupPlaybook:
      'Confirm the game engine or runtime (Godot, Bevy, Love2D, Three.js, Phaser, etc.) and target platform. Scaffold a fresh project with the engine’s standard layout, outline the core loop in `.kleron/wiki/game-design-doc.md`, and set up a first playable vertical slice milestone on the Kanban board.',
    wikiSeed: [
      {
        slug: 'game-design-doc',
        title: 'Game Design Document',
        content:
          '# Game Design Document\n\n## High Concept\n\n## Core Loop\n\n## Controls & Feel\n\n## First Playable Milestone\n'
      },
      {
        slug: 'art-and-audio',
        title: 'Art Direction & Asset Pipeline',
        content:
          '# Art Direction & Asset Pipeline\n\nTrack visual style references, resolution/scale targets, audio formats, and third-party asset attributions here.\n'
      }
    ],
    kanbanSeed: [
      { title: 'Choose engine and scaffold fresh game project', status: 'todo', labels: ['setup'] },
      { title: 'Outline core loop in Game Design Document', status: 'todo', labels: ['design'] },
      { title: 'Build first playable vertical slice', status: 'todo', labels: ['milestone'] }
    ]
  },
  {
    id: 'cli',
    name: 'CLI / Systems Tool',
    tagline: 'Minimal terminal-forward space for Rust, Go, Python, or TypeScript tools.',
    category: 'Software',
    icon: 'i-tabler-terminal-2',
    builtin: true,
    recommendedPreset: 'Minimal',
    recommendedPanels: ['Explorer', 'Editor', 'Terminal'],
    gitignore:
      [
        'target/',
        'dist/',
        'build/',
        'bin/',
        '__pycache__/',
        '.venv/',
        'node_modules/',
        'coverage/',
        '*.log',
        '.DS_Store',
        'Thumbs.db'
      ].join('\n') + '\n',
    agentsMd: `# AGENTS.md

## Project Focus
Command-line / systems tool workspace.

## Conventions
- Write machine-readable output to \`stdout\` and human diagnostics/errors to \`stderr\`.
- Return explicit, documented exit codes and ship clear \`--help\` output (and \`--json\` where structured output helps scripting).
- Write tests around argument parsing, edge-case inputs, and error exit paths before adding features.
- Keep startup fast and dependencies lean.
`,
    setupPlaybook:
      'Confirm the implementation language (Rust, Go, Python, TypeScript/Node, Zig, etc.) and distribution target. Initialize a fresh project using the language’s official CLI (`cargo init`, `go mod init`, `uv init`, `npm init`), document the command contract in `.kleron/wiki/cli-spec.md`, and add an end-to-end CLI smoke test.',
    wikiSeed: [
      {
        slug: 'cli-spec',
        title: 'Command Interface & Exit Codes',
        content:
          '# Command Interface & Exit Codes\n\nDocument subcommands, flags, environment variables, and exit code semantics here.\n'
      },
      {
        slug: 'release-checklist',
        title: 'Packaging & Release Checklist',
        content:
          '# Packaging & Release Checklist\n\nTrack target platforms, versioning, checksums, and publish commands here.\n'
      }
    ],
    kanbanSeed: [
      { title: 'Initialize language toolchain and test runner', status: 'todo', labels: ['setup'] },
      { title: 'Define command flags and exit-code contract', status: 'todo', labels: ['spec'] },
      { title: 'Add end-to-end CLI smoke tests', status: 'todo', labels: ['quality'] }
    ]
  },
  {
    id: 'writing',
    name: 'Writing & Knowledge',
    tagline: 'Quiet prose and linked markdown vault for specs, research, or long-form drafts.',
    category: 'Writing',
    icon: 'i-tabler-book-2',
    builtin: true,
    recommendedPreset: 'Writing',
    recommendedPanels: ['Wiki', 'Editor'],
    gitignore: ['exports/', 'dist/', '*.tmp', '*.bak', '.DS_Store', 'Thumbs.db'].join('\n') + '\n',
    agentsMd: `# AGENTS.md

## Project Focus
Writing, research, and knowledge workspace.

## Editorial Guidelines
- Preserve the author's voice and cadence; tighten prose without flattening style or inventing facts.
- Connect related notes and drafts using \`[[wikilinks]]\` inside \`.kleron/wiki/\`.
- Keep citations, sources, and open questions explicit rather than silently smoothing over gaps.
- Avoid introducing build toolchains or code scaffolding unless the author explicitly asks for one.
`,
    setupPlaybook:
      'Confirm the format (long-form draft, technical specs, research vault, or documentation series) and audience. Organize initial outline and editorial voice notes in `.kleron/wiki/` without adding unnecessary developer scaffolding.',
    wikiSeed: [
      {
        slug: 'outline',
        title: 'Outline & Structure',
        content: '# Outline & Structure\n\n## Audience & Goal\n\n## Sections\n\n## Open Questions\n'
      },
      {
        slug: 'voice-and-style',
        title: 'Editorial Voice & Style Guide',
        content:
          '# Editorial Voice & Style Guide\n\nNote preferred tone, terminology conventions, and phrasing to avoid.\n'
      }
    ],
    kanbanSeed: [
      { title: 'Define scope and audience in Outline', status: 'todo', labels: ['writing'] },
      { title: 'Capture editorial voice and reference notes', status: 'todo', labels: ['writing'] },
      { title: 'Draft first section or chapter', status: 'todo', labels: ['draft'] }
    ]
  },
  {
    id: 'blank',
    name: 'Blank Space',
    tagline: 'Clean workspace with .kleron/ structure and zero assumptions.',
    category: 'General',
    icon: 'i-tabler-box',
    builtin: true,
    recommendedPreset: 'Standard',
    recommendedPanels: ['Explorer', 'Editor'],
    gitignore: ['.env', '.env.local', '*.log', '.DS_Store', 'Thumbs.db'].join('\n') + '\n',
    agentsMd: `# AGENTS.md

## Project Overview
Add a short summary of what this space builds, key commands, and working conventions as the project grows.
`,
    setupPlaybook:
      'Ask what the user wants to build in this space, then tailor the folder layout, tooling, wiki notes, and checks to match without imposing a preset stack.',
    wikiSeed: [
      {
        slug: 'index',
        title: 'Space Overview',
        content: '# Space Overview\n\nNotes, decisions, and links for this space.\n'
      }
    ],
    kanbanSeed: [{ title: 'Define project goals and first milestones', status: 'todo' }]
  }
]

export const BUILT_IN_BLUEPRINT_IDS: ReadonlySet<string> = new Set(
  BUILT_IN_BLUEPRINTS.map((bp) => bp.id)
)
