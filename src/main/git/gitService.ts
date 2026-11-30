import path from 'path'
import { simpleGit, type SimpleGit } from 'simple-git'
import { getActiveRepoPath, assertWithinWorkspace } from '../services/projectState'

// Run every git command with line-ending normalization disabled and unicode-safe
// path output. A user's machine-level `core.autocrlf=true` otherwise makes the
// entire working tree appear modified on Windows (CRLF churn), which floods the
// git panel and can hang staging — the panel's frequent `status`/`diff` work
// backs up simple-git's task queue ahead of the actual `add`. Pinning the config
// per-invocation makes the panel correct regardless of the user's global git
// setup; line-ending policy is owned by the repo's .gitattributes instead.
//
// `core.fsmonitor=false`: an fsmonitor is a command git runs on every status,
// and the panel polls status. A sandboxed agent that can write `.git/config`
// (Codex, spec-agent-sandboxing S9) could plant one and have Kleron run it
// outside the sandbox mid-turn. fsmonitor only speeds up status, so Kleron's
// own git never uses it.
const GIT_CONFIG: string[] = ['core.autocrlf=false', 'core.quotepath=false', 'core.fsmonitor=false']

export function createGit(projectPath: string): SimpleGit {
  // simple-git refuses any `core.fsmonitor` value, `false` included, unless the
  // key is allowed. Kleron only ever sets it to `false`, above.
  return simpleGit(projectPath, { config: GIT_CONFIG, allowConfig: ['core.fsmonitor'] })
}

// getGit() resolves through the workspace's active repo (WS19-13) — a folder or a
// transient worktree of one — so all 29 git IPC channels keep their ambient-root
// signature while the Picker re-points what "the repo" is. The SimpleGit instance
// is cached by resolved path so the panel's frequent status/diff traffic reuses
// one task queue; it's rebuilt only when the active repo changes. There is no
// separate init/clear step — projectState is the single source of truth, and
// `workspace:setActiveRepo` / `space:show` mutating it is all the re-point
// requires.
let cached: { path: string; git: SimpleGit } | null = null

export function getGit(): SimpleGit {
  const repoPath = getActiveRepoPath()
  if (!repoPath) throw new Error('Git not initialized — no project open')
  if (!cached || cached.path !== repoPath) {
    cached = { path: repoPath, git: createGit(repoPath) }
  }
  return cached.git
}

/**
 * Stage one file in whichever repo owns it, found by asking git from the file's
 * own directory so worktrees and every workspace folder resolve correctly.
 * Returns false, staging nothing, when the file is outside any repo or ignored.
 */
export async function stageOwnedFile(filePath: string): Promise<boolean> {
  const resolved = assertWithinWorkspace(filePath)
  let top: string
  try {
    top = (await createGit(path.dirname(resolved)).revparse(['--show-toplevel'])).trim()
  } catch {
    // revparse throws when the file is outside any repo: documented as "stage nothing"
    return false
  }
  const git = createGit(top)
  const rel = path.relative(top, resolved)
  if ((await git.checkIgnore([rel])).length > 0) return false
  await git.add(['--', rel])
  return true
}
