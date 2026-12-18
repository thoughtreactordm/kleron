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
//   the HTTP-agentic runner, `agyPermissionVerdict` for Antigravity.
// - hook brands (Claude, Codex, Cursor) run `shellHookScriptSource()` as their
//   pre-shell hook. The script forwards the hook's stdin to the gate route on
//   the Kleron MCP server, where `SHELL_HOOK_CODECS[wire]` parses it, this
//   module decides, and the codec formats the answer in that CLI's dialect.
//
// A Familiar run reuses the same transport with wider matchers (spec-familiar
// §14.1): its hooks cover every tool, `TOOL_HOOK_CODECS` map each payload
// into a `ToolGateCall`, and the run's `ToolGate` decides. agy (`agy acp`)
// has only this tool-scope wire: its delegate shell stays in-process.
//
// Deciding in main (not in the hook process) keeps one allowlist read, one
// `[delegate-policy]` log line per decision, and one set of tests.
//
// Electron-free, like `./commandPolicy`, so it stays unit-testable.

import { isWindows } from '@shared/platform'
import type { AgentBrand, GateHookWire, ShellGateWire } from '../../../shared/adapters/types'
import type { ToolGate, ToolGateCall, ToolGateVerdict } from '../../../shared/permissions'
import { DELEGATE_BRAND_OF_AGENT } from '../../../shared/delegate/route'
import { CURSOR_KLERON_MCP_SERVER } from '../../../shared/adapters/cursor'
import { agyMcpTool } from '../../../shared/adapters/antigravity'
import {
  enforceDelegateCommand,
  logPolicyDecision,
  type DelegateCommandDecision
} from './commandPolicy'
import { isRealPathWithinRoot } from '../../util/pathConfinement'
import type { DelegateBrand } from './delegateId'

