// familiar/chainChecks.ts — the host's checks on a chain step
// (spec-familiar-chains CH6, §4.4). The access's commands run in the Familiar
// worktree with the login shell's PATH, no model involved. Their output is
// normalized to failure lines (`path:line:col message`, relative to the
// worktree), so a step is judged only on failures the chain's baseline
// didn't have. Electron-free.

import { isWindows } from '@shared/platform'
import { spawn } from 'child_process'
import path from 'path'
import { buildAgentSpawnEnv } from '../platform/environment'
import type { CheckResult, StepChecks } from '../../shared/familiar/types'
import { stripAnsi } from '../../shared/stripAnsi'

/** A step's new failures are clipped to this per command, for the retry. */
export const CHECK_CLIP_BYTES = 8 * 1024

/** Output read past this is dropped; a check this loud fails on what it printed first. */
const OUTPUT_CAP = 4 * 1024 * 1024

/** An unrecognized output line is kept to this many characters. */
const LINE_CAP = 400

export interface RunCheckOptions {
  timeoutMs: number
  signal?: AbortSignal
  /** Defaults to the login shell's environment (`buildAgentSpawnEnv`). */
  env?: Record<string, string>
}

/** Run the commands one after another in `cwd`; a failure doesn't stop the rest. */
export async function runChecks(
  cwd: string,
  commands: string[],
  options: RunCheckOptions
): Promise<CheckResult[]> {
  const results: CheckResult[] = []
  for (const command of commands) {
    if (options.signal?.aborted) break
    results.push(await runCheck(cwd, command, options))
  }
  return results
}

/** One command through the shell, killed with its children at the timeout. */
export function runCheck(
  cwd: string,
  command: string,
  { timeoutMs, signal, env }: RunCheckOptions
): Promise<CheckResult> {
  const startedAt = Date.now()
  const done = (
    exitCode: number,
    output: string,
    extra: string[],
    timedOut = false
  ): CheckResult => {
    // A check that passed has nothing to hold against a step, whatever it printed.
    const failures = exitCode === 0 ? [] : normalizeFailures(output, cwd)
    if (exitCode !== 0 && failures.length === 0 && extra.length === 0) {
      extra.push(`exited with code ${exitCode}`)
    }
    return {
      command,
      exitCode,
      failures: [...failures, ...extra],
      durationMs: Date.now() - startedAt,
      ...(timedOut && { timedOut })
    }
  }

  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(command, {
        cwd,
        shell: true,
        // Its own process group, so the timeout kills what the shell started too.
        detached: !isWindows(),
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...(env ?? buildAgentSpawnEnv()), NO_COLOR: '1', FORCE_COLOR: '0' }
      })
    } catch (err) {
      // surfaced: resolved as a failed check result carrying the reason
      resolve(done(-1, '', [`couldn't start: ${err instanceof Error ? err.message : err}`]))
      return
    }

    let output = ''
    const read = (chunk: Buffer): void => {
      if (output.length < OUTPUT_CAP) output += chunk.toString('utf8')
    }
    child.stdout?.on('data', read)
    child.stderr?.on('data', read)

    let killedFor: 'timeout' | 'abort' | null = null
    const kill = (why: 'timeout' | 'abort'): void => {
      if (killedFor) return
      killedFor = why
      killTree(child)
    }
    const timer = setTimeout(() => kill('timeout'), timeoutMs)
    const onAbort = (): void => kill('abort')
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })

    let settled = false
    const finish = (result: CheckResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    child.on('error', (err) => finish(done(-1, output, [`couldn't start: ${err.message}`])))
    child.on('close', (code) => {
      if (killedFor === 'timeout') {
        const minutes = Math.round((timeoutMs / 60_000) * 10) / 10
        finish(done(-1, output, [`timed out after ${minutes} min`], true))
      } else if (killedFor === 'abort') {
        finish(done(-1, output, ['stopped before it finished']))
      } else {
        finish(done(code ?? -1, output, []))
      }
    })
  })
}

function killTree(child: ReturnType<typeof spawn>): void {
  if (!child.pid) return
  try {
    if (isWindows()) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    } else {
      process.kill(-child.pid, 'SIGKILL')
    }
  } catch {
    // the process group is already gone or can't be signalled: kill the child directly
    child.kill('SIGKILL')
  }
}

// ── Normalization ────────────────────────────────────────────────────────────

