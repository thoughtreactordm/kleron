// delegate/shellGate.ts — the one place a delegate's shell command is decided,
// whatever brand asked.
//
// Every brand's pre-execution check reduces to a `ShellGateRequest` (the
// command, plus the directory it would run in) and gets a
// `DelegateCommandDecision` back from `gateShellCommand`. What differs is only
// the transport, declared per brand as `adapter.shellGate` (see
// `ShellGateRecipe` in `shared/adapters/types.ts`):
//
// - `in-process` brands call `gateShellCommand` directly — `makeRunTool` for
//   the HTTP-agentic runner, `policyShellInteractionHandler` for Antigravity.
// - hook brands (Claude, Codex, Cursor) run `shellHookScriptSource()` as their
//   pre-shell hook. The script forwards the hook's stdin to the gate route on
//   the Kleron MCP server, where `SHELL_HOOK_CODECS[wire]` parses it, this
//   module decides, and the codec formats the answer in that CLI's dialect.
//
// Deciding in main (not in the hook process) keeps one allowlist read, one
// `[delegate-policy]` log line per decision, and one set of tests.
//
// Electron-free, like `./commandPolicy`, so it stays unit-testable.

import type { AgentBrand, ShellGateWire } from '../../../shared/adapters/types'
import { DELEGATE_BRAND_OF_AGENT } from '../../../shared/delegate/route'
import {
  enforceDelegateCommand,
  logPolicyDecision,
  type DelegateCommandDecision
} from './commandPolicy'
import { isRealPathWithinRoot } from '../../util/pathConfinement'
import type { DelegateBrand } from './delegateId'

/** The adapter a delegate brand runs on (`codex` → `openai`), or undefined if none. */
export function adapterBrandOf(brand: DelegateBrand): AgentBrand | undefined {
  return (Object.keys(DELEGATE_BRAND_OF_AGENT) as AgentBrand[]).find(
    (agent) => DELEGATE_BRAND_OF_AGENT[agent] === brand
  )
}

/** What every brand's pre-execution check reduces to. */
export interface ShellGateRequest {
  command: string
  /** Directory the command would run in, when the brand reports one. */
  cwd?: string
}

/** The run a gate decision is made for. */
export interface ShellGateContext {
  brand: DelegateBrand
  /** Project root the delegate is confined to. */
  root: string
  allowlist: readonly string[]
}

/**
 * Decide one shell command for a delegate: a working directory outside the
 * project root is refused first, then the command itself goes through
 * `enforceDelegateCommand`. Both paths log a `[delegate-policy]` line tagged
 * with the brand.
 */
export function gateShellCommand(
  req: ShellGateRequest,
  ctx: ShellGateContext
): DelegateCommandDecision {
  // Real paths: a symlinked directory inside the root must not carry the
  // shell out of it.
  if (req.cwd && !isRealPathWithinRoot(ctx.root, req.cwd)) {
    const reason = `Refused: working directory ${JSON.stringify(req.cwd)} is outside the project root.`
    // Not a command decision, so it bypasses `enforceDelegateCommand` — but the
    // review tooling greps `[delegate-policy]` lines, so match that shape.
    logPolicyDecision(ctx.brand, 'refuse', req.command, reason)
    return { allow: false, reason }
  }
  return enforceDelegateCommand(req.command, { brand: ctx.brand }, ctx.allowlist)
}

/** Hook wires — every `ShellGateWire` except `in-process`. */
export type ShellHookWire = Exclude<ShellGateWire, 'in-process'>

/**
 * What a hook payload turned out to be: a shell command to decide, a call the
 * gate has no opinion on (a non-shell tool), or unreadable (fails closed).
 */
export type ShellHookInput = { kind: 'shell'; request: ShellGateRequest } | { kind: 'pass' } | null

/** Translates one CLI's hook dialect to and from the gate's request/decision. */
export interface ShellHookCodec {
  parse(payload: unknown): ShellHookInput
  /** Hook stdout for a decision; `''` means "no opinion, carry on". */
  format(decision: DelegateCommandDecision): string
  /** Hook stdout for an event the gate has no opinion on. */
  pass: string
}

function field(obj: unknown, key: string): unknown {
  return typeof obj === 'object' && obj !== null ? (obj as Record<string, unknown>)[key] : undefined
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Claude's `PreToolUse` wire, which Codex also speaks. Shell calls arrive as
 * `tool_name: "Bash"` (or Claude's Windows `"PowerShell"` tool) with
 * `tool_input.command`; anything else passes (Codex's `apply_patch` also
 * carries a `tool_input.command`, so the name is what counts). An allow is
 * silence, not `permissionDecision: "allow"` — an explicit allow would skip the
 * CLI's own permission checks, including the user's deny rules.
 */
const SHELL_TOOL_NAMES = new Set(['Bash', 'PowerShell'])

const PRETOOLUSE_CODEC: ShellHookCodec = {
  parse(payload) {
    if (!SHELL_TOOL_NAMES.has(String(field(payload, 'tool_name')))) return { kind: 'pass' }
    const command = nonEmptyString(field(field(payload, 'tool_input'), 'command'))
    if (!command) return null
    return { kind: 'shell', request: { command, cwd: nonEmptyString(field(payload, 'cwd')) } }
  },
  format(decision) {
    if (decision.allow) return ''
    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: decision.reason
      }
    })
  },
  pass: ''
}

