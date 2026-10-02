/**
 * One `kiro-cli acp` child process and its NDJSON ACP stream. Electron-free so
 * `KiroAcpSession` stays reachable from vitest.
 */
import { spawn } from 'child_process'
import { Readable, Writable } from 'stream'
import { ndJsonStream, type Stream } from '@agentclientprotocol/sdk'
import { resolveSpawnTarget } from '../../platform/executable'
import { buildAgentSpawnEnv } from '../../platform/environment'

/** Locked by WS28-1: V3 engine, and the wrapper answers auth from its own store. */
export const KIRO_ACP_ARGV = ['acp', '--agent-engine=v3', '--auth-method=cli']

/** stdin EOF often doesn't exit the child, so SIGTERM after this, then SIGKILL. */
const TERMINATE_GRACE_MS = 2000
const STDERR_TAIL_LINES = 20

export interface KiroExit {
  code: number | null
  signal: string | null
  /** Set when the process could not be spawned at all (e.g. ENOENT). */
  spawnError?: string
}

export interface KiroProcess {
  stream: Stream
  /** Resolves once the process has exited (or failed to spawn). */
  exited: Promise<KiroExit>
  /** Close stdin, SIGTERM after a grace period, then SIGKILL. Resolves on exit. */
  terminate(): Promise<KiroExit>
  /** The last few stderr lines, already redacted. */
  stderrTail(): string[]
}

/**
 * Strip what must never reach a log or an error card: URLs (tokenized MCP and
 * auth endpoints), JWTs, credential-looking key/value pairs, env assignments
 * and email addresses.
 */
export function redactKiroStderr(line: string): string {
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

export function spawnKiroProcess(cwd: string, onStderrLine: (line: string) => void): KiroProcess {
  const target = resolveSpawnTarget('kiro-cli', KIRO_ACP_ARGV)
  const proc = spawn(target.command, target.args, {
    cwd,
    env: buildAgentSpawnEnv(),
    stdio: ['pipe', 'pipe', 'pipe']
  })

  const tail: string[] = []
  let partial = ''
  proc.stderr?.setEncoding('utf8')
  proc.stderr?.on('data', (chunk: string) => {
    const lines = (partial + chunk).split('\n')
    partial = lines.pop() ?? ''
    for (const raw of lines) {
      const line = redactKiroStderr(raw.trimEnd())
      if (!line) continue
      tail.push(line)
      if (tail.length > STDERR_TAIL_LINES) tail.shift()
      onStderrLine(line)
    }
  })

  const exited = new Promise<KiroExit>((resolve) => {
    proc.once('exit', (code, signal) => resolve({ code, signal }))
    proc.once('error', (err) => resolve({ code: null, signal: null, spawnError: err.message }))
  })
  // A dead child's stdin raises EPIPE on the next write; the exit path reports it.
  proc.stdin?.on('error', () => {})

  let terminating: Promise<KiroExit> | null = null
  const terminate = (): Promise<KiroExit> => {
    if (terminating) return terminating
    proc.stdin?.end()
    const term = setTimeout(() => proc.kill('SIGTERM'), TERMINATE_GRACE_MS)
    const kill = setTimeout(() => proc.kill('SIGKILL'), TERMINATE_GRACE_MS * 2)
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
