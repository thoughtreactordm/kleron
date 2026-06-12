import simpleGit, { type SimpleGit } from 'simple-git'

// Run every git command with line-ending normalization disabled and unicode-safe
// path output. A user's machine-level `core.autocrlf=true` otherwise makes the
// entire working tree appear modified on Windows (CRLF churn), which floods the
// git panel and can hang staging — the panel's frequent `status`/`diff` work
// backs up simple-git's task queue ahead of the actual `add`. Pinning the config
// per-invocation makes the panel correct regardless of the user's global git
// setup; line-ending policy is owned by the repo's .gitattributes instead.
const GIT_CONFIG: string[] = ['core.autocrlf=false', 'core.quotepath=false']

export function createGit(projectPath: string): SimpleGit {
  return simpleGit(projectPath, { config: GIT_CONFIG })
}

let git: SimpleGit | null = null

export function initGit(projectPath: string): void {
  git = createGit(projectPath)
}

export function clearGit(): void {
  git = null
}

export function getGit(): SimpleGit {
  if (!git) throw new Error('Git not initialized — no project open')
  return git
}
