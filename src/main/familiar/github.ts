// familiar/github.ts — the host's own GitHub access (spec-familiar §13 Q3, §9).
// Before a run that may push, `gh auth status` must pass, or the run is blocked
// with a notice. The host's token is `gh auth token`, falling back to the
// `familiar.githubToken` secret; it is for the host's checks and watchers and
// is never put in an agent's environment. Granted pushes and PRs use your
// ambient git and gh auth. Electron-free.

import { execFile } from 'child_process'
import type { SecretsService } from '../services/SecretsService'
import type { RunPullRequest } from '../../shared/familiar/types'

const GH_TIMEOUT_MS = 15_000

export type GhAuthResult = { ok: true } | { ok: false; error: string }

function gh(args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      'gh',
      args,
      {
        cwd,
        timeout: GH_TIMEOUT_MS,
        windowsHide: true,
        env: { ...process.env, GH_PROMPT_DISABLED: '1' }
      },
      (err, stdout, stderr) => {
        if (err) reject(Object.assign(err, { stderr: String(stderr) }))
        else resolve({ stdout: String(stdout), stderr: String(stderr) })
      }
    )
  })
}

/** The first line of gh's complaint, or why gh didn't run. */
function ghError(err: unknown): string {
  const e = err as NodeJS.ErrnoException & { stderr?: string; killed?: boolean }
  if (e.code === 'ENOENT') return 'the GitHub CLI (gh) is not installed'
  if (e.killed) return 'gh did not answer in time'
  const line = e.stderr
    ?.split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('github.com'))
  return line || e.message || 'gh is not signed in'
}

/** `gh auth status`, run in the project so a `GH_HOST` it sets applies. */
export async function ghAuthStatus(projectRoot: string): Promise<GhAuthResult> {
  try {
    await gh(['auth', 'status'], projectRoot)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: ghError(err) }
  }
}

/** The newest PR, in any state, whose head is `branch`; null when there's none. */
export async function findPullRequest(
  projectRoot: string,
  branch: string
): Promise<{ pr: RunPullRequest | null; error: string | null }> {
  try {
    const { stdout } = await gh(
      [
        'pr',
        'list',
        '--head',
        branch,
        '--state',
        'all',
        '--json',
        'number,url,state,title',
        '--limit',
        '1'
      ],
      projectRoot
    )
    const [pr] = JSON.parse(stdout || '[]') as RunPullRequest[]
    return { pr: pr ?? null, error: null }
  } catch (err) {
    return { pr: null, error: ghError(err) }
  }
}

/** The host's GitHub token: `gh auth token`, then the stored secret, else null. */
export async function resolveGitHubToken(
  secrets: Pick<SecretsService, 'get'>,
  cwd: string = process.cwd()
): Promise<string | null> {
  try {
    const token = (await gh(['auth', 'token'], cwd)).stdout.trim()
    if (token) return token
  } catch {
    // Fall through to the stored token.
  }
  return secrets.get('familiar.githubToken').trim() || null
}
