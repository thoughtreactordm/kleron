/**
 * The ACP client methods Kleron vends to Kiro: `fs/read_text_file`,
 * `fs/write_text_file` and `terminal/*`. WS28-1 proved Kiro routes `read_file`,
 * `fs_write` and `execute_bash` through these once they are advertised, which
 * makes them the hard boundary for reads, writes and shell (spec
 * `kiro-cli-acp-integration`, "Probe findings" § 2).
 *
 * Every operation goes through `evaluateAcpExecution` first. Terminals
 * live in a registry owned by one session entry: another session's terminal
 * ids are unknown here, retained output is capped, and the session reaps every
 * child on cancel, turn end, stop and crash. Kiro itself sends no
 * `terminal/kill` or `release` on cancel.
 *
 * Electron-free (vitest has no electron stub); `KiroAcpSession` owns one
 * instance per conversation.
 */
import { isWindows } from '@shared/platform'
import { spawn, type ChildProcess } from '../../platform/process'
import { wrapAgentSpawn } from '../../platform/agentContainment'
import fs from 'node:fs/promises'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import {
  RequestError,
  type CreateTerminalRequest,
  type CreateTerminalResponse,
  type EnvVariable,
  type KillTerminalRequest,
  type ReadTextFileRequest,
  type ReadTextFileResponse,
  type ReleaseTerminalRequest,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type TerminalExitStatus,
  type TerminalOutputRequest,
  type TerminalOutputResponse,
  type WaitForTerminalExitRequest,
  type WaitForTerminalExitResponse,
  type WriteTextFileRequest
} from '@agentclientprotocol/sdk'
import { killProcessGroup } from '../../platform/processTree'
import { redactAcpStderr } from '../acp/acpProcess'
import { evaluateAcpExecution } from '../acp/executionPolicy'
import { kiroMeta, type KiroPermissionMeta } from './types'

/** Output a terminal keeps, unless Kiro asks for less. Older output is dropped. */
export const MAX_TERMINAL_OUTPUT_BYTES = 1024 * 1024
/** Prefixed to `terminal/output` once older output was dropped. */
export const TRUNCATION_MARKER = '[Kleron: earlier output was truncated]\n'
const MAX_READ_BYTES = 10 * 1024 * 1024
/** SIGTERM to the process group, then SIGKILL after this. */
const KILL_GRACE_MS = 2000
/** After `exit`, how long to wait for the pipes to drain before reporting it. */
const CLOSE_AFTER_EXIT_MS = 100
const LOGGED_COMMAND_CHARS = 200

/**
 * Env Kiro may set on a client terminal. Probed: only `KIRO_SESSION_ID` and
 * `AWS_SDK_UA_APP_ID`. Anything else is dropped, because the user approves a
 * command string, not an env map, and a variable like `BASH_ENV` or
 * `LD_PRELOAD` would run code the user never saw.
 */
export function kiroTerminalEnv(env: readonly EnvVariable[] | null | undefined): {
  env: Record<string, string>
  dropped: string[]
} {
  const out: Record<string, string> = {}
  const dropped: string[] = []
  for (const { name, value } of env ?? []) {
    if (/^KIRO_[A-Z0-9_]+$/.test(name) || name === 'AWS_SDK_UA_APP_ID') out[name] = value
    else dropped.push(name)
  }
  return { env: out, dropped }
}

/**
 * Shell commands the user approved in this session. Kiro asks permission
 * before every shell call and then sends `terminal/create` with the same
 * string, so approval is bound to that exact string:
 *
 * - `allow_once` approves one run, and only until the turn ends.
 * - `allow_always` approves that exact string for the rest of the session.
 *   Kiro's own saved rule may be a pattern, but Kleron doesn't widen it: a
 *   different command Kiro runs without asking is refused.
 *
 * Approving `ls` therefore never approves `ls && rm -rf x`.
 */
export class KiroApprovals {
  private once = new Map<string, number>()
  private always = new Set<string>()

