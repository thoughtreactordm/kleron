// familiar/github.ts — the squad's GitHub access: a squad ask's Send runs `gh`
// on your ambient auth (spec-familiar-squad §6.2). Electron-free.

import { execFile } from 'child_process'

const GH_TIMEOUT_MS = 15_000

function gh(
  args: string[],
  cwd: string,
  maxBuffer = 1024 * 1024,
  stdin?: string
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'gh',
      args,
      {
        cwd,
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
 * Run `gh <args>` in `cwd` on your own auth, with `stdin` piped in (a
 * `--body-file -`). Throws gh's complaint. A squad ask's Send runs it (§6.2).
 */
export async function runGh(args: string[], cwd: string, stdin?: string): Promise<string> {
  try {
    return (await gh(args, cwd, undefined, stdin)).stdout
  } catch (err) {
    throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${ghError(err)}`)
  }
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
