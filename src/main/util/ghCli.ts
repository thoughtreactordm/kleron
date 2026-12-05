// =============================================================================
// Shared GitHub CLI (`gh`) subprocess helper
// =============================================================================
// Single `execFile('gh', ...)` wrapper shared by Familiar Squad (`familiar/github.ts`)
// and the GitHub Issues tracker adapter (`services/trackers/githubAdapter.ts`).
// Electron-free.
// =============================================================================

import { execFile } from 'child_process'

const GH_TIMEOUT_MS = 15_000
const DEFAULT_MAX_BUFFER = 1024 * 1024

export type RunGhFn = (args: string[], cwd?: string, stdin?: string) => Promise<string>

function execGh(
  args: string[],
  cwd?: string,
  maxBuffer = DEFAULT_MAX_BUFFER,
  stdin?: string
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'gh',
      args,
      {
        ...(cwd ? { cwd } : {}),
        timeout: GH_TIMEOUT_MS,
        maxBuffer,
        windowsHide: true,
        env: { ...process.env, GH_PROMPT_DISABLED: '1' }
      },
      (err, stdout, stderr) => {
        if (err) reject(Object.assign(err, { stdout: String(stdout), stderr: String(stderr) }))
        else resolve({ stdout: String(stdout), stderr: String(stderr) })
      }
    )
    if (stdin !== undefined) child.stdin?.end(stdin)
  })
}

/**
 * Run `gh <args>` on the user's ambient auth, optionally in `cwd` and with `stdin`
 * piped in (e.g. `--body-file -`). Throws a clean, single-line error message.
 */
export async function runGh(args: string[], cwd?: string, stdin?: string): Promise<string> {
  try {
    return (await execGh(args, cwd, undefined, stdin)).stdout
  } catch (err) {
    throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${ghError(err)}`, { cause: err })
  }
}

/** The first line of gh's complaint, or why gh didn't run. */
export function ghError(err: unknown): string {
  const e = err as NodeJS.ErrnoException & { stderr?: string; killed?: boolean }
  if (e.code === 'ENOENT') return 'the GitHub CLI (gh) is not installed'
  if (e.killed) return 'gh did not answer in time'
  const line = e.stderr
    ?.split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('github.com'))
  return line || e.message || 'gh is not signed in'
}