  /** Note what the user chose on a permission request. Non-shell requests are ignored. */
  record(request: RequestPermissionRequest, response: RequestPermissionResponse): void {
    if (response.outcome.outcome !== 'selected') return
    const meta = kiroMeta<KiroPermissionMeta>(request)
    const command = meta?.command
    if (typeof command !== 'string' || !command) return
    if (meta?.consent?.capability !== undefined && meta.consent.capability !== 'shell') return
    const { optionId } = response.outcome
    const kind = request.options.find((o) => o.optionId === optionId)?.kind
    if (kind === 'allow_once') this.once.set(command, (this.once.get(command) ?? 0) + 1)
    else if (kind === 'allow_always') this.always.add(command)
  }

  /** Use up one approval for `command`. False when the user never approved it. */
  consume(command: string): boolean {
    if (this.always.has(command)) return true
    const left = this.once.get(command) ?? 0
    if (!left) return false
    if (left === 1) this.once.delete(command)
    else this.once.set(command, left - 1)
    return true
  }

  /** A turn ended: unused one-time approvals don't carry into the next. */
  endTurn(): void {
    this.once.clear()
  }

  clear(): void {
    this.once.clear()
    this.always.clear()
  }
}

/** The refusal for a shell command nobody approved. */
export function unapprovedCommandReason(command: string): string {
  return (
    `Refused: Kleron runs only shell commands the user approved in this chat, and ${JSON.stringify(command)} ` +
    "wasn't approved. A saved Kiro permission rule doesn't count. Tell the user the command was " +
    'refused so they can run it themselves.'
  )
}

/** The shell Kleron tells Kiro about (`_meta.kiro.shellType`) and runs commands in. */
export function kiroShell(): { type: string; executable: string } {
  return isWindows()
    ? { type: 'powershell', executable: 'powershell.exe' }
    : { type: 'bash', executable: 'bash' }
}

export type KiroShellSpawn = (
  command: string,
  cwd: string,
  env: Record<string, string>
) => ChildProcess

/**
 * Run one command string in the advertised shell. On POSIX the child leads its
 * own process group, so a kill reaches whatever the shell forked too.
 */
const spawnShell: KiroShellSpawn = (command, cwd, env) => {
  const shell = kiroShell().executable
  if (process.platform === 'linux') {
    const wrapped = wrapAgentSpawn({ command: shell, args: ['-c', command] }, { role: 'kiro-tool' })
    if (wrapped.scope) {
      return spawn(wrapped.command, wrapped.args, {
        cwd,
        env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      })
    }
  }
  return spawn(command, {
    cwd,
    env,
    shell,
    detached: !isWindows(),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  })
}

export interface KiroClientToolsOptions {
  /** The allowed roots for this session, as `acpAllowedRoots` builds them. */
  roots(): readonly string[]
  /** The live Kiro session id; requests naming another session are refused. */
  sessionId(): string | undefined
  approvals: KiroApprovals
  spawnEnv(): Record<string, string>
  log(event: string, meta?: Record<string, unknown>): void
  /** Optional shell-check guard evaluated dynamically on every terminal/create (C7). */
  checkShellCommand?(command: string): string | null
  /** Test seam. */
  spawnShell?: KiroShellSpawn
}

interface ClientTerminal {
  id: string
  child: ChildProcess
  output: string
  bytes: number
  limit: number
  truncated: boolean
  exitStatus: TerminalExitStatus | null
  exited: Promise<TerminalExitStatus>
  killing: Promise<TerminalExitStatus> | null
}

/** A refusal Kiro sees as the tool error. Same shape as the probe's ENOENT reply. */
function refuse(message: string): RequestError {
  return new RequestError(-32603, message)
}

function asRequestError(err: unknown): RequestError {
  return err instanceof RequestError
    ? err
    : refuse(err instanceof Error ? err.message : String(err))
}

/** A command fit for a log line: secrets redacted, length bounded. */
function loggable(command: string): string {
  const redacted = redactAcpStderr(command)
  return redacted.length > LOGGED_COMMAND_CHARS
    ? `${redacted.slice(0, LOGGED_COMMAND_CHARS)}…`
    : redacted
}

/** Keep the last `limit` bytes of `t.output`, cut at a UTF-8 character boundary. */
function trimToLimit(t: ClientTerminal): void {
  if (t.bytes <= t.limit) return
  const buf = Buffer.from(t.output, 'utf8')
  let start = buf.length - t.limit
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start++
  t.output = buf.subarray(start).toString('utf8')
  t.bytes = buf.length - start
  t.truncated = true
}

