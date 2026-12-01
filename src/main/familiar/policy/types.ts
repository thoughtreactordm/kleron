// familiar/policy/types.ts — what the git and connector tables classify a
// call as. The squad's hard lines and hand-backs read these. Electron-free,
// like the rest of this module.

/**
 * The classes `git.ts` and `connectors.ts` name, plus `unknown` for a
 * connector tool their tables leave out.
 */
export type ActionClass =
  | 'read'
  | 'shell-other'
  | 'draft'
  | 'push'
  | 'open-pr'
  | 'comment'
  | 'merge'
  | 'send'
  | 'config'
  | 'unknown'

/** Outward git/GitHub actions, matched on target and remote. */
export type GitGrantAction = 'push' | 'open-pr' | 'merge' | 'comment'

/** What one git/gh command would do to a remote. */
export interface GitAction {
  action: GitGrantAction
  /** Branch (push, open-pr) or PR number (merge, comment). Undefined when the command leaves it implicit. */
  target?: string
  /** Remote (`git push`) or `--repo` (gh). Undefined when the command leaves it implicit. */
  remote?: string
  /** Flags or refspecs no grant can cover (`--force`, `--admin`, a push to another ref). */
  forbidden?: string
}
