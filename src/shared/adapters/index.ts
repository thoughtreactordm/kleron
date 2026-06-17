import type { AgentBrand, KleronAgentAdapter } from './types'
import { CLAUDE_ADAPTER } from './claude'
import { CODEX_ADAPTER } from './codex'
import { CURSOR_ADAPTER } from './cursor'
import { OLLAMA_ADAPTER } from './ollama'
import { PI_ADAPTER } from './pi'
import { OPENROUTER_ADAPTER } from './openrouter'
import { KIMI_ADAPTER } from './kimi'

export * from './types'
export * from './markerGrammar'
export { buildEmulatedPlanPrompt } from './planPrompt'
export {
  CLAUDE_ADAPTER,
  CODEX_ADAPTER,
  CURSOR_ADAPTER,
  OLLAMA_ADAPTER,
  PI_ADAPTER,
  OPENROUTER_ADAPTER,
  KIMI_ADAPTER
}

export const ADAPTERS: Record<AgentBrand, KleronAgentAdapter> = {
  claude: CLAUDE_ADAPTER,
  openai: CODEX_ADAPTER,
  cursor: CURSOR_ADAPTER,
  ollama: OLLAMA_ADAPTER,
  pi: PI_ADAPTER,
  openrouter: OPENROUTER_ADAPTER,
  kimi: KIMI_ADAPTER
}

export function getAdapter(brand: AgentBrand): KleronAgentAdapter {
  return ADAPTERS[brand]
}

/**
 * Brands served by the in-process HTTP-agentic runtime (no CLI process) — they
 * share the `HttpAgenticSession` transport and route through `streamSessionKickoff`.
 */
export const HTTP_AGENTIC_BRANDS: ReadonlySet<AgentBrand> = new Set([
  'ollama',
  'openrouter',
  'kimi'
])

/** Whether a brand runs on the in-process HTTP-agentic runtime. */
export function isHttpAgenticBrand(brand: AgentBrand | undefined): boolean {
  return !!brand && HTTP_AGENTIC_BRANDS.has(brand)
}