export class KiroClientTools {
  private terminals = new Map<string, ClientTerminal>()
  private nextId = 1
  private readonly spawnShell: KiroShellSpawn

  constructor(private readonly opts: KiroClientToolsOptions) {
    this.spawnShell = opts.spawnShell ?? spawnShell
  }

  /** Terminals this session still owns. */
  get terminalCount(): number {
    return this.terminals.size
  }

  // ── fs/* ───────────────────────────────────────────────────────────────────

  async readTextFile(params: ReadTextFileRequest): Promise<ReadTextFileResponse> {
    this.assertSession(params.sessionId)
    const target = this.confine('read', params.path)
    try {
      const stat = await fs.stat(target)
      if (stat.size > MAX_READ_BYTES) {
        throw refuse(
          `Refused: ${target} is ${stat.size} bytes, over the ${MAX_READ_BYTES}-byte read limit.`
        )
      }
      let content = await fs.readFile(target, 'utf8')
      if (params.line != null || params.limit != null) {
        // `line` is 1-based; Kiro sends `line: 0` for "from the top".
        const start = Math.max(1, params.line ?? 1) - 1
        const end = params.limit != null ? start + Math.max(0, params.limit) : undefined
        content = content.split('\n').slice(start, end).join('\n')
      }
      return { content }
    } catch (err) {
      // ENOENT is how Kiro learns a file is new before writing it.
      throw asRequestError(err)
    }
  }

