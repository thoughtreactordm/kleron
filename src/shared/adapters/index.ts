import type { AdapterCapabilities, AgentBrand, KleronAgentAdapter } from './types'
import { CLAUDE_ADAPTER } from './claude'
import { CODEX_ADAPTER } from './codex'
import { CURSOR_ADAPTER } from './cursor'
import { OLLAMA_ADAPTER } from './ollama'
import { OPENROUTER_ADAPTER } from './openrouter'
import { VERCEL_GATEWAY_ADAPTER } from './vercelGateway'
import { KIMI_ADAPTER } from './kimi'
import { ANTIGRAVITY_ADAPTER } from './antigravity'
import { KIRO_ADAPTER } from './kiro'
import { MUSE_ADAPTER } from './muse'

export * from './types'
export * from './markerGrammar'
export { buildEmulatedPlanPrompt } from './planPrompt'
export {
  CLAUDE_ADAPTER,
  CODEX_ADAPTER,
  CURSOR_ADAPTER,
  OLLAMA_ADAPTER,
  OPENROUTER_ADAPTER,
  VERCEL_GATEWAY_ADAPTER,
  KIMI_ADAPTER,
  ANTIGRAVITY_ADAPTER,
  KIRO_ADAPTER,
  MUSE_ADAPTER
}

export const ADAPTERS: Record<AgentBrand, KleronAgentAdapter> = {
  claude: CLAUDE_ADAPTER,
  openai: CODEX_ADAPTER,
  cursor: CURSOR_ADAPTER,
  ollama: OLLAMA_ADAPTER,
  openrouter: OPENROUTER_ADAPTER,
  'vercel-gateway': VERCEL_GATEWAY_ADAPTER,
  kimi: KIMI_ADAPTER,
  antigravity: ANTIGRAVITY_ADAPTER,
  kiro: KIRO_ADAPTER,
  muse: MUSE_ADAPTER
}

export function getAdapter(brand: AgentBrand): KleronAgentAdapter {
  return ADAPTERS[brand]
}

/** Whether a brand can fork another session's history into a new one (see `sessionFork`). */
export function canForkSession(brand: AgentBrand | undefined): boolean {
  return !!brand && ADAPTERS[brand]?.capabilities.sessionFork === true
}

/** Whether a new process of this brand can continue a session by its id (see `sessionResume`). */
export function canResumeSession(brand: AgentBrand | undefined): boolean {
  return !!brand && ADAPTERS[brand]?.capabilities.sessionResume === true
}

/** Whether a running session of this brand can be steered with an owner instruction (see `liveSteer`). */
export function canSteerLive(brand: AgentBrand | undefined): boolean {
  return !!brand && ADAPTERS[brand]?.capabilities.liveSteer === true
}

/** Whether a running session takes an owner instruction between tool calls (see `steerBetweenTools`). */
export function canSteerBetweenTools(brand: AgentBrand | undefined): boolean {
  return !!brand && ADAPTERS[brand]?.capabilities.steerBetweenTools === true
}

/** How a live session of this brand compacts on request, or undefined when it can't (see `manualCompact`). */
export function manualCompactOf(
  brand: AgentBrand | undefined
): AdapterCapabilities['manualCompact'] | undefined {
  return brand ? ADAPTERS[brand]?.capabilities.manualCompact : undefined
}

/**
 * Brands served by the in-process HTTP-agentic runtime (no CLI process) — they
 * share the `HttpAgenticSession` transport and route through `streamSessionKickoff`.
 */
export const HTTP_AGENTIC_BRANDS: ReadonlySet<AgentBrand> = new Set([
  'ollama',
  'openrouter',
  'vercel-gateway',
  'kimi'
])

/** Whether a brand runs on the in-process HTTP-agentic runtime. */
export function isHttpAgenticBrand(brand: AgentBrand | undefined): boolean {
  return !!brand && HTTP_AGENTIC_BRANDS.has(brand)
}

/**
 * Brands with no one-shot CLI transport — they drive an RPC client or session
 * directly (the ACP sessions: Antigravity, Kiro, Muse) and must never
 * fall through to a one-shot terminal spawn, which would shell out a
 * nonexistent or wrong `cliCommand`.
 */
export const NO_CLI_BRANDS: ReadonlySet<AgentBrand> = new Set(['antigravity', 'kiro', 'muse'])

/** Whether a brand has no CLI fallback and must always route through a stream session. */
export function hasNoCliTransport(brand: AgentBrand | undefined): boolean {
  return !!brand && NO_CLI_BRANDS.has(brand)
}
