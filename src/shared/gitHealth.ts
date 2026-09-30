/**
 * Why git can't serve the active repo, classified from git's own error text.
 * Framework-agnostic so main (which classifies) and renderer (which shows it)
 * share one shape. See the "persistent failure" bucket in `errorStrategy.ts`.
 */
export type GitRepoFailureKind =
  /** The folder isn't a git repo. A normal state, not an error. */
  | 'not-a-repo'
  /** Git refuses the repo because another user owns it (`safe.directory`). */
  | 'unsafe-repository'
  /**
   * Main has no active repo yet (e.g. mid project-open). Not git's fault and
   * not reported; the renderer keeps its last-known state and waits.
   */
  | 'no-active-repo'
  /** Anything else git rejected. `message` carries git's own words. */
  | 'unknown'

export interface GitRepoFailure {
  kind: GitRepoFailureKind
  /** Git's first `fatal:`/`error:` line, or the whole message if there is none. */
  message: string
  /** A command that fixes it, when there is a known one. */
  fixCommand?: string
}

export type GitStatusResult =
  | { ok: true; branch: string; isDirty: boolean }
  | { ok: false; failure: GitRepoFailure }

/** The line of git's output that says what went wrong. */
function headline(message: string): string {
  const lines = message
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  return lines.find((l) => /^(fatal|error):/i.test(l)) ?? lines[0] ?? message
}

export function classifyGitFailure(message: string): GitRepoFailure {
  const line = headline(message)
  if (/not a git repository/i.test(message)) {
    return { kind: 'not-a-repo', message: line }
  }
  if (/dubious ownership/i.test(message)) {
    // Git prints the exact fix itself; reuse it rather than rebuilding the path.
    const fix = message.match(/git config --global --add safe\.directory .+/)
    return {
      kind: 'unsafe-repository',
      message: line,
      fixCommand: fix ? fix[0].trim() : undefined
    }
  }
  return { kind: 'unknown', message: line }
}
