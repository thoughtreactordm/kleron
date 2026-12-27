// Delegate shell/tool gate decisions and the hook script source brands run.
import { serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../../diagnostics/record'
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

export function adapterBrandOf(brand: DelegateBrand): AgentBrand | undefined {
  if (brand === 'antigravity') return 'antigravity'
  return (Object.keys(DELEGATE_BRAND_OF_AGENT) as AgentBrand[]).find(
    (agent) => DELEGATE_BRAND_OF_AGENT[agent] === brand
  )
}

export interface ShellGateRequest {
  command: string

  cwd?: string
}

export interface ShellGateContext {
  brand: DelegateBrand

  root: string
  allowlist: readonly string[]
}

export function gateShellCommand(
  req: ShellGateRequest,
  ctx: ShellGateContext
): DelegateCommandDecision {
  // Real paths: a symlinked directory inside the root must not carry the shell out of it.
  if (req.cwd && !isRealPathWithinRoot(ctx.root, req.cwd)) {
    const reason = `Refused: working directory ${JSON.stringify(req.cwd)} is outside the project root.`

    // Not a command decision, so it bypasses `enforceDelegateCommand` — but the review tooling greps
    // `[delegate-policy]` lines, so match that shape.
    logPolicyDecision(ctx.brand, 'refuse', req.command, reason)
    return { allow: false, reason }
  }
  return enforceDelegateCommand(req.command, { brand: ctx.brand }, ctx.allowlist)
}

export type ShellHookWire = Exclude<ShellGateWire, 'in-process'>

export type ShellHookInput = { kind: 'shell'; request: ShellGateRequest } | { kind: 'pass' } | null

export interface ShellHookCodec {
  parse(payload: unknown): ShellHookInput

  format(decision: DelegateCommandDecision): string

  pass: string
}

function field(obj: unknown, key: string): unknown {
  return typeof obj === 'object' && obj !== null ? (obj as Record<string, unknown>)[key] : undefined
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Matched on the tool name, because Codex's `apply_patch` also carries `tool_input.command`.
 * An allow is silence: an explicit `permissionDecision: "allow"` would skip the CLI's own
 * checks, including the user's deny rules.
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
    recordDiagnostic({
      level: 'warn',
      tag: 'gate:shell-refused',
      msg: 'refused an unreadable shell hook payload',
      data: { brand: ctx.brand }
    })
    return codec.format({ allow: false, reason })
  }
  return codec.format(gateShellCommand(input.request, ctx))
}

/**
 * Fail-open shell check hook answer (C7) for PreToolUse (Claude, Codex) and
 * beforeShellExecution (Cursor). Unreadable payloads allow the call.
 */
export function answerShellCheckHook(
  wire: ShellHookWire,
  payload: unknown,
  checkShellCommand: (command: string, cwd?: string) => string | null
): string {
  const codec = SHELL_HOOK_CODECS[wire]
  const input = codec.parse(payload)
  if (!input || input.kind === 'pass') return codec.pass
  const refusal = checkShellCommand(input.request.command, input.request.cwd)
  return refusal ? codec.format({ allow: false, reason: refusal }) : codec.pass
}

export type ToolHookInput = { kind: 'tool'; call: ToolGateCall } | { kind: 'pass' } | null

export interface ToolHookCodec {
  parse(payload: unknown): ToolHookInput
  format(verdict: ToolGateVerdict): string
  pass: string
}

const verdictDecision = (v: ToolGateVerdict): DelegateCommandDecision =>
  v.allow ? { allow: true } : { allow: false, reason: v.reason }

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

export type AgyHookDecision = 'allow' | 'deny' | 'ask' | 'force_ask'

/**
 * agy hook stdout for one decision. `ask` is the only "no opinion": agy reads `{}` (no decision)
 * as a deny, so a pass-through hook must say `ask`.
 */
export function agyHookAnswer(decision: AgyHookDecision, reason?: string): string {
  return JSON.stringify(reason ? { decision, reason } : { decision })
}

export const AGY_HOOK_PASS = agyHookAnswer('ask')

