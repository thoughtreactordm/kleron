// familiar/policy/tiers.ts — the §6 tier table and its lookup order: the
// hard-coded `never` set first, then the mandate's override, then the default.

import type { ActionClass, PolicyTier, TierOverrides } from './types'

/** The global default tier per class (spec-familiar §6). */
export const DEFAULT_TIERS: Readonly<Record<ActionClass, PolicyTier>> = {
  read: 'auto',
  'worktree-write': 'auto-report',
  'run-checks': 'auto',
  'shell-other': 'ask',
  'pm-write': 'auto-report',
  draft: 'auto-report',
  push: 'ask',
  'open-pr': 'ask',
  comment: 'ask',
  merge: 'ask',
  send: 'ask',
  // Asserted by the budget layer, never by the classifier: no tool call is
  // "spend-over" on its own.
  'spend-over': 'ask',
  'card-done': 'never',
  config: 'never',
  // No tool maps here today; unknown tools (payments included) already `ask`.
  money: 'never',
  unknown: 'ask'
}

/** Classes no mandate can loosen (§6: "hard-coded, not editable"). */
export const HARD_NEVER: ReadonlySet<ActionClass> = new Set<ActionClass>(['money', 'config'])

/** `unknown` stays `ask`: a mandate overrides named classes, not the fallback. */
const NOT_OVERRIDABLE: ReadonlySet<ActionClass> = new Set<ActionClass>([...HARD_NEVER, 'unknown'])

export function tierFor(actionClass: ActionClass, overrides: TierOverrides = {}): PolicyTier {
  if (HARD_NEVER.has(actionClass)) return 'never'
  if (!NOT_OVERRIDABLE.has(actionClass)) {
    const override = overrides[actionClass]
    if (override) return override
  }
  return DEFAULT_TIERS[actionClass]
}

const STRICTNESS: Readonly<Record<PolicyTier, number>> = {
  auto: 0,
  'auto-report': 1,
  ask: 2,
  never: 3
}

/** Whether tier `a` is stricter than tier `b`. */
export function stricter(a: PolicyTier, b: PolicyTier): boolean {
  return STRICTNESS[a] > STRICTNESS[b]
}
