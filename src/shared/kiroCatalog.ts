// ---------------------------------------------------------------------------
// Kiro catalog — what the installed Kiro account advertises (WS28-9)
// ---------------------------------------------------------------------------
//
// Kiro has no list command: models and modes arrive only as ACP
// `configOptions`, so main discovers them through one throwaway session
// (`src/main/adapters/kiro/catalog.ts`) and live sessions keep the cache
// current. Model, mode and effort ids are Kiro's own and stay opaque.

import { EFFORT_ORDER } from './agents/chatBounds'
import type { ReasoningEffort } from './modelCapabilities'

/** Kiro's planner mode id. Kleron's Plan maps onto it only when advertised. */
export const KIRO_PLAN_MODE = 'plan'

export interface KiroModelInfo {
  /** Kiro's model value (`auto`, `claude-sonnet-4.5`, …). Opaque. */
  id: string
  name: string
  description?: string
  /** Credit cost relative to Auto (`_meta.kiro.rateMultiplier`). */
  rateMultiplier?: number
  rateUnit?: string
  /** The effort values Kiro advertises for this model, in its own tokens. Empty: no effort. */
  effortLevels: string[]
}

export interface KiroModeInfo {
  id: string
  name: string
}

export interface KiroCatalog {
  models: KiroModelInfo[]
  /** The model a fresh session starts on (Kiro's own default, `auto` today). */
  defaultModel: string | undefined
  modes: KiroModeInfo[]
  /** The mode a fresh session starts in. Kleron's Default maps onto it. */
  defaultMode: string | undefined
  /** `promptCapabilities.image` on initialize. */
  image: boolean
}

export interface KiroCatalogHealth {
  state: 'ok' | 'degraded'
  reason?: 'not-installed' | 'signed-out' | 'too-old' | 'no-models' | 'failed'
  /** What went wrong and what to do about it, ready to show. */
  detail?: string
  /** False when retrying can't help until the user acts (install, update). */
  retryable?: boolean
}

export interface KiroCatalogResult {
  catalog: KiroCatalog
  health: KiroCatalogHealth
}

export const EMPTY_KIRO_CATALOG: KiroCatalog = {
  models: [],
  defaultModel: undefined,
  modes: [],
  defaultMode: undefined,
  image: false
}

/** Whether Kiro advertises its planner mode, so Kleron's Plan can be offered. */
export function kiroHasPlanMode(catalog: Pick<KiroCatalog, 'modes'>): boolean {
  return catalog.modes.some((m) => m.id === KIRO_PLAN_MODE)
}

/**
 * The Kleron effort levels a Kiro model accepts: its advertised values that
 * name a Kleron level (case-insensitive), leanest first. Anything else Kiro
 * advertises has no Kleron picker entry and is left alone.
 */
export function kiroEfforts(effortLevels: readonly string[]): ReasoningEffort[] {
  const advertised = new Set(effortLevels.map((v) => v.toLowerCase()))
  return EFFORT_ORDER.filter((e) => e !== 'none' && advertised.has(e))
}

/** Kiro's own token for a Kleron effort level, or undefined when not advertised. */
export function kiroEffortValue(
  level: string | undefined,
  effortLevels: readonly string[]
): string | undefined {
  if (!level) return undefined
  return effortLevels.find((v) => v.toLowerCase() === level.toLowerCase())
}