/** The adapter a delegate brand runs on (`codex` → `openai`), or undefined if none. */
export function adapterBrandOf(brand: DelegateBrand): AgentBrand | undefined {
  // Gemini delegates use the Antigravity adapter's in-process gate, but the
  // brand stays out of DELEGATE_BRAND_OF_AGENT: they never run as that chat agent.
  if (brand === 'antigravity') return 'antigravity'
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

/**
 * What a tool-scope hook payload turned out to be: a call to decide, one that
 * another hook of the same CLI decides (Cursor's `preToolUse` leaves MCP calls
 * to `beforeMCPExecution`, which names the server), or unreadable.
 */
export type ToolHookInput = { kind: 'tool'; call: ToolGateCall } | { kind: 'pass' } | null

/** Translates one CLI's hook dialect to and from a {@link ToolGate}. */
export interface ToolHookCodec {
  parse(payload: unknown): ToolHookInput
  format(verdict: ToolGateVerdict): string
  pass: string
}

const verdictDecision = (v: ToolGateVerdict): DelegateCommandDecision =>
  v.allow ? { allow: true } : { allow: false, reason: v.reason }

/** The first workspace root: Cursor's `cwd` arrives empty in `-p` mode. */
function cursorCwd(payload: unknown, input?: unknown): string | undefined {
  const roots = field(payload, 'workspace_roots')
  return (
    nonEmptyString(field(input, 'cwd')) ??
    nonEmptyString(field(payload, 'cwd')) ??
    (Array.isArray(roots) ? nonEmptyString(roots[0]) : undefined)
  )
}

const MCP_TOOL_NAME = /^mcp__.+?__(.+)$/

const CURSOR_FORMAT = (v: ToolGateVerdict): string => BEFORE_SHELL_CODEC.format(verdictDecision(v))

/** agy's `PreToolUse` answers. Every other output, `{}` included, denies the call. */
export type AgyHookDecision = 'allow' | 'deny' | 'ask' | 'force_ask'

/**
 * agy hook stdout for one decision. `ask` is the only "no opinion": agy reads
 * `{}` (no decision) as a deny, so a pass-through hook must say `ask`.
 */
export function agyHookAnswer(decision: AgyHookDecision, reason?: string): string {
  return JSON.stringify(reason ? { decision, reason } : { decision })
}

/** "No opinion": defer to agy's own policy for the session's mode. */
export const AGY_HOOK_PASS = agyHookAnswer('ask')

/**
 * agy's `PreToolUse` wire (WS40-8). Stdin is camelCase: `toolCall {id, name,
 * args}`, `cwd`, and `conversationId`, which is the ACP `sessionId`. Args are
 * capitalised (`write_file {Path, Content}`, `edit_file {Path, Target,
 * Replacement}`, `run_command {CommandLine}`), and MCP tools are named
 * `mcp_<server>_<tool>`. A gate allow answers `ask`, not `allow`, for the same
 * reason Claude's is silence: an explicit allow would skip agy's own checks,
 * including the user's deny rules. A deny's reason reaches the model, and the
 * turn carries on.
 *
 * Calls reach the gate under the names agy's ACP permission requests get
 * (`acpGateCalls`): `fs_write {path}`, `read {path}`, `shell {command}` and
 * the MCP tool's own name (WS40-10). So the gate's policy reads them like any
 * brand's, and a request agy raises after the hook said `ask` (same call id)
 * gets the hook's verdict back from the ledger instead of a second decision.
 */
const AGY_PRETOOLUSE_CODEC: ToolHookCodec = {
  parse(payload) {
    const toolCall = field(payload, 'toolCall')
    const tool = nonEmptyString(field(toolCall, 'name'))
    if (!tool) return null
    const args = field(toolCall, 'args') ?? {}
    const cwd = nonEmptyString(field(payload, 'cwd'))
    return {
      kind: 'tool',
      call: {
        ...agyGateCall(tool, args, cwd),
        toolUseId: nonEmptyString(field(toolCall, 'id')),
        sessionId: nonEmptyString(field(payload, 'conversationId'))
      }
    }
  },
  format: (v) => (v.allow ? AGY_HOOK_PASS : agyHookAnswer('deny', v.reason)),
  pass: AGY_HOOK_PASS
}

/** agy's file-writing tools: `write_file` creates a file, `edit_file` changes one. */
const AGY_WRITE_TOOLS = new Set(['write_file', 'edit_file'])

/** agy's file-reading tools. */
const AGY_READ_TOOLS = new Set(['read_file', 'view_file'])

/** agy's capitalised argument names → the ones every gate policy reads. */
const AGY_ARG_KEYS: Record<string, string> = {
  Path: 'path',
  AbsolutePath: 'path',
  TargetFile: 'path',
  CommandLine: 'command',
  Cwd: 'cwd'
}

/** One agy tool call as the gate sees it (see {@link AGY_PRETOOLUSE_CODEC}). */
function agyGateCall(
  tool: string,
  args: unknown,
  cwd: string | undefined
): Pick<ToolGateCall, 'tool' | 'input' | 'mcp' | 'cwd'> {
  const mcp = agyMcpTool(tool, undefined, args)
  if (mcp) {
    const source =
      mcp.args ?? (args && typeof args === 'object' && !Array.isArray(args) ? args : {})
    const input: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(source)) {
      if (key !== 'toolSummary') input[AGY_ARG_KEYS[key] ?? key] = value
    }
    return { tool: mcp.tool, input, mcp: { server: mcp.server, tool: mcp.tool }, cwd }
  }
  const input: Record<string, unknown> = {}
  if (args && typeof args === 'object') {
    for (const [key, value] of Object.entries(args)) {
      // agy's own one-line summary of the call: not part of what it does.
      if (key !== 'toolSummary') input[AGY_ARG_KEYS[key] ?? key] = value
    }
  }
  const path = typeof input.path === 'string' ? input.path : undefined
  if (AGY_WRITE_TOOLS.has(tool)) return { tool: 'fs_write', input: path ? { path } : input, cwd }
  if (AGY_READ_TOOLS.has(tool)) return { tool: 'read', input: path ? { path } : input, cwd }
  if (tool === 'run_command') {
    const runIn = typeof input.cwd === 'string' && input.cwd ? input.cwd : cwd
    return { tool: 'shell', input: { command: input.command }, cwd: runIn }
  }
  return { tool, input, cwd }
}

/**
 * The Antigravity chat's hook answer (WS40-11). agy's `default` mode asks
 * before a write only in a trusted folder, so there the hook forces exactly
 * one `session/request_permission` per write, with its diff, trusted or not.
 * Everything else, and every call in another mode, defers to agy (`ask`):
 * `accept-edits` ignores `force_ask` on writes anyway, and `plan` already
 * asks. An unknown mode counts as `default`, the one a session opens in.
 */
export function agyChatHookAnswer(payload: unknown, mode: string | undefined): string {
  const tool = nonEmptyString(field(field(payload, 'toolCall'), 'name'))
  // In every mode: Kleron's chat can't show agy's own question prompt (Q3).
  if (tool && AGY_NATIVE_ASK_TOOLS.has(tool)) return agyHookAnswer('deny', AGY_NATIVE_ASK_REASON)
  if (mode && mode !== 'default') return AGY_HOOK_PASS
  return tool && AGY_WRITE_TOOLS.has(tool) ? agyHookAnswer('force_ask') : AGY_HOOK_PASS
}

/**
 * agy's built-in question tool. Its prompt is agy's own UI, which Kleron's
 * chat never shows, so the question was cancelled or skipped. The chat hook
 * denies it and the reason (which reaches the model; the turn carries on)
 * points at Kleron's question card instead.
 */
