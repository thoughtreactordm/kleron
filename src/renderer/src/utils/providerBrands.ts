import type { AgentBrand } from '@shared/adapters/types'

/**
 * The rows of Settings → Providers' "Agents and models" list, in display order.
 * Stays store-free so settings search can import it.
 */
export interface ProviderBrandDef {
  brand: AgentBrand
  /** The row name. Not `agentBrandLabel`, which names the vendor ("OpenAI", "Google"). */
  name: string
  access: string
  /** Links out to its own tab instead of drilling into a brand page. */
  linksTo?: 'ollama'
}

export const PROVIDER_BRANDS: readonly ProviderBrandDef[] = [
  { brand: 'claude', name: 'Claude', access: 'Claude Code CLI' },
  { brand: 'openai', name: 'Codex', access: 'Codex CLI' },
  { brand: 'cursor', name: 'Cursor', access: 'Cursor Agent CLI' },
  { brand: 'antigravity', name: 'Antigravity', access: 'Antigravity CLI (agy)' },
  { brand: 'kiro', name: 'Kiro', access: 'Kiro CLI' },
  { brand: 'muse', name: 'Muse', access: 'Muse CLI' },
  { brand: 'openrouter', name: 'OpenRouter', access: 'API key' },
  { brand: 'vercel-gateway', name: 'Vercel AI Gateway', access: 'API key' },
  { brand: 'ollama', name: 'Ollama', access: 'Local server', linksTo: 'ollama' }
]

export function providerBrandDef(brand: string): ProviderBrandDef | undefined {
  return PROVIDER_BRANDS.find((b) => b.brand === brand)
}
