/**
 * Display labels and icons for each AgentBrand, the single source of truth. Import these rather
 * than declaring a local BRAND_LABELS or BRAND_ICONS map: local copies drifted and left
 * openrouter, kimi and antigravity under raw keys.
 */

import type { AgentBrand } from './adapters/types'
import type { TailwindPaletteColor } from './uiColors'

/** Display name shown in a picker's group heading / fallback label. */
export const AGENT_BRAND_LABELS: Record<AgentBrand, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  ollama: 'Ollama',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  'vercel-gateway': 'Vercel AI Gateway',
  kimi: 'Kimi',
  antigravity: 'Google',
  kiro: 'Kiro',
  muse: 'Muse'
}

/** Brand glyph, for surfaces that show an icon next to the group heading. */
export const AGENT_BRAND_ICONS: Record<AgentBrand, string> = {
  claude: 'simple-icons:anthropic',
  cursor: 'simple-icons:cursor',
  ollama: 'simple-icons:ollama',
  openai: 'simple-icons:openai',
  openrouter: 'simple-icons:openrouter',
  'vercel-gateway': 'simple-icons:vercel',
  kimi: 'i-tabler-robot',
  antigravity: 'simple-icons:google',
  // simple-icons has no Kiro glyph; the ghost is Kiro's mascot.
  kiro: 'i-tabler-ghost',
  // simple-icons has no Muse glyph either.
  muse: 'i-tabler-sparkles'
}

/** Signature palette color per brand (registered in `@shared/uiColors`). */
export const AGENT_BRAND_COLORS: Record<AgentBrand, TailwindPaletteColor> = {
  claude: 'orange',
  cursor: 'cyan',
  ollama: 'violet',
  openai: 'emerald',
  openrouter: 'indigo',
  'vercel-gateway': 'teal',
  kimi: 'amber',
  antigravity: 'sky',
  kiro: 'purple',
  muse: 'fuchsia'
}

/** Label for a brand key that may not be a known {@link AgentBrand} (e.g. `'other'`). */
export function agentBrandLabel(brand: string): string {
  return AGENT_BRAND_LABELS[brand as AgentBrand] ?? brand
}

/** Icon for a brand key that may not be a known {@link AgentBrand}; undefined if unmapped. */
export function agentBrandIcon(brand: string): string | undefined {
  return AGENT_BRAND_ICONS[brand as AgentBrand]
}

/** Palette color for a brand key; undefined if unmapped. */
export function agentBrandColor(brand: string): TailwindPaletteColor | undefined {
  return AGENT_BRAND_COLORS[brand as AgentBrand]
}

const PREFIX_BRAND: Record<string, AgentBrand> = {
  claude: 'claude',
  anthropic: 'claude',
  codex: 'openai',
  openai: 'openai',
  antigravity: 'antigravity',
  google: 'antigravity',
  gemini: 'antigravity',
  ollama: 'ollama',
  cursor: 'cursor',
  openrouter: 'openrouter',
  'vercel-gateway': 'vercel-gateway',
  vercel: 'vercel-gateway',
  kiro: 'kiro',
  kimi: 'kimi',
  muse: 'muse'
}

/**
 * Infer an {@link AgentBrand} from a delegate/model id (`ollama:gemma4:latest`, `claude:sonnet`,
 * `codex:gpt-5.4-mini`, `claude-opus-5-6`, `opus`, `gemini-4-neon-high`, `qwen3:8b`, …).
 */
export function inferAgentBrandFromModel(model: string | undefined | null): AgentBrand | undefined {
  const trimmed = model?.trim().toLowerCase()
  if (!trimmed) return undefined

  const colon = trimmed.indexOf(':')
  if (colon > 0) {
    const prefix = trimmed.slice(0, colon)
    if (Object.hasOwn(PREFIX_BRAND, prefix)) return PREFIX_BRAND[prefix]
    // Unprefixed Ollama tag (`gemma4:latest`, `qwen3:8b`, `llama3.2:3b-instruct`).
    const tag = trimmed.slice(colon + 1)
    if (/^(?:latest|\d+(?:\.\d+)?[bm]\b|q\d|fp\d|instruct|chat|code)/i.test(tag)) {
      return 'ollama'
    }
  }

  if (/^(?:claude|opus|sonnet|haiku)(?:[-_.\s]|$)/.test(trimmed)) return 'claude'
  if (/^(?:gpt[-_.]|o[134](?:[-_.]|$)|codex)/.test(trimmed)) return 'openai'
  if (/^(?:gemini|antigravity)(?:[-_.\s]|$)/.test(trimmed)) return 'antigravity'
  if (/^composer(?:[-_.]|$)/.test(trimmed)) return 'cursor'
  if (/^(?:kimi|moonshot)(?:[-_.]|$)/.test(trimmed)) return 'kimi'
  return undefined
}
