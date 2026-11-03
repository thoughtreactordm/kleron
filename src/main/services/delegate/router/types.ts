// router/types.ts — inputs and injected dependencies for `routeDelegate`.
// Everything environmental (runners, keys, installed Ollama models, catalog
// capabilities, budget) is injected so the router stays pure and electron-free.

import type { DecisionRequest, DecisionResult } from '../../../../shared/decision/types'
import type { RouteHints, Tier, TierLadder } from '../../../../shared/delegate/route'

/** Names and sizes of what the delegate will be preloaded with — never contents. */
export interface PreloadManifest {
  files: Array<{ path: string; bytes: number }>
  wikiDocs: Array<{ name: string; bytes: number }>
}

/** Catalog-derived capabilities; any field undefined = unknown. */
export interface ModelCapabilities {
  tools?: boolean
  vision?: boolean
  contextLength?: number
}

export interface RouterConfig {
  /** Routing profile name, leading the reasons trail. Absent in tests. */
  profile?: string
  ladder: TierLadder
  confidenceThreshold: number
  preferLocal: boolean
  peerCap: boolean
  /** The profile's delegate floor (`RoutingProfile.minTier`); absent is `local`. */
  minTier?: Tier
}

export interface RouteInput {
  prompt: string
  preload: PreloadManifest
  hints?: RouteHints
  /** Calling agent's `brand:model`; undefined = unknown (treated as strong). */
  orchestrator?: string
  config: RouterConfig
  /** Session/daily delegate budget spent → clamp to ≤ cheap. The value is the reason. */
  overBudget?: string
  signal?: AbortSignal
}

export interface RouteDeps {
  /** A DecisionService (or a stub in tests). */
  decisions: { decide(req: DecisionRequest): Promise<DecisionResult> }
  /** Runner exists · key configured · Ollama model installed. */
  isRunnable(id: string): boolean
  capabilities(id: string): ModelCapabilities | undefined
}