const AGY_NATIVE_ASK_TOOLS = new Set(['ask_question'])

export const AGY_NATIVE_ASK_REASON =
  "Kleron can't show ask_question. To ask the user, call the Kleron MCP tool kleron_ask_user " +
  '(mcp_kleron_kleron_ask_user) with the same question and options. If that tool is not ' +
  'available, ask the question in your reply and end your turn.'

/**
 * Tool-scope codecs. Claude and Codex share the PreToolUse wire: every tool
 * arrives with `tool_name`, `tool_input` and `tool_use_id`, and Claude's MCP
 * calls also name their server in `mcp_server.name`. Cursor splits the same
 * information across three hooks that share one `tool_use_id`.
 */
export const TOOL_HOOK_CODECS: Readonly<Record<GateHookWire, ToolHookCodec>> = {
  'pretooluse-hook': {
    parse(payload) {
      const tool = nonEmptyString(field(payload, 'tool_name'))
      if (!tool) return null
      const server = nonEmptyString(field(field(payload, 'mcp_server'), 'name'))
      const mcpTool = MCP_TOOL_NAME.exec(tool)?.[1]
      return {
        kind: 'tool',
        call: {
          tool,
          input: field(payload, 'tool_input') ?? {},
          ...(server && mcpTool && { mcp: { server, tool: mcpTool } }),
          cwd: nonEmptyString(field(payload, 'cwd')),
          toolUseId: nonEmptyString(field(payload, 'tool_use_id'))
        }
      }
    },
    format: (v) => PRETOOLUSE_CODEC.format(verdictDecision(v)),
    pass: ''
  },
  'cursor-pre-tool-hook': {
    parse(payload) {
      const tool = nonEmptyString(field(payload, 'tool_name'))
      if (!tool) return null
      if (tool.startsWith('MCP:')) return { kind: 'pass' }
      const input = field(payload, 'tool_input') ?? {}
      return {
        kind: 'tool',
        call: {
          tool,
          input,
          cwd: cursorCwd(payload, input),
          toolUseId: nonEmptyString(field(payload, 'tool_use_id'))
        }
      }
    },
    format: CURSOR_FORMAT,
    pass: BEFORE_SHELL_CODEC.pass
  },
  'before-shell-hook': {
    parse(payload) {
      const command = nonEmptyString(field(payload, 'command'))
      if (!command) return null
      return {
        kind: 'tool',
        call: {
          tool: 'Shell',
          input: { command },
          cwd: cursorCwd(payload),
          toolUseId: nonEmptyString(field(payload, 'tool_use_id'))
        }
      }
    },
    format: CURSOR_FORMAT,
    pass: BEFORE_SHELL_CODEC.pass
  },
  'before-mcp-hook': {
    parse(payload) {
      const tool = nonEmptyString(field(payload, 'tool_name'))
      const server = nonEmptyString(field(payload, 'mcp_server_name'))
      if (!tool || !server) return null
      // `tool_input` arrives as a JSON string; an unparseable one is unreadable.
      const raw = field(payload, 'tool_input')
      let input: unknown = raw ?? {}
      if (typeof raw === 'string') {
        try {
          input = raw ? JSON.parse(raw) : {}
        } catch {
          // surfaced: null makes the gate refuse the call as an unreadable payload
          return null
        }
      }
      return {
        kind: 'tool',
        call: {
          tool,
          input,
          // Kleron's bridge arrives through its plugin, under the plugin's id.
          mcp: { server: server === CURSOR_KLERON_MCP_SERVER ? 'kleron' : server, tool },
          cwd: cursorCwd(payload),
          toolUseId: nonEmptyString(field(payload, 'tool_use_id'))
        }
      }
    },
    format: CURSOR_FORMAT,
    pass: BEFORE_SHELL_CODEC.pass
  },
  'agy-pretooluse-hook': AGY_PRETOOLUSE_CODEC
}

/**
 * Answer one tool-scope hook payload for a gated run. An unreadable payload
 * and a gate that throws are both refusals, never an allow.
 */
export function answerToolHook(wire: GateHookWire, payload: unknown, gate: ToolGate): string {
  const codec = TOOL_HOOK_CODECS[wire]
  const input = codec.parse(payload)
  if (input?.kind === 'pass') return codec.pass
  if (!input) {
    console.warn(`[tool-gate] refuse wire=${wire} (unreadable payload)`)
    return codec.format({
      allow: false,
      reason: 'Refused: the tool call could not be read from the hook payload.'
    })
  }
  try {
    return codec.format(gate.decide(input.call))
  } catch (err) {
    const reason = `Refused: Kleron's policy gate failed (${err instanceof Error ? err.message : String(err)}).`
    console.warn(`[tool-gate] refuse wire=${wire} tool=${input.call.tool} — ${reason}`)
    return codec.format({ allow: false, reason })
  }
}

