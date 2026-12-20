/**
 * Human-facing display metadata for each {@link AgentBrand}.
 *
 * Single source of truth: several renderer surfaces build their own
 * brand-grouped agent picker (AgentSelector, the
 * Kanban card popover/editor, the global CommandPalette) and each used to
 * hand-roll its own partial `Record<string, string>` copy of these labels.
 * Those copies drifted — most were missing `openrouter`, `kimi`, and
 * `antigravity` entirely, so an agent from one of those brands rendered under
 * its raw brand key (`"antigravity"`) instead of a name a user would
 * recognize (`"Google"`), in whichever picker's map hadn't been updated.
 *
 * Import this instead of declaring a local `BRAND_LABELS`/`BRAND_ICONS` map.
 */

import type { AgentBrand } from './adapters/types'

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

/** Label for a brand key that may not be a known {@link AgentBrand} (e.g. `'other'`). */
export function agentBrandLabel(brand: string): string {
  return AGENT_BRAND_LABELS[brand as AgentBrand] ?? brand
}

/** Icon for a brand key that may not be a known {@link AgentBrand}; undefined if unmapped. */
export function agentBrandIcon(brand: string): string | undefined {
  return AGENT_BRAND_ICONS[brand as AgentBrand]
}
