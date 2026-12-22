/**
 * One ACP agent child process (`kiro-cli acp`, `agy acp`) and its NDJSON
 * stream: the generic plumbing every ACP client in Kleron shares. Brand
 * specifics (argv, sign-in, `_meta.*`) stay in each adapter. Electron-free so
 * the sessions and runners built on it stay reachable from vitest.
 */
import { spawn } from '../../platform/process'
import { Readable, Writable } from 'stream'
import { ndJsonStream, type Stream } from '@agentclientprotocol/sdk'
import { resolveSpawnTarget } from '../../platform/executable'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { killProcessGroup } from '../../platform/processTree'
import {
  wrapAgentSpawn,
  type AgentContainmentRequest,
  type AgentOomResult
} from '../../platform/agentContainment'

/** stdin EOF often doesn't exit the child, so SIGTERM after this, then SIGKILL. */
const TERMINATE_GRACE_MS = 2000
const STDERR_TAIL_LINES = 20

export interface AcpExit {
  code: number | null
  signal: string | null
  /** Set when the process could not be spawned at all (e.g. ENOENT). */
  spawnError?: string
  /** Set when the agent's Linux systemd scope was OOM-killed (`Result=oom-kill`). */
  oom?: AgentOomResult
}

export interface AcpProcess {
  stream: Stream
  /** Resolves once the process has exited (or failed to spawn). */
  exited: Promise<AcpExit>
  /** Close stdin, then SIGTERM after a grace period, then SIGKILL. Resolves on exit. */
  terminate(): Promise<AcpExit>
  /** The last few stderr lines, already redacted. */
  stderrTail(): string[]
}

export interface AcpSpawnOptions {
  /** Executable name, resolved through PATH (and `.cmd` shims on Windows). */
  command: string
  args: string[]
  cwd: string
  /** Variables to set on top of the agent spawn env; `undefined` removes one. */
  env?: Record<string, string | undefined>
  /** Literal values (an API key) that must never reach a log line. */
  secrets?: string[]
  /** Extra install directories to resolve the command through (see `wellKnownExecutableDirs`). */
  extraDirs?: string[]
  /** Optional containment metadata (role, sessionKey, gated) for Linux memory scopes. */
  containment?: Pick<AgentContainmentRequest, 'role' | 'sessionKey' | 'gated'>
  onStderrLine: (line: string) => void
}

/**
 * Strip what must never reach a log or an error card: URLs (tokenized MCP and
 * auth endpoints), JWTs, credential-looking key/value pairs, env assignments
 * and email addresses.
 */
export function redactAcpStderr(line: string): string {
  return line
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>')
    .replace(/eyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]+)?/g, '<jwt>')
    .replace(/\b(bearer\s+)\S+/gi, '$1<redacted>')
    .replace(
      /\b((?:token|access[_-]?token|refresh[_-]?token|secret|password|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
      '$1<redacted>'
    )
    .replace(/\b([A-Z][A-Z0-9_]{2,})=\S+/g, '$1=<redacted>')
    .replace(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi, '<email>')
}

/** The agent spawn env with `extra` applied; also used for `agy usage --json`. */
export function spawnEnv(extra: AcpSpawnOptions['env']): NodeJS.ProcessEnv {
  const env = buildAgentSpawnEnv()
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (value === undefined) delete env[key]
    else env[key] = value
  }
  return env
}

export function spawnAcpProcess(opts: AcpSpawnOptions): AcpProcess {
  const target = resolveSpawnTarget(
    opts.command,
    opts.args,
    opts.extraDirs?.length ? { extraDirs: opts.extraDirs } : undefined
  )
  const wrapped = wrapAgentSpawn(target, {
    role: opts.containment?.role ?? `acp-${opts.command}`,
    ...(opts.containment?.sessionKey !== undefined && {
      sessionKey: opts.containment.sessionKey
    }),
    ...(opts.containment?.gated !== undefined && { gated: opts.containment.gated })
  })
  const proc = spawn(wrapped.command, wrapped.args, {
    cwd: opts.cwd,
    env: spawnEnv(opts.env),
    stdio: ['pipe', 'pipe', 'pipe'],
    // POSIX: lead a process group so termination can signal the whole tree
    // (the agent's shell children included). Windows must not detach: it
    // would open a new console window, and taskkill /T needs no group.
    detached: process.platform !== 'win32'
  })
  const secrets = (opts.secrets ?? []).filter((s) => s.length >= 8)
  const redact = (raw: string): string => {
    let line = raw
    for (const secret of secrets) line = line.split(secret).join('<redacted>')
    return redactAcpStderr(line)
  }

  const tail: string[] = []
  let partial = ''
  proc.stderr?.setEncoding('utf8')
  proc.stderr?.on('data', (chunk: string) => {
    const lines = (partial + chunk).split('\n')
    partial = lines.pop() ?? ''
    for (const raw of lines) {
      const line = redact(raw.trimEnd())
      if (!line) continue
      tail.push(line)
      if (tail.length > STDERR_TAIL_LINES) tail.shift()
      opts.onStderrLine(line)
    }
  })

  let terminating: Promise<AcpExit> | null = null
  const exited = new Promise<AcpExit>((resolve) => {
    proc.once('exit', (code, signal) => {
      if (wrapped.scope && !terminating && (signal || (code ?? 0) !== 0)) {
        void wrapped.scope
          .inspectExit({ code, signal })
          .then((oom) => resolve(oom.oomKilled ? { code, signal, oom } : { code, signal }))
          .catch(() => {
            // scope inspection failed: report the raw exit code/signal
            resolve({ code, signal })
          })
        return
      }
      resolve({ code, signal })
    })
    proc.once('error', (err) => resolve({ code: null, signal: null, spawnError: err.message }))
  })
  // A dead child's stdin raises EPIPE on the next write; the exit path reports it.
  proc.stdin?.on('error', () => {})

  const terminate = (): Promise<AcpExit> => {
    if (terminating) return terminating
    proc.stdin?.end()
    // Give the agent a brief stdin-EOF grace window to flush session state and
    // exit cleanly (critical on Windows where `killProcessGroup` runs
    // `taskkill /T /F` immediately). If it does not exit on EOF within
    // TERMINATE_GRACE_MS, escalate to `killProcessGroup` (walking the process
    // tree on Windows or signalling the process group on POSIX so spawned
    // shells do not outlive the root), then SIGKILL at 2× grace. Timers are
    // unref'd so escalation can never keep the main process alive during quit.
    const term = setTimeout(() => killProcessGroup(proc, 'SIGTERM'), TERMINATE_GRACE_MS)
    term.unref?.()
    const kill = setTimeout(() => killProcessGroup(proc, 'SIGKILL'), TERMINATE_GRACE_MS * 2)
    kill.unref?.()
    terminating = exited.finally(() => {
      clearTimeout(term)
      clearTimeout(kill)
    })
    return terminating
  }

  const stream = ndJsonStream(
    Writable.toWeb(proc.stdin!) as WritableStream<Uint8Array>,
    Readable.toWeb(proc.stdout!) as ReadableStream<Uint8Array>
  )
  return { stream, exited, terminate, stderrTail: () => [...tail] }
}
