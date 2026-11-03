import { classifyGitFailure, type GitRepoFailure } from '../../shared/gitHealth'
import { errorMessage } from '../../shared/errorStrategy'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'

// Last failure logged per repo, so a failure that repeats (every 5s poll, every
// project open, every Retry) is logged once when it starts and once when it
// clears, not on every call.
const lastFailureByRepo = new Map<string, string>()

/** Record whether git can read `repo` (`failure` null = it can), logging only changes. */
export function noteRepoHealth(repo: string, failure: string | null): void {
  const previous = lastFailureByRepo.get(repo) ?? null
  if (previous === failure) return
  if (failure) lastFailureByRepo.set(repo, failure)
  else lastFailureByRepo.delete(repo)
  const msg = failure ? `git can't read ${repo}: ${failure}` : `git can read ${repo} again`
  if (failure) console.warn(`[git] ${msg}`)
  else console.info(`[git] ${msg}`)
  getDiagnosticsLog().record({
    src: 'main',
    level: failure ? 'warn' : 'info',
    tag: failure ? 'git:repo-unreadable' : 'git:repo-recovered',
    msg,
    data: { repo }
  })
}

/**
 * Classify a git error for `repo` and report it once through the repo-health
 * log. For callers that would otherwise throw or log the same refusal on every
 * call. Not being a repo is a normal state and is not logged.
 */
export function noteGitFailure(repo: string, err: unknown): GitRepoFailure {
  const failure = classifyGitFailure(errorMessage(err))
  if (failure.kind !== 'not-a-repo') noteRepoHealth(repo, failure.message)
  return failure
}
