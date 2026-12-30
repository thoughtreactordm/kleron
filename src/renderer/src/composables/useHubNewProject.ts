// Singleton state and pure inference helpers for the conversational Hub New Project flow
// (Spec HB21, HB22). Kept free of `.vue` imports so node-only tests can import it directly.

import { computed, ref, type ComputedRef } from 'vue'
import type { BlueprintDefinition } from '@shared/blueprints'
import { slugifyProjectName } from '@shared/projectCreate'
import { atHub } from './hubState'

const isOpenState = ref(false)
const initialPromptState = ref('')

export interface HubNewProjectApi {
  isOpen: ComputedRef<boolean>
  initialPrompt: ComputedRef<string>
  open: (prompt?: string) => void
  close: () => void
}

export function useHubNewProject(): HubNewProjectApi {
  function open(prompt?: string): void {
    initialPromptState.value = prompt?.trim() ?? ''
    isOpenState.value = true
    atHub.value = true
  }

  function close(): void {
    isOpenState.value = false
    initialPromptState.value = ''
  }

  return {
    isOpen: computed(() => isOpenState.value),
    initialPrompt: computed(() => initialPromptState.value),
    open,
    close
  }
}

const BLUEPRINT_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  embedded: [
    'esp32',
    'rp2040',
    'pico',
    'stm32',
    'arduino',
    'firmware',
    'sensor',
    'gpio',
    'iot',
    'pcb',
    'led',
    'lamp',
    'hardware',
    'microcontroller',
    'robot',
    'serial',
    'platformio',
    'embassy',
    'electronics',
    'uart',
    'i2c',
    'spi'
  ],
  game: [
    'game',
    'godot',
    'bevy',
    'three.js',
    'threejs',
    'phaser',
    'rpg',
    'platformer',
    'shader',
    'sprite',
    'physics',
    'unity',
    'love2d',
    'roguelike',
    'dungeon',
    'puzzle',
    'arcade',
    'multiplayer'
  ],
  cli: [
    'cli',
    'command-line',
    'command line',
    'terminal',
    'daemon',
    'tool',
    'utility',
    'rust',
    'cargo',
    'golang',
    'script',
    'binary',
    'parser',
    'linter',
    'systems',
    'shell'
  ],
  writing: [
    'book',
    'novel',
    'essay',
    'docs',
    'documentation',
    'notes',
    'research',
    'spec',
    'article',
    'blog',
    'draft',
    'journal',
    'writing',
    'knowledge',
    'wiki',
    'story',
    'worldbuilding',
    'manuscript',
    'handbook'
  ],
  web: [
    'web',
    'site',
    'website',
    'app',
    'dashboard',
    'vue',
    'nuxt',
    'react',
    'next',
    'svelte',
    'frontend',
    'tailwind',
    'landing',
    'saas',
    'portal',
    'html',
    'css',
    'storefront',
    'webapp'
  ]
}

