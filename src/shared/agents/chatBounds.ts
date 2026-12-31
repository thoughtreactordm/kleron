// Chat bounds: the effort ceiling and the Auto-permission bound every send path resolves through,
// so Lite's limits hold whichever UI or stored selection supplied the value.

import type { AgentBrand, PermissionMode } from '../adapters/types'
import type { ReasoningEffort } from '../modelCapabilities'
import type { ChatEffortCeiling } from '../settings/types'

/** Leanest → richest. A level's index is its rank against the ceiling. */
export const EFFORT_ORDER: readonly ReasoningEffort[] = [
  'none',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultracode'
]

/** The agent fields effort resolution reads (a structural slice of AgentConfig). */
export interface EffortAgent {
  brand?: AgentBrand
  supportsEffort?: boolean
  validEfforts?: ReasoningEffort[]
}

/**
 * Effort levels an agent accepts. An explicit `validEfforts` list wins;
 * otherwise max/ultracode are Claude-only and 'none' is never offered.
 */
export function brandEfforts(agent: EffortAgent | null | undefined): ReasoningEffort[] {
  if (!agent?.supportsEffort) return []
  const valid = agent.validEfforts
  if (valid) return EFFORT_ORDER.filter((e) => valid.includes(e))
  return EFFORT_ORDER.filter(
    (e) => e !== 'none' && (agent.brand === 'claude' || (e !== 'max' && e !== 'ultracode'))
  )
}

/** Whether the agent's thinking is only on or off, shown as such instead of as levels. */
export function isThinkToggle(agent: EffortAgent | null | undefined): boolean {
  return agent?.brand === 'ollama' && !brandEfforts(agent).includes('low')
}

/**
 * Returns `null` when `effort` is unset or `allowed` is empty. Otherwise keeps `effort` if
 * supported, else walks down `EFFORT_ORDER` to the highest allowed level below it, or the lowest
 * allowed level if none is below it.
 */
export function clampEffort(
  effort: ReasoningEffort | null | undefined,
  allowed: readonly ReasoningEffort[]
): ReasoningEffort | null {
  if (!effort || allowed.length === 0) return null
  if (allowed.includes(effort)) return effort
  const idx = EFFORT_ORDER.indexOf(effort)
  for (let i = idx - 1; i >= 0; i--) {
    if (allowed.includes(EFFORT_ORDER[i])) return EFFORT_ORDER[i]
  }
  return allowed[0] ?? null
}

/**
 * Clamp `effort` to what `brand` supports when only the brand name is known
 * (e.g. main-process Squad job launch). Non-Claude brands drop `max`/`ultracode`
 * down to `xhigh`.
 */
export function clampEffortForBrand(
  effort: ReasoningEffort | null | undefined,
  brand: string | undefined
): ReasoningEffort | null {
  if (!effort) return null
  const allowed = brandEfforts({
    brand: brand as AgentBrand | undefined,
    supportsEffort: true
  })
  return clampEffort(effort, allowed)
}

export function withinCeiling(effort: ReasoningEffort, ceiling: ChatEffortCeiling): boolean {
  return ceiling === 'unlimited' || EFFORT_ORDER.indexOf(effort) <= EFFORT_ORDER.indexOf(ceiling)
}

export interface EffortBounds {
  ceiling: ChatEffortCeiling
  /**
   * Whether the user could see and pick `requested`. False (the composer with
   * its picker hidden) drops the request and sends the ceiling instead.
   */
  pickerShown: boolean
}

/**
 * The effort to send. A request above the ceiling becomes the highest level the agent supports
 * within it, and with the picker hidden an unlimited ceiling sends none.
 */
export function resolveEffectiveEffort(
  agent: EffortAgent | null | undefined,
  requested: ReasoningEffort | null | undefined,
  bounds: EffortBounds
): ReasoningEffort | null {
  let wanted = requested || null
  if (!agent?.supportsEffort) return wanted
  // "Off" picked on another model must not reach one that can't switch thinking off.
  if (wanted === 'none' && !brandEfforts(agent).includes('none')) wanted = null
  if (agent.brand === 'ollama') {
    // The ceiling limits paid usage, so it doesn't apply. null leaves the model's profile in charge.
    return bounds.pickerShown && wanted && brandEfforts(agent).includes(wanted) ? wanted : null
  }
  if (bounds.ceiling === 'unlimited') return bounds.pickerShown ? wanted : null
  if (bounds.pickerShown && wanted && withinCeiling(wanted, bounds.ceiling)) return wanted
  const allowed = brandEfforts(agent).filter(
    (e) => e !== 'none' && withinCeiling(e, bounds.ceiling)
  )
  return allowed[allowed.length - 1] ?? null
}

/**
 * With Auto disallowed, a stored `auto` falls back to `default` for brands that have a Default
 * mode. Codex and Cursor keep `auto`/`plan` because their exec is autonomous, and the forced
 * worktree bounds them instead.
 */
export function resolvePermissionMode(
  mode: PermissionMode,
  allowAuto: boolean,
  brandModes: readonly PermissionMode[] | undefined
): PermissionMode {
  if (mode !== 'auto' || allowAuto) return mode
  if (brandModes && brandModes.length > 0 && !brandModes.includes('default')) return mode
  return 'default'
}