/**
 * agy's hook wire is camelCase with capitalised args, and `conversationId` is the ACP
 * `sessionId`.
 * A gate allow answers `ask`, not `allow`, which would skip the user's deny rules.
 * Calls use the names of agy's ACP permission requests, so a request raised after `ask` gets the
 * hook's verdict from the ledger.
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

const AGY_WRITE_TOOLS = new Set(['write_file', 'edit_file'])

const AGY_READ_TOOLS = new Set(['read_file', 'view_file'])

const AGY_ARG_KEYS: Record<string, string> = {
  Path: 'path',
  AbsolutePath: 'path',
  TargetFile: 'path',
  CommandLine: 'command',
  Cwd: 'cwd'
}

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
 * agy's `default` mode asks before a write only in a trusted folder, so the hook forces one
 * permission request per write there. Configured shell checks (C7) run first across every mode,
 * before the non-`default` early return. An unknown mode counts as `default`.
 */
export function agyChatHookAnswer(
  payload: unknown,
  mode: string | undefined,
  checkShellCommand?: (command: string) => string | null
): string {
  const toolCall = field(payload, 'toolCall')
  const tool = nonEmptyString(field(toolCall, 'name'))
  if (tool === 'run_command' && checkShellCommand) {
    const args = field(toolCall, 'args')
    const command =
      nonEmptyString(field(args, 'CommandLine')) ?? nonEmptyString(field(args, 'command'))
    if (command) {
      const refusal = checkShellCommand(command)
      if (refusal) return agyHookAnswer('deny', refusal)
    }
  }
  if (mode && mode !== 'default') return AGY_HOOK_PASS
  return tool && AGY_WRITE_TOOLS.has(tool) ? agyHookAnswer('force_ask') : AGY_HOOK_PASS
}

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

      const raw = field(payload, 'tool_input')
      let input: unknown = raw ?? {}
      if (typeof raw === 'string') {
        try {
          input = raw ? JSON.parse(raw) : {}
        } catch (err) {
          recordDiagnostic({
            level: 'warn',
            tag: 'gate:shell-refused',
            msg: 'tool_input JSON parse failed in shell gate',
            data: { error: serializeError(err) }
          })
          return null
        }
      }
      return {
        kind: 'tool',
        call: {
          tool,
          input,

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

export function answerToolHook(wire: GateHookWire, payload: unknown, gate: ToolGate): string {
  const codec = TOOL_HOOK_CODECS[wire]
  const input = codec.parse(payload)
  if (input?.kind === 'pass') return codec.pass
  if (!input) {
    recordDiagnostic({
      level: 'warn',
      tag: 'gate:tool-refused',
      msg: 'refused an unreadable tool hook payload',
      data: { wire }
    })
    return codec.format({
      allow: false,
      reason: 'Refused: the tool call could not be read from the hook payload.'
    })
  }
  try {
    return codec.format(gate.decide(input.call))
  } catch (err) {
    const reason = `Refused: Kleron's policy gate failed (${err instanceof Error ? err.message : String(err)}).`
    recordDiagnostic({
      level: 'warn',
      tag: 'gate:tool-refused',
      msg: 'policy gate failed; the tool call is refused',
      data: { wire, tool: input.call.tool, error: serializeError(err) }
    })
    return codec.format({ allow: false, reason })
  }
}

export const SHELL_GATE_URL_ENV = 'KLERON_SHELL_GATE_URL'

/** When set to `'1'`, the relay fails open (wire pass answer) instead of refusing on errors. */
export const SHELL_GATE_FAIL_OPEN_ENV = 'KLERON_SHELL_GATE_FAIL_OPEN'

const GATE_UNREACHABLE =
  "Refused: Kleron's policy gate could not be reached, so this call cannot be approved."

export function shellHookRefusal(wire: GateHookWire): string {
  return TOOL_HOOK_CODECS[wire].format({ allow: false, reason: GATE_UNREACHABLE })
}

/** The wire's no-opinion / allow stdout when a fail-open hook cannot reach Kleron. */
export function shellHookPass(wire: GateHookWire): string {
  return TOOL_HOOK_CODECS[wire].pass
}

export const GATE_WIRE_HEADER = 'x-kleron-hook-wire'

const RELAY_DEADLINE_MS = 10_000

/**
 * Runs on Electron's own binary, so it needs no Node on PATH. By default any failure prints the
 * wire's refusal, because every CLI treats a crashed or silent hook as an allow. Cost-guard hooks
 * set `KLERON_SHELL_GATE_FAIL_OPEN=1` so an unreachable Kleron allows the call instead.
 * A workspace wire (agy) with no URL variable set is the user's own CLI and answers "no opinion".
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
  const passes = Object.fromEntries(wires.map((wire) => [wire, shellHookPass(wire)]))
  const unguarded = { 'agy-pretooluse-hook': AGY_HOOK_PASS }
  return `// Generated by Kleron (delegate/shellGate.ts). Relays a CLI pre-tool hook to Kleron's gate.
'use strict'
const REFUSALS = ${JSON.stringify(refusals)}
const PASSES = ${JSON.stringify(passes)}
const UNGUARDED = ${JSON.stringify(unguarded)}
const wire = REFUSALS[process.argv[2]] ? process.argv[2] : 'pretooluse-hook'
const fallback = process.env.${SHELL_GATE_FAIL_OPEN_ENV} === '1' ? PASSES[wire] : REFUSALS[wire]
let done = false
function finish(body) {
  if (done) return
  done = true
  try {
    process.stdout.write(body, () => process.exit(0))
  } catch (e) {
    
    process.exit(0)
  }
}

if (UNGUARDED[wire] && process.env.${SHELL_GATE_URL_ENV} === undefined) finish(UNGUARDED[wire])
process.on('uncaughtException', () => finish(fallback))
process.on('unhandledRejection', () => finish(fallback))
setTimeout(() => finish(fallback), ${RELAY_DEADLINE_MS})
try {
  const http = require('http')
  const url = process.env.${SHELL_GATE_URL_ENV}
  const chunks = []
  process.stdin.on('data', (c) => chunks.push(c))
  process.stdin.on('error', () => finish(fallback))
  process.stdin.on('end', () => {
    if (!url) return finish(fallback)
    const headers = { 'Content-Type': 'application/json', '${GATE_WIRE_HEADER}': wire }
    const req = http.request(url, { method: 'POST', headers, timeout: ${RELAY_DEADLINE_MS} }, (res) => {
      const out = []
      res.on('data', (c) => out.push(c))
      res.on('end', () => finish(res.statusCode === 200 ? Buffer.concat(out).toString('utf8') : fallback))
      res.on('error', () => finish(fallback))
    })
    req.on('timeout', () => { req.destroy(); finish(fallback) })
    req.on('error', () => finish(fallback))
    req.end(Buffer.concat(chunks))
  })
} catch (e) {
  
  finish(fallback)
}
`
}

function quoteArg(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`
}

/**
 * Cursor's agent shell unsets `ELECTRON_RUN_AS_NODE` before every command. Without it
 * `process.execPath` is the packaged app, and on macOS each shell attempt opens a new Kleron
 * window.
 * `/usr/bin/env` sets it on the exec itself, and the payload on stdin still reaches the script.
 */
export function shellHookCommand(execPath: string, scriptPath: string, wire: GateHookWire): string {
  const invocation = `${quoteArg(execPath)} ${quoteArg(scriptPath)} ${wire}`
  if (isWindows()) return invocation
  return `/usr/bin/env ELECTRON_RUN_AS_NODE=1 ${invocation}`
}

/**
 * Windows `.cmd` wrapper that re-sets `ELECTRON_RUN_AS_NODE=1` before running
 * Electron as Node. Cursor strips `ELECTRON_RUN_AS_NODE` from its hook shell,
 * which would otherwise launch a second Kleron GUI window on Windows.
 */
export function windowsElectronCmdWrapper(execPath: string, scriptPath: string): string {
  const esc = (p: string): string => p.replace(/%/g, '%%')
  return `@echo off\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"${esc(execPath)}" "${esc(scriptPath)}" %*\r\n`
}