const LEADING_FILLER =
  /^(?:please\s+)?(?:help\s+me\s+)?(?:i(?:'d|\s+would|\s+want)?\s+(?:like\s+)?to\s+)?(?:start|build|create|make|scaffold|spin\s+up|new)\s+(?:a|an|my|the|new)?\s*/i

const TRAILING_PATH_CLAUSE =
  /\s+(?:in|at|into|under|to)\s+(?:the\s+)?(?:folder|directory|dir|path)?\s*["'`]?(?:~\/|\/|[A-Za-z]:[\\/])[^\s"'`]+["'`]?.*$/i

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'for',
  'with',
  'using',
  'that',
  'which',
  'and',
  'or',
  'to',
  'of',
  'in',
  'on',
  'my',
  'new',
  'project',
  'space'
])

function toTitleCase(raw: string): string {
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      if (/^[A-Z0-9]{2,}$/.test(word)) return word
      return word.charAt(0).toUpperCase() + word.slice(1)
    })
    .join(' ')
}

/**
 * Extracts a custom folder path stated naturally in chat (e.g. `in ~/Code/my-app` or `/tmp/demo`).
 * Returns null if the message contains no explicit path.
 */
export function extractCustomPathFromMessage(message: string): string | null {
  const trimmed = message.trim()
  if (!trimmed) return null

  const directed =
    /(?:^|\s)(?:in|at|into|under|to|folder|directory|dir|path)\s+(?:the\s+)?["'`]?((?:~\/|\/|[A-Za-z]:[\\/])[^\s"'`,;!?]+)["'`]?/i.exec(
      trimmed
    )
  if (directed?.[1]) {
    return directed[1].replace(/[.,;)]+$/, '')
  }

  const standalone = /(?:^|\s)["'`]?((?:~\/|\/|[A-Za-z]:[\\/])[^\s"'`,;!?]+)["'`]?/.exec(trimmed)
  if (standalone?.[1]) {
    const candidate = standalone[1].replace(/[.,;)]+$/, '')
    if (candidate.length > 2) return candidate
  }

  return null
}

/** Infer a concise, human-readable project name from a natural-language description. */
export function inferProjectNameFromDescription(description: string): string {
  const trimmed = description.trim()
  if (!trimmed) return 'New Project'

  const explicit =
    /(?:called|named)\s+["'`]?([A-Za-z0-9][A-Za-z0-9 _-]{1,40})["'`]?(?:$|[.,;!?]|\s+(?:for|with|in|at|using|to|that)\b)/i.exec(
      trimmed
    )
  if (explicit?.[1]) {
    const clean = explicit[1].trim()
    if (clean) return toTitleCase(clean)
  }

  const cleaned = trimmed
    .replace(TRAILING_PATH_CLAUSE, '')
    .replace(LEADING_FILLER, '')
    .replace(/["'`]/g, '')
    .split(/[.!?\n]/)[0]
    ?.trim()

  if (!cleaned) return 'New Project'

  const words = cleaned
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

  const meaningful: string[] = []
  for (const word of words) {
    if (meaningful.length === 0 && STOP_WORDS.has(word.toLowerCase())) continue
    if (meaningful.length >= 2 && STOP_WORDS.has(word.toLowerCase())) break
    meaningful.push(word)
    if (meaningful.length >= 3) break
  }

  if (meaningful.length === 0) return 'New Project'
  return toTitleCase(meaningful.join(' '))
}

/** Default display path shown on the launch card before creation (`~/Projects/<slug>`). */
export function inferDefaultDisplayPath(name: string): string {
  return `~/Projects/${slugifyProjectName(name)}`
}

/** Match the best Blueprint (built-in or custom) for a user's project description. */
export function matchBlueprintFromText(
  text: string,
  blueprints: readonly BlueprintDefinition[]
): BlueprintDefinition | null {
  const lower = text.trim().toLowerCase()
  if (!lower || blueprints.length === 0) return null

  let best: BlueprintDefinition | null = null
  let bestScore = 0

  for (const bp of blueprints) {
    let score = 0
    const idLower = bp.id.toLowerCase()
    const nameLower = bp.name.toLowerCase()

    if (idLower !== 'blank' && new RegExp(`\\b${escapeRegex(idLower)}\\b`, 'i').test(lower)) {
      score += 5
    }
    if (nameLower && lower.includes(nameLower)) {
      score += 6
    }

    const keywords = BLUEPRINT_KEYWORDS[bp.id]
    if (keywords) {
      for (const kw of keywords) {
        if (kw.includes('.') || kw.includes(' ')) {
          if (lower.includes(kw)) score += 3
        } else if (new RegExp(`\\b${escapeRegex(kw)}\\b`, 'i').test(lower)) {
          score += 3
        }
      }
    }

    // Score custom blueprints by matching meaningful words from their name/tagline/category.
    if (!bp.builtin) {
      const customTokens = `${bp.name} ${bp.tagline} ${bp.category}`
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3 && !STOP_WORDS.has(t))
      for (const token of new Set(customTokens)) {
        if (new RegExp(`\\b${escapeRegex(token)}\\b`, 'i').test(lower)) score += 2
      }
    }

    if (score > bestScore) {
      bestScore = score
      best = bp
    }
  }

  return bestScore > 0 ? best : null
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Dynamically summarize a Blueprint's seeded starter files (never hardcoded). */
export function formatBlueprintStarterSummary(bp: BlueprintDefinition): string {
  const parts: string[] = []
  const cardCount = bp.kanbanSeed.length
  if (cardCount > 0) {
    parts.push(`${cardCount} starter ${cardCount === 1 ? 'card' : 'cards'}`)
  }
  const wikiCount = bp.wikiSeed.length
  if (wikiCount > 0) {
    parts.push(`${wikiCount} wiki ${wikiCount === 1 ? 'doc' : 'docs'}`)
  }
  if (bp.agentsMd.trim()) {
    parts.push('AGENTS.md')
  }
  if (bp.gitignore.trim()) {
    parts.push('.gitignore')
  }
  return parts.length > 0 ? parts.join(' · ') : '.kleron/ workspace'
}
