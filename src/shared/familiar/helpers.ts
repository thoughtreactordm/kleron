// shared/familiar/helpers.ts — the Familiar names that code outside the squad
// still reads: the smallest context window a gated run takes, and the Familiar
// branch prefix.

/** A run reads a repo and holds a long turn: a model with a known smaller window can't. */
export const FAMILIAR_MIN_CONTEXT_TOKENS = 64_000

/**
 * A Familiar run's branch is `wt/familiar-<card>` (D15). The `wt/` prefix puts
 * it in `listWorktrees` while the shared Familiar worktree has it checked out.
 */
export const FAMILIAR_BRANCH_PREFIX = 'wt/familiar-'