/** `src/a.ts(12,5): error TS2304: …`: tsc and vue-tsc when not on a terminal. */
const TSC = /^(.+?)\((\d+),(\d+)\): (error|warning) (.*)$/
/** `src/a.ts:12:5 - error TS2304: …` (tsc --pretty) and `a.ts:12:5: msg` (eslint unix, gcc). */
const COLON =
  /^((?:[A-Za-z]:)?[^\s:(][^:()]*?\.[A-Za-z0-9]+):(\d+)(?::(\d+))?(?:\s+-\s+|:\s*|\s+)(.*)$/
/** eslint stylish: an absolute file path on its own line… */
const STYLISH_FILE = /^(?:\/|[A-Za-z]:[\\/]).*\.[A-Za-z0-9]+$/
/** …then `  12:5  error  message  rule` under it. */
const STYLISH_ENTRY = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.+?)(?:\s{2,}(\S+))?$/
/** npm's own lines: the script echo and its notices and errors (with timestamps and log paths). */
const CHROME = /^(?:>\s|npm\s)/

/**
 * Failure lines from a check's output: `path:line:col message` for tsc,
 * vue-tsc and eslint (errors only; warnings don't fail a check), paths
 * relative to `root`. When no line is in a known format (not even a
 * warning), each remaining output line stands for itself. ANSI codes are
 * dropped, duplicates kept once.
 */
export function normalizeFailures(output: string, root: string): string[] {
  const lines = stripAnsi(output)
    .split(/\r?\n/)
    .map((line) => line.slice(line.lastIndexOf('\r') + 1).trimEnd())
  const found: string[] = []
  const loose: string[] = []
  let stylishFile: string | null = null
  /** A line in a known format: the rest of the output is the tool's chrome. */
  let located = false
  const add = (file: string, line: string, col: string | undefined, message: string): void => {
    const where = `${relative(file, root)}:${line}${col ? `:${col}` : ''}`
    found.push(`${where} ${message.replace(/^error:?\s+/i, '').trim()}`)
  }

  for (const line of lines) {
    if (!line.trim()) continue
    let m = TSC.exec(line)
    located ||= !!m
    if (m) {
      if (m[4] === 'error') add(m[1], m[2], m[3], m[5])
      continue
    }
    if (STYLISH_FILE.test(line) && !COLON.test(line)) {
      stylishFile = line
      continue
    }
    m = stylishFile ? STYLISH_ENTRY.exec(line) : null
    located ||= !!m
    if (m) {
      if (m[3] === 'error') add(stylishFile!, m[1], m[2], m[5] ? `${m[4]} [${m[5]}]` : m[4])
      continue
    }
    m = COLON.exec(line)
    located ||= !!m
    if (m) {
      if (!/^warning\b/i.test(m[4])) add(m[1], m[2], m[3], m[4])
      continue
    }
    if (!CHROME.test(line)) loose.push(line.trim().replace(/\s+/g, ' ').slice(0, LINE_CAP))
  }
  return [...new Set(located ? found : loose)]
}

function relative(file: string, root: string): string {
  const slashed = file.replace(/\\/g, '/')
  if (!path.isAbsolute(file) && !/^[A-Za-z]:\//.test(slashed)) return slashed
  const rel = path.relative(root, file).replace(/\\/g, '/')
  return rel.startsWith('..') ? slashed : rel
}

/**
 * What makes two failures the same: path and message for a located one, so a
 * moved line still matches; the line with its numbers blanked otherwise.
 */
export function failureKey(failure: string): string {
  const m = /^(.+?):\d+(?::\d+)? (.*)$/.exec(failure)
  return m ? `${m[1]} ${m[2]}` : failure.replace(/\d+/g, '#')
}

/**
 * Judge a step's results against the baseline (CH6): a command passes when it
 * exits 0, or adds no failure the baseline didn't have. Each failure is
 * matched once, so a second copy of a known error is new. A timeout never
 * passes. New failures are clipped to `CHECK_CLIP_BYTES` per command.
 */
export function compareChecks(
  baseline: CheckResult[],
  current: CheckResult[]
): Pick<StepChecks, 'passed' | 'results'> {
  let passed = true
  const results = current.map((r) => {
    const known = new Map<string, number>()
    for (const f of baseline.find((b) => b.command === r.command)?.failures ?? []) {
      const key = failureKey(f)
      known.set(key, (known.get(key) ?? 0) + 1)
    }
    const fresh = r.failures.filter((f) => {
      const key = failureKey(f)
      const left = known.get(key) ?? 0
      if (left > 0) known.set(key, left - 1)
      return left === 0
    })
    if (r.timedOut || (r.exitCode !== 0 && fresh.length > 0)) passed = false
    const { kept, omitted } = clip(fresh, CHECK_CLIP_BYTES)
    return {
      command: r.command,
      exitCode: r.exitCode,
      durationMs: r.durationMs,
      ...(r.timedOut && { timedOut: true }),
      newFailures: kept,
      ...(omitted > 0 && { omitted })
    }
  })
  return { passed, results }
}

function clip(lines: string[], bytes: number): { kept: string[]; omitted: number } {
  const kept: string[] = []
  let used = 0
  for (const line of lines) {
    used += Buffer.byteLength(line) + 1
    if (used > bytes) break
    kept.push(line)
  }
  return { kept, omitted: lines.length - kept.length }
}