/**
 * Cursor's `beforeShellExecution` wire. Only shell commands reach it. `cwd`
 * arrives empty in `-p` mode, so the first workspace root stands in.
 */
const BEFORE_SHELL_CODEC: ShellHookCodec = {
  parse(payload) {
    const command = nonEmptyString(field(payload, 'command'))
    if (!command) return null
    const roots = field(payload, 'workspace_roots')
    const cwd =
      nonEmptyString(field(payload, 'cwd')) ??
      (Array.isArray(roots) ? nonEmptyString(roots[0]) : undefined)
    return { kind: 'shell', request: { command, cwd } }
  },
  format(decision) {
    return JSON.stringify(
      decision.allow
        ? { permission: 'allow' }
        : { permission: 'deny', user_message: decision.reason, agent_message: decision.reason }
    )
  },
  pass: JSON.stringify({ permission: 'allow' })
}

export const SHELL_HOOK_CODECS: Readonly<Record<ShellHookWire, ShellHookCodec>> = {
  'pretooluse-hook': PRETOOLUSE_CODEC,
  'before-shell-hook': BEFORE_SHELL_CODEC
}

/**
 * Answer one hook payload: parse it in the wire's dialect, decide, and format
 * the hook's stdout. An unreadable shell payload is refused, not passed.
 */
export function answerShellHook(
  wire: ShellHookWire,
  payload: unknown,
  ctx: ShellGateContext
): string {
  const codec = SHELL_HOOK_CODECS[wire]
  const input = codec.parse(payload)
  if (input?.kind === 'pass') return codec.pass
  if (!input) {
    const reason = 'Refused: the command could not be read from the hook payload.'
    console.warn(`[delegate-policy] refuse brand=${ctx.brand} (unreadable) — ${reason}`)
    return codec.format({ allow: false, reason })
  }
  return codec.format(gateShellCommand(input.request, ctx))
}

/** Env var the hook script reads its gate URL from (set on the CLI's spawn). */
export const SHELL_GATE_URL_ENV = 'KLERON_SHELL_GATE_URL'

const GATE_UNREACHABLE =
  "Refused: Kleron's command gate could not be reached, so no shell command can be approved."

/**
 * What the hook script prints when it cannot reach the gate. Also the expected
 * preflight output: run with no gate URL, a working hook prints exactly this.
 */
export function shellHookRefusal(wire: ShellHookWire): string {
  return SHELL_HOOK_CODECS[wire].format({ allow: false, reason: GATE_UNREACHABLE })
}

/**
 * Source of the hook script every hook brand runs (CommonJS, executed by
 * Electron's own binary under `ELECTRON_RUN_AS_NODE`, so it needs no Node on
 * PATH). It relays stdin to the gate and prints the reply. It never decides
 * itself: any failure — no URL, a network error, a non-200 — prints the
 * wire's refusal, so the gate fails closed. The wire comes in as argv[2].
 */
export function shellHookScriptSource(): string {
  const refusals = Object.fromEntries(
    (Object.keys(SHELL_HOOK_CODECS) as ShellHookWire[]).map((wire) => [
      wire,
      shellHookRefusal(wire)
    ])
  )
  return `// Generated by Kleron (delegate/shellGate.ts). Relays a CLI pre-shell hook to Kleron's command gate.
'use strict'
const http = require('http')
const REFUSALS = ${JSON.stringify(refusals)}
const refusal = REFUSALS[process.argv[2]] || REFUSALS['pretooluse-hook']
let done = false
function finish(body) {
  if (done) return
  done = true
  process.stdout.write(body, () => process.exit(0))
}
const url = process.env.${SHELL_GATE_URL_ENV}
const chunks = []
process.stdin.on('data', (c) => chunks.push(c))
process.stdin.on('end', () => {
  if (!url) return finish(refusal)
  const req = http.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, timeout: 10000 }, (res) => {
    const out = []
    res.on('data', (c) => out.push(c))
    res.on('end', () => finish(res.statusCode === 200 ? Buffer.concat(out).toString('utf8') : refusal))
    res.on('error', () => finish(refusal))
  })
  req.on('timeout', () => { req.destroy(); finish(refusal) })
  req.on('error', () => finish(refusal))
  req.end(Buffer.concat(chunks))
})
`
}

/** Quote one argument for the hook command line (run by sh or cmd.exe). */
function quoteArg(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`
}

/**
 * The command line a CLI runs as its pre-shell hook.
 *
 * On POSIX the line sets `ELECTRON_RUN_AS_NODE` itself, via `/usr/bin/env`,
 * instead of relying on the CLI to inherit it. Cursor's agent shell drops
 * that variable before every command — its zsh/bash state dump runs
 * `builtin unset ELECTRON_RUN_AS_NODE` — and then runs this line. Without
 * the variable, `process.execPath` is the packaged app binary: on macOS that
 * opens a new Kleron window per shell attempt, and the process stays alive
 * after the window closes. `/usr/bin/env` applies the variable to the exec
 * even when the parent shell has unset it, and a heredoc on this command
 * (how Cursor delivers the hook payload) is still the script's stdin.
 */
export function shellHookCommand(
  execPath: string,
  scriptPath: string,
  wire: ShellHookWire
): string {
  const invocation = `${quoteArg(execPath)} ${quoteArg(scriptPath)} ${wire}`
  if (process.platform === 'win32') return invocation
  return `/usr/bin/env ELECTRON_RUN_AS_NODE=1 ${invocation}`
}
