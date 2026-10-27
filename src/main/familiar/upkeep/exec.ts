// familiar/upkeep/exec.ts — run a read-only CLI for an upkeep check (WS31-21):
// the login shell's PATH (a GUI-launched app doesn't inherit it), Windows
// `.cmd` shims, a wall-clock limit, and a non-zero exit read as data, since
// `npm audit` exits 1 when it finds something. Electron-free.

import { execFile } from 'child_process'
import { resolveLoginShellPATH } from '../../platform/environment'
import { resolveExecutable, resolveSpawnTarget } from '../../platform/executable'

export interface CommandResult {
  /** The command isn't on PATH. */
  missing: boolean
  /** Exit code; null when it was killed or failed to start. */
  code: number | null
  stdout: string
  stderr: string
  /** Why it didn't run to an exit (timeout, abort). */
  error?: string
}

export type CommandRunner = (
  command: string,
  args: string[],
  opts: { cwd: string; signal?: AbortSignal }
) => Promise<CommandResult>

const TIMEOUT_MS = 5 * 60_000
const MAX_BUFFER = 64 * 1024 * 1024

export const runCommand: CommandRunner = async (command, args, { cwd, signal }) => {
  const pathEnv = resolveLoginShellPATH() ?? process.env.PATH
  if (!resolveExecutable(command, { pathEnv })) {
    return { missing: true, code: null, stdout: '', stderr: '' }
  }
  const target = resolveSpawnTarget(command, args)
  return new Promise((resolve) => {
    execFile(
      target.command,
      target.args,
      {
        cwd,
        env: {
          ...process.env,
          ...(pathEnv && { PATH: pathEnv }),
          NO_COLOR: '1',
          npm_config_fund: 'false',
          npm_config_update_notifier: 'false'
        },
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_BUFFER,
        windowsHide: true,
        ...(signal && { signal })
      },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === 'number' ? err.code : null) : 0
        resolve({
          missing: (err as NodeJS.ErrnoException | null)?.code === 'ENOENT',
          code,
          stdout: String(stdout),
          stderr: String(stderr),
          ...(err && code === null && { error: err.message })
        })
      }
    )
  })
}
