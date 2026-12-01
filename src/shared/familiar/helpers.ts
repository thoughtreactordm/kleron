// shared/familiar/helpers.ts — the Familiar names that code outside the squad
// still reads: a session's Kleron tool profile and billing, the smallest
// context window a run takes, and the Familiar branch prefix.

/**
 * The Kleron tool set a Familiar session gets (§14.4): `familiar` drops the
 * window and settings tools and adds `kleron_familiar_*`; `personal` also drops
 * the project tools. `supervisor` is a Tell Familiar… turn on a project access:
 * the familiar set, bound to that project, with the run tools
 * (`kleron_familiar_runs`, `_steer`, …) in place of the run's own.
 * `personal-supervisor` is one on the personal access, which has no project:
 * the personal set with the run tools. `coordinator` is a chain coordinator
 * turn: the personal set with only the chain tools (`kleron_familiar_chain_retry`, `_skip`, …).
 */
export type KleronToolProfile =
  'familiar' | 'personal' | 'supervisor' | 'personal-supervisor' | 'coordinator'

/** What one run was billed to; `overflow` resolves to one of these at admission. */
export type RunBilling = 'subscription' | 'api'

/** A run reads a repo and holds a long turn: a model with a known smaller window can't. */
export const FAMILIAR_MIN_CONTEXT_TOKENS = 64_000

/**
 * A Familiar run's branch is `wt/familiar-<card>` (D15). The `wt/` prefix puts
 * it in `listWorktrees` while the shared Familiar worktree has it checked out.
 */
export const FAMILIAR_BRANCH_PREFIX = 'wt/familiar-'