/** Env var the hook script reads its gate URL from (set on the CLI's spawn). */
export const SHELL_GATE_URL_ENV = 'KLERON_SHELL_GATE_URL'

const GATE_UNREACHABLE =
  "Refused: Kleron's policy gate could not be reached, so this call cannot be approved."

/**
 * What the hook script prints when it cannot reach the gate. Also the expected
 * preflight output: run with no gate URL, a working hook prints exactly this.
 */
export function shellHookRefusal(wire: GateHookWire): string {
  return TOOL_HOOK_CODECS[wire].format({ allow: false, reason: GATE_UNREACHABLE })
}

/** Header the hook script names its wire in, so one gate route serves every hook of a spawn. */
export const GATE_WIRE_HEADER = 'x-kleron-hook-wire'

/** Wall-clock deadline of the relay, well under every CLI's hook timeout. */
const RELAY_DEADLINE_MS = 10_000

/**
 * Source of the hook script every hook brand runs (CommonJS, executed by
 * Electron's own binary under `ELECTRON_RUN_AS_NODE`, so it needs no Node on
 * PATH). It relays stdin to the gate and prints the reply. It never decides
 * itself: any failure prints the wire's refusal, so the gate fails closed even
 * though every CLI treats a crashed or silent hook as an allow. That covers no
 * URL, a network error, a non-200, a reply past the 10 s deadline and any
 * uncaught error in the script itself. The wire comes in as argv[2]. The one
 * exception is a workspace wire (agy) run without the URL variable set at all,
 * which answers "no opinion": that is the user's own CLI, not a Kleron spawn.
 */
export function shellHookScriptSource(): string {
  const wires: GateHookWire[] = [
    'pretooluse-hook',
    'before-shell-hook',
    'cursor-pre-tool-hook',
    'before-mcp-hook',
    'agy-pretooluse-hook'
  ]
  const refusals = Object.fromEntries(wires.map((wire) => [wire, shellHookRefusal(wire)]))
  const unguarded = { 'agy-pretooluse-hook': AGY_HOOK_PASS }
  return `// Generated by Kleron (delegate/shellGate.ts). Relays a CLI pre-tool hook to Kleron's gate.
'use strict'
const REFUSALS = ${JSON.stringify(refusals)}
const UNGUARDED = ${JSON.stringify(unguarded)}
const wire = REFUSALS[process.argv[2]] ? process.argv[2] : 'pretooluse-hook'
const refusal = REFUSALS[wire]
let done = false
function finish(body) {
  if (done) return
  done = true
  try {
    process.stdout.write(body, () => process.exit(0))
  } catch (e) {
    // stdout already closed: nothing more can be written, so just exit
    process.exit(0)
  }
}
// A workspace hook (agy's .agents/hooks.json) also fires for the user's own
// sessions if one outlives its run. Without the gate URL variable at all,
// this is not a Kleron spawn: answer "no opinion". An empty one still refuses.
if (UNGUARDED[wire] && process.env.${SHELL_GATE_URL_ENV} === undefined) finish(UNGUARDED[wire])
process.on('uncaughtException', () => finish(refusal))
process.on('unhandledRejection', () => finish(refusal))
setTimeout(() => finish(refusal), ${RELAY_DEADLINE_MS})
try {
  const http = require('http')
  const url = process.env.${SHELL_GATE_URL_ENV}
  const chunks = []
  process.stdin.on('data', (c) => chunks.push(c))
  process.stdin.on('error', () => finish(refusal))
  process.stdin.on('end', () => {
    if (!url) return finish(refusal)
    const headers = { 'Content-Type': 'application/json', '${GATE_WIRE_HEADER}': wire }
    const req = http.request(url, { method: 'POST', headers, timeout: ${RELAY_DEADLINE_MS} }, (res) => {
      const out = []
      res.on('data', (c) => out.push(c))
      res.on('end', () => finish(res.statusCode === 200 ? Buffer.concat(out).toString('utf8') : refusal))
      res.on('error', () => finish(refusal))
    })
    req.on('timeout', () => { req.destroy(); finish(refusal) })
    req.on('error', () => finish(refusal))
    req.end(Buffer.concat(chunks))
  })
} catch (e) {
  // any relay setup failure answers with the refusal: the gate fails closed
  finish(refusal)
}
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
export function shellHookCommand(execPath: string, scriptPath: string, wire: GateHookWire): string {
  const invocation = `${quoteArg(execPath)} ${quoteArg(scriptPath)} ${wire}`
  if (isWindows()) return invocation
  return `/usr/bin/env ELECTRON_RUN_AS_NODE=1 ${invocation}`
}
