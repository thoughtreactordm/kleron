import type { AgentBrand } from '@shared/adapters/types'

/**
 * The rows of Settings → Providers' "Agents and models" list (spec-settings-providers PR3),
 * in display order within each group. Store-free so settings search can import it.
 */
export type ProviderGroup = 'cli' | 'gateway' | 'local'

export interface ProviderBrandDef {
  brand: AgentBrand
  /** The row name. Not `agentBrandLabel`, which names the vendor ("OpenAI", "Google"). */
  name: string
  /** How Kleron reaches the brand. */
  access: string
  group: ProviderGroup
  /** Links out to its own tab instead of drilling into a brand page (PR9). */
  linksTo?: 'ollama'
}

export const PROVIDER_BRANDS: readonly ProviderBrandDef[] = [
  { brand: 'claude', name: 'Claude', access: 'Claude Code CLI', group: 'cli' },
  { brand: 'openai', name: 'Codex', access: 'Codex CLI', group: 'cli' },
  { brand: 'cursor', name: 'Cursor', access: 'Cursor Agent CLI', group: 'cli' },
  { brand: 'antigravity', name: 'Antigravity', access: 'Antigravity CLI (agy)', group: 'cli' },
  { brand: 'kiro', name: 'Kiro', access: 'Kiro CLI', group: 'cli' },
  { brand: 'muse', name: 'Muse', access: 'Muse CLI', group: 'cli' },
  { brand: 'openrouter', name: 'OpenRouter', access: 'API key', group: 'gateway' },
  { brand: 'vercel-gateway', name: 'Vercel AI Gateway', access: 'API key', group: 'gateway' },
  { brand: 'ollama', name: 'Ollama', access: 'Local server', group: 'local', linksTo: 'ollama' }
]

export const PROVIDER_GROUP_LABEL: Record<ProviderGroup, string> = {
  cli: 'Agent CLIs',
  gateway: 'API gateways',
  local: 'Local'
}

export function providerBrandDef(brand: string): ProviderBrandDef | undefined {
  return PROVIDER_BRANDS.find((b) => b.brand === brand)
}