  async writeTextFile(params: WriteTextFileRequest): Promise<Record<string, never>> {
    this.assertSession(params.sessionId)
    const target = this.confine('write', params.path)
    try {
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, params.content, 'utf8')
    } catch (err) {
      throw asRequestError(err)
    }
    this.opts.log('client-fs', {
      op: 'write',
      path: target,
      bytes: Buffer.byteLength(params.content)
    })
    return {}
  }

  // ── terminal/* ─────────────────────────────────────────────────────────────

  createTerminal(params: CreateTerminalRequest): CreateTerminalResponse {
    this.assertSession(params.sessionId)
    const { command } = params
    const fail = (reason: string): never => {
      // The reason quotes the command, so it is redacted for the log too.
      this.opts.log('terminal-refused', {
        command: loggable(command),
        reason: redactAcpStderr(reason)
      })
      throw refuse(reason)
    }
    // Probed: Kiro sends one shell string. An argv form is unused, so it is
    // refused rather than half-supported.
    if (params.args?.length) {
      return fail(
        'Refused: Kleron runs a terminal command as one shell string; `args` is not supported.'
      )
    }
    const decision = evaluateAcpExecution(
      { kind: 'shell', command, cwd: params.cwd },
      this.opts.roots(),
      'Kiro'
    )
    if (!decision.allow) return fail(decision.reason)
    const checkRefusal = this.opts.checkShellCommand?.(command)
    if (checkRefusal) return fail(checkRefusal)
    if (!this.opts.approvals.consume(command)) return fail(unapprovedCommandReason(command))
    const cwd = decision.path

    const { env, dropped } = kiroTerminalEnv(params.env)
    const limit = Math.max(
      0,
      Math.min(params.outputByteLimit ?? MAX_TERMINAL_OUTPUT_BYTES, MAX_TERMINAL_OUTPUT_BYTES)
    )
    const child = this.spawnShell(command, cwd, { ...this.opts.spawnEnv(), ...env })
    const id = `term-${this.nextId++}`
    const terminal: ClientTerminal = {
      id,
      child,
      output: '',
      bytes: 0,
      limit,
      truncated: false,
      exitStatus: null,
      exited: null as unknown as Promise<TerminalExitStatus>,
      killing: null
    }
    terminal.exited = this.watch(terminal)
    this.terminals.set(id, terminal)
    this.opts.log('terminal-created', {
      terminalId: id,
      pid: child.pid,
      cwd,
      command: loggable(command),
      ...(dropped.length ? { envDropped: dropped } : {})
    })
    return { terminalId: id }
  }

  terminalOutput(params: TerminalOutputRequest): TerminalOutputResponse {
    const t = this.terminal(params)
    return {
      output: t.truncated ? TRUNCATION_MARKER + t.output : t.output,
      truncated: t.truncated,
      exitStatus: t.exitStatus
    }
  }

  async waitForExit(params: WaitForTerminalExitRequest): Promise<WaitForTerminalExitResponse> {
    const status = await this.terminal(params).exited
    return { exitCode: status.exitCode ?? null, signal: status.signal ?? null }
  }

  /** Kill the command; the terminal stays readable until it is released. */
  async killTerminal(params: KillTerminalRequest): Promise<Record<string, never>> {
    await this.kill(this.terminal(params))
    return {}
  }

  /** Kill the command if it is still running and forget the terminal. */
  releaseTerminal(params: ReleaseTerminalRequest): Record<string, never> {
    const t = this.terminal(params)
    this.terminals.delete(t.id)
    void this.kill(t)
    this.opts.log('terminal-released', { terminalId: t.id })
    return {}
  }

  /** Cancel: kill every command, which settles any pending `wait_for_exit`. */
  killAll(): Promise<void> {
    return Promise.all([...this.terminals.values()].map((t) => this.kill(t))).then(() => {})
  }

  /** Turn end, stop or crash: kill and forget every terminal. Resolves once all are reaped. */
  releaseAll(): Promise<void> {
    const all = [...this.terminals.values()]
    this.terminals.clear()
    return Promise.all(all.map((t) => this.kill(t))).then(() => {})
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private assertSession(sessionId: string): void {
    const own = this.opts.sessionId()
    if (own && sessionId !== own) {
      throw refuse('Refused: this request names a different Kiro session.')
    }
  }

  private confine(kind: 'read' | 'write', raw: string): string {
    const decision = evaluateAcpExecution({ kind, path: raw }, this.opts.roots(), 'Kiro')
    if (decision.allow) return decision.path
    this.opts.log('client-fs', { op: kind, refused: true, reason: decision.reason })
    throw refuse(decision.reason)
  }

  /** Only this session's terminals resolve; any other id is unknown. */
  private terminal(params: { sessionId: string; terminalId: string }): ClientTerminal {
    this.assertSession(params.sessionId)
    const t = this.terminals.get(params.terminalId)
    if (!t) throw refuse(`Unknown terminal ${JSON.stringify(params.terminalId)}.`)
    return t
  }

  private watch(t: ClientTerminal): Promise<TerminalExitStatus> {
    const append = (text: string): void => {
      if (!text) return
      t.output += text
      t.bytes += Buffer.byteLength(text)
      trimToLimit(t)
    }
    for (const stream of [t.child.stdout, t.child.stderr]) {
      const decoder = new StringDecoder('utf8')
      stream?.on('data', (chunk: Buffer) => append(decoder.write(chunk)))
      stream?.on('end', () => append(decoder.end()))
    }
    return new Promise<TerminalExitStatus>((resolve) => {
      const settle = (status: TerminalExitStatus): void => {
        if (t.exitStatus) return
        t.exitStatus = status
        this.opts.log('terminal-exit', { terminalId: t.id, ...status })
        resolve(status)
      }
      t.child.once('error', (err) => {
        append(`\n[Kleron: couldn't run the command: ${err.message}]\n`)
        settle({ exitCode: null, signal: null })
      })
      // `close` follows once the pipes drain; a forked child that keeps them
      // open must not hold the exit status hostage.
      t.child.once('exit', (code, signal) => {
        const status = { exitCode: code, signal }
        t.child.once('close', () => settle(status))
        setTimeout(() => settle(status), CLOSE_AFTER_EXIT_MS).unref?.()
      })
    })
  }

  private kill(t: ClientTerminal): Promise<TerminalExitStatus> {
    if (t.exitStatus) {
      // The shell is gone, but a job it backgrounded may still hold the group.
      killProcessGroup(t.child, 'SIGKILL')
      return Promise.resolve(t.exitStatus)
    }
    if (t.killing) return t.killing
    killProcessGroup(t.child, 'SIGTERM')
    const hard = setTimeout(() => killProcessGroup(t.child, 'SIGKILL'), KILL_GRACE_MS)
    t.killing = t.exited.finally(() => clearTimeout(hard))
    return t.killing
  }
}
