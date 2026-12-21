// cliCommand.ts — run a vendor CLI's own read-only command for plan usage.
//
// The fetchers that follow the provider terms audit's design rule (launch the
// vendor's unmodified binary and let it own authentication) all do the same
// thing: spawn the CLI with a short argv from a dedicated temp directory,
// under a timeout, and read what it prints. Kleron never sees a token.

import { execFile } from '../../platform/process'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { resolveSpawnTarget } from '../../platform/executable'

export type CliCommandOutcome =
  | { ok: true; stdout: string; stderr: string }
  | {
      ok: false
      notInstalled?: boolean
      timedOut?: boolean
      exitCode?: number | null
      stdout: string
      stderr: string
    }

/** Runs one command for a fetcher; injected by tests. */
export type CliCommandRunner = (argv: readonly string[]) => Promise<CliCommandOutcome>

export interface CliCommandOptions {
  /** Folder under the OS temp dir to run from, so nothing lands in a project. */
  cwdName: string
  timeoutMs: number
  /** Built per run; defaults to the agent spawn env (login-shell PATH). */
  env?: () => NodeJS.ProcessEnv
}

/** Spawn `command argv…` the way agent CLIs are spawned (Windows shims resolved). */
export async function runCliCommand(
  command: string,
  argv: readonly string[],
  options: CliCommandOptions
): Promise<CliCommandOutcome> {
  const cwd = join(tmpdir(), options.cwdName)
  await mkdir(cwd, { recursive: true })
  const target = resolveSpawnTarget(command, [...argv])
  return new Promise((resolve) => {
    execFile(
      target.command,
      target.args,
      {
        cwd,
        env: options.env?.() ?? buildAgentSpawnEnv(),
        timeout: options.timeoutMs,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024
      },
      (err, stdout, stderr) => {
        if (!err) return resolve({ ok: true, stdout, stderr })
        const code = (err as NodeJS.ErrnoException).code
        resolve({
          ok: false,
          notInstalled: code === 'ENOENT',
          timedOut: err.killed,
          exitCode: typeof code === 'number' ? code : null,
          stdout,
          stderr
        })
      }
    )
  })
}

/** A runner bound to one CLI and its options, for a fetcher's default. */
export function cliRunner(command: string, options: CliCommandOptions): CliCommandRunner {
  return (argv) => runCliCommand(command, argv, options)
}

/** The JSON object a CLI printed: all of stdout, or else its last line that parses. */
export function parseCliJson(stdout: string): unknown {
  const text = stdout.trim()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    // stdout is not a single JSON document: fall back to scanning for a JSON line
    for (const line of text.split('\n').reverse()) {
      try {
        return JSON.parse(line)
      } catch {
        // keep looking
      }
    }
    return null
  }
}
