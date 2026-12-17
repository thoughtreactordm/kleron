/**
 * Muse chat over ACP (`muse acp`, probed against Muse 1.4.28; the
 * `initialize` handshake re-verified against 1.5.0 in WS31-5): one persistent
 * process per Kleron conversation, on the shared {@link AcpChatSession}.
 * This file is what Muse does differently from plain ACP:
 *
 * - **tools**: Muse reads, edits and runs commands itself (it never calls the
 *   client's `fs/*`), so those capabilities are advertised off, like agy's.
 *   Its tool calls repeat their name in a non-standard `name` field
 *   (`powershell`, `read_file`, …) with a human title and kind `other` even
 *   for shell, so the dialect maps names onto Kleron's canonical ones,
 *   normalizes a `powershell` call's kind to `execute` (the shared renderer
 *   only draws its shell card for that kind), and reads the shell command
 *   from `rawInput.command`. A completed shell call's `rawOutput` is a JSON
 *   envelope string (`{chunk_id, command, exit_code, output}`), which the
 *   dialect parses back into a record so the shared result path can surface
 *   the exit code and the bare output instead of echoing the command. The
 *   recorded wire flips both the ACP `status` and the envelope's
 *   `terminal_status` together on completion (basic-prompt, mode-probe,
 *   Linux capture, 2026-12-16; divergence scan zero counterexamples), so
 *   the ACP status is authoritative — no `terminal_status` promotion
 *   (WS31-17: removed as speculative; the envelope only supplies exit
 *   code/output).
 *   A workflow launch is two calls (live capture, Muse 1.5.0,
 *   2026-12-16): the `workflow` tool call completes in-turn with a
 *   "launched" JSON result, and a second, nameless call announces the run
 *   — title `Workflow <name>`, `_meta.dev.muse.workflow` set — settling
 *   only when the run finishes, in a later turn for real work. The
 *   launching turn can end first, so the dialect marks the run call (by
 *   its `_meta` workflow block, else its title; also any call whose input
 *   carries a `run_in_background`/`background` flag) `background`:
 *   turn-end settling then preserves it unsettled (WS31-13) instead of
 *   error-closing it.
 * - **modes**: Muse's ACP modes are approval modes, not Kleron composer
 *   modes. Default → `onRequest`, Auto → `allowAll`, Plan → `onRequest`
 *   (Plan is Kleron's emulated prompt discipline, not a Muse mode).
 *   **WS31-4:** `allowAll` is a blanket approval mode with no evidence it
 *   spares shell (its exact shell semantics are unprobed — live probe
 *   pending), and no edits-scoped Muse mode is proven (`promptUnmatched`'s
 *   semantics are unverified — likely user-rule matching, not edits), so Kleron's
 *   `acceptEdits` maps to `default` (`onRequest`: prompt per action) via
 *   `modeFor` below; only `bypassPermissions` reaches `allowAll`. Revisit
 *   if a live mode-probe capture proves an edits-only mode.
 *   **Step 3 re-probe (2026-12-16, Muse 1.5.0, disposable cwd):** read /
 *   edit / shell prompts under each offered mode (`allowAll`,
 *   `promptUnmatched`, `onRequest`, `denyUnmatched`) raised zero
 *   `session/request_permission` requests, and edits landed in every mode.
 *   Under the signed-in user config that cannot distinguish Muse's own
 *   permission rules matching from escalation to the host, so it does not
 *   prove `promptUnmatched` escalates unmatched actions to Kleron:
 *   `onRequest` stays the default mapping.
 * - **models**: offered as the `model` config option (`configFor` sends
 *   Kleron's model only when the session actually offers it).
 * - **cwd**: folder-less chats fall back to the home directory in the shared
 *   resolver, where Muse never settles tool calls (probed 2026-12-16: the
 *   shell `tool_call` is announced, then nothing arrives, while empty
 *   subdirs of home and AppData settle normally). Those sessions run in a
 *   scratch workspace instead (`resolveMuseCwd` below).
 * - **info/commands (WS31-6)**: Muse's `session_info_update` carries only
 *   `_meta.dev.muse.branch` (no title/kind/usage), so `infoKind` below names
 *   it `branch` for the turn-end ignored log and it stays deliberately
 *   unrendered. Its `available_commands_update` carries a real list (the
 *   Muse skills, e.g. `compact`); the shared normalizer records it on
 *   `AcpEventState.availableCommands` and surfaces it to the composer as
 *   `agent:commands`.
 *
 * Electron-free; `session.ts` wires the app's deps.
 */
import { homedir } from 'os'
import { resolve as resolvePath } from 'path'
import type { ToolCallUpdate } from '@agentclientprotocol/sdk'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { AcpChatSession } from '../acp/AcpChatSession'
import type { AcpExit, AcpProcess } from '../acp/acpProcess'
import type {
  AcpChatProfile,
  AcpConfig,
  AcpSessionDeps,
  AcpStartOpts,
  AcpWanted
} from '../acp/chatProfile'
import { asRecord, nonEmptyString, type AcpEventDialect, type AcpToolCall } from '../acp/events'
import type { AcpPermissionDialect, AcpPermissionMeta } from '../acp/permissions'

export type MuseSessionDeps = AcpSessionDeps<AcpProcess>
export type MuseStartOpts = AcpStartOpts

/** Muse's own tool names → Kleron's canonical tool names (matches toolPartUi.ts). */
const MUSE_CANONICAL_TOOLS: Record<string, string> = {
  // Muse names its shell tool after the host shell: `powershell` on Windows
  // (recorded), `bash`/`sh` on POSIX (unrecorded — accepted on the same
  // evidence shape so a POSIX shell call still gates on its command).
  powershell: 'Bash',
  bash: 'Bash',
  sh: 'Bash',
  shell: 'Bash',
  read_file: 'Read',
  write_file: 'Write',
  edit_file: 'Edit',
  search: 'Grep'
}

const MUSE_SHELL_TOOL_NAMES = new Set(['powershell', 'bash', 'sh', 'shell'])

/** `mcp__<server>__<tool>` names Muse gives an attached MCP server's tools. */
const MUSE_MCP_NAME = /^mcp__(.+?)__(.+)$/

/** A completed shell call's `rawOutput` envelope, parsed back into a record. */
function shellEnvelope(rawOutput: unknown): Record<string, unknown> | undefined {
  if (typeof rawOutput !== 'string') return undefined
  const text = rawOutput.trim()
  if (!text.startsWith('{')) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  const envelope = asRecord(parsed)
  if (!envelope) return undefined
  if (!('output' in envelope || 'exit_code' in envelope || 'exitCode' in envelope)) {
    return undefined
  }
  // The shared result path only surfaces a numeric exit code; a numeric
  // string would otherwise read as a silent success.
  for (const key of ['exit_code', 'exitCode'] as const) {
    const code = envelope[key]
    if (typeof code === 'string' && code.trim() !== '' && Number.isFinite(Number(code))) {
      envelope[key] = Number(code)
    }
  }
  return envelope
}

/** Muse echoes the shell command as a leading fenced block in result text. */
function stripEchoedCommand(text: string, call: AcpToolCall): string {
  if (call.rawName !== 'powershell' && call.kind !== 'execute') return text
  // The envelope output is authoritative; never eat real output that merely
  // happens to open with a fence repeating the command.
  const output = asRecord(call.rawOutput)?.output
  if (typeof output === 'string' && text === output) return text
  const command = nonEmptyString(asRecord(call.rawInput)?.command)?.trim()
  if (!command) return text
  const fenced = /^\s*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\1[ \t]*\r?\n?/.exec(text)
  return fenced && fenced[2].trim() === command ? text.slice(fenced[0].length) : text
}

/** The `dev.muse` envelope Muse puts on `session/update` `_meta`. */
function museMeta(value: unknown): Record<string, unknown> | undefined {
  const meta = (value as { _meta?: Record<string, unknown> } | null | undefined)?._meta?.[
    'dev.muse'
  ]
  return meta && typeof meta === 'object' && !Array.isArray(meta)
    ? (meta as Record<string, unknown>)
    : undefined
}

export const MUSE_EVENT_DIALECT: AcpEventDialect = {
  agentName: 'Muse',
  usageSource: 'muse',
  // WS31-6: Muse's only session_info_update payload is the branch in
  // `_meta.dev.muse` (recorded Muse 1.5.0 wire) — name it so the ignored-kinds log
  // records `session_info_update:branch` instead of an opaque `:none`.
  infoKind: (update) => (nonEmptyString(museMeta(update)?.branch) ? 'branch' : undefined),
  resultText: (text, call) => stripEchoedCommand(text, call),
  patchToolCall(call: AcpToolCall, update: ToolCallUpdate): void {
    // Non-standard: Muse repeats its own tool name on the call (`powershell`,
    // `read_file`, …). Fall back to the previously merged name when a
    // follow-up patch doesn't repeat it.
    const updateName = (update as { name?: unknown }).name
    const name = nonEmptyString(updateName) ?? call.rawName
    if (name) {
      call.rawName = name
      const mcp = MUSE_MCP_NAME.exec(name)
      if (mcp) {
        call.serverName = mcp[1]
        call.mcpTool = mcp[2]
      } else {
        const canonical = MUSE_CANONICAL_TOOLS[name]
        if (canonical) call.canonicalName = canonical
      }
    }
    // Muse reports powershell as kind `other` (or omits the kind); the
    // shared renderer only draws its shell card for `execute`. Linux
    // `bash` already arrives as `execute` (live Docker capture,
    // 2026-12-16), and its rawOutput envelope is the same JSON shape, so
    // both normalizations cover every shell name. Other tools keep the
    // kind Muse sent.
    if (
      name !== undefined &&
      MUSE_SHELL_TOOL_NAMES.has(name) &&
      (call.kind === 'other' || call.kind === undefined)
    ) {
      call.kind = 'execute'
    }
    const envelope =
      name !== undefined && MUSE_SHELL_TOOL_NAMES.has(name)
        ? shellEnvelope(call.rawOutput)
        : undefined
    if (envelope) {
      // No `terminal_status` promotion (WS31-17): every capture flips the
      // ACP status together with it, so the ACP status stays authoritative
      // and the envelope only supplies exit code/output below.
      call.rawOutput = envelope
    }
    const rawInput = asRecord(update.rawInput) ?? asRecord(call.rawInput)
    const description = nonEmptyString(rawInput?.description)
    if (description) call.summary = description
    // Background work outlives the launching turn (see header): mark it so
    // turn-end settling reports it as still running, not as an error. The
    // merged raw input is authoritative; a follow-up patch that omits the
    // flag must not unmark a call an earlier patch marked.
    const meta = museMeta(update)
    const workflowMeta = asRecord(meta?.workflow)
    // The workflow-run announcement carries `_meta.dev.muse.workflow`
    // (and no tool name); its title is `Workflow <name>`. Either marks it.
    const title = nonEmptyString(update.title) ?? call.title
    if (
      name === 'workflow' ||
      workflowMeta !== undefined ||
      (name === undefined && title !== undefined && /^workflow\s+\S/i.test(title)) ||
      rawInput?.run_in_background === true ||
      rawInput?.background === true ||
      meta?.run_in_background === true ||
      meta?.background === true
    ) {
      call.background = true
    }
    // WS31-11: stamp the run's live-task identity from the workflow meta so
    // the shared layer emits started/updated/terminal task events. The
    // label carries child progress (`scheduled → started` per child on the
    // Linux capture); unknown child shapes degrade to a plain count base.
    if (workflowMeta) {
      const runId = nonEmptyString(workflowMeta.workflowRunId)
      if (runId) call.backgroundTaskId = runId
      if (call.backgroundTaskId) {
        call.backgroundTaskType = 'workflow'
        call.backgroundLabel = workflowTaskLabel(workflowMeta, title)
      }
    }
    if ((update.status === 'completed' || update.status === 'failed') && call.backgroundLabel) {
      // Strip stale in-progress agent counts when the terminal update omits
      // `_meta.dev.muse.workflow`, so terminal task events and idle completion
      // text read cleanly ("Workflow foo finished: ...").
      call.backgroundLabel = call.backgroundLabel.replace(
        /\s*·\s*\d+\/\d+\s+agents?\s+running$/i,
        ''
      )
    }
  }
}

/** `Workflow <entryId>` plus a running-agents count from the children list. */
function workflowTaskLabel(wf: Record<string, unknown>, title: string | undefined): string {
  const entryId = nonEmptyString(wf.entryId)
  const base = entryId ? `Workflow ${entryId}` : (title ?? 'Workflow')
  const children = Array.isArray(wf.children) ? wf.children : []
  if (children.length === 0) return base
  const running = children.filter((c) => {
    const rec = asRecord(c)
    const s = nonEmptyString(rec?.status) ?? nonEmptyString(rec?.state)
    return s === 'started' || s === 'running'
  }).length
  return `${base} · ${running}/${children.length} agents running`
}

export const MUSE_PERMISSION_DIALECT: AcpPermissionDialect = {
  ...MUSE_EVENT_DIALECT,
  id: 'muse',
  permissionMeta(_params, call): Partial<AcpPermissionMeta> | undefined {
    if (call.serverName) {
      return {
        consent: { capability: 'mcp' },
        mcpTool: { identity: { serverName: call.serverName, toolName: call.mcpTool } }
      }
    }
    // Muse reports shell as kind `other` under the host shell's name
    // (`powershell` on Windows, `bash`/`sh` on POSIX); accept a standard
    // `execute` kind too. The exact command is what Kleron's policy gates on.
    if (
      (call.rawName !== undefined && MUSE_SHELL_TOOL_NAMES.has(call.rawName)) ||
      call.kind === 'execute'
    ) {
      const input = asRecord(call.rawInput)
      const command = nonEmptyString(input?.command)
      return command ? { command, consent: { capability: 'shell' } } : undefined
    }
    return undefined
  },
  // Muse names the MCP server from the `mcpServers` entry Kleron declared.
  isOwnMcpCall: (call, meta, server) =>
    meta?.consent?.capability === 'mcp' && call.serverName === server
}

// ── Config ──────────────────────────────────────────────────────────────────

/** Muse's approval mode for Kleron's composer mode (Plan stays onRequest; see header). */
function museModeFor(mode: AcpWanted['mode']): string {
  return mode === 'auto' ? 'allowAll' : 'onRequest'
}

/** Model first (only when offered), then approval mode (only when offered). */
export function museConfigFor(wanted: AcpWanted, config: AcpConfig): Array<[string, string]> {
  const out: Array<[string, string]> = []
  if (wanted.model && (config.choices.get('model') ?? []).includes(wanted.model)) {
    out.push(['model', wanted.model])
  }
  const mode = museModeFor(wanted.mode)
  if ((config.choices.get('mode') ?? []).includes(mode)) {
    out.push(['mode', mode])
  }
  return out
}

// ── Profile ─────────────────────────────────────────────────────────────────

function describeMuseExit(exit: AcpExit | null, stderr: string[]): string {
  if (exit?.spawnError) {
    return (
      `Couldn't launch \`muse\` (${exit.spawnError}). ` +
      'Check that the Muse CLI is installed and on your PATH, then retry.'
    )
  }
  if (stderr.some((l) => /not signed in|sign in|log ?in/i.test(l))) {
    return 'Muse is signed out. Run `muse login`, then retry.'
  }
  const how = exit?.signal
    ? `was killed (${exit.signal})`
    : exit?.code != null
      ? `exited with code ${exit.code}`
      : 'disconnected'
  const last = stderr.at(-1)
  return (
    `Muse ${how}.${last ? ` Last output: ${last}` : ''} ` +
    'Send your message again to restart it and resume this session, or run `muse doctor` if it keeps happening.'
  )
}

/**
 * Muse's ACP adapter ignores `mcpServers` declared on `session/new` — and
 * project `.mcp.json` contributes nothing in acp mode either (live probe,
 * WS31-19: zero connection attempts under every variant). So Kleron tools
 * are unavailable in Muse sessions; say so loudly (user-facing warning +
 * agent-facing steer) instead of letting them be silently absent.
 */
export const MUSE_MCP_UNAVAILABLE_NOTICE =
  'Kleron tools are unavailable in Muse sessions: Muse’s ACP adapter ignores the MCP servers declared for the session, so kanban, wiki and delegate tools cannot be called here. Board and wiki files under .kleron/ still work directly.'

/** The same fact, phrased for the model (rides the session steer). */
export const MUSE_MCP_UNAVAILABLE_STEER =
  'Kleron MCP tools (kanban, wiki, delegate) are not available in this Muse session: Muse’s ACP adapter ignores declared MCP servers (live-probed, WS31-19). Do not attempt kleron_* calls; use files directly (.kleron/board/*.md, .kleron/wiki/).'

export const MUSE_CHAT_PROFILE: AcpChatProfile<AcpProcess> = {
  dialect: MUSE_PERMISSION_DIALECT,
  logTag: '[MuseAcpSession]',
  turnTimeoutSetting: 'Settings → Providers → Muse → Turn Timeout',
  // Muse reads, edits and runs commands itself; it never called fs/* in the probe.
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  // WS31-4 (see header): acceptEdits must not reach allowAll for Muse.
  modeFor: (mode, allowAuto) => {
    if (mode === 'plan') return 'plan'
    return mode === 'bypassPermissions' && allowAuto ? 'auto' : 'default'
  },
  configFor: museConfigFor,
  offeredModels: (config) => config.choices.get('model'),
  describeExit: describeMuseExit,
  // WS31-19: declared MCP servers are never dialed by Muse's adapter.
  mcpDeclaredNotice: MUSE_MCP_UNAVAILABLE_NOTICE
}

/**
 * The cwd a Muse session runs in: the shared resolution, except that the
 * home directory itself is substituted with `scratchDir`. Muse announces a
 * shell `tool_call` in the home directory and then never settles it
 * (live-probed 2026-12-16; empty subdirs of home/AppData settle normally),
 * which is exactly where folder-less chats land via `resolveAgentCwd`.
 */
export function resolveMuseCwd(requested: string | undefined, scratchDir: () => string): string {
  const resolved = resolveAgentCwd(requested)
  return isHomeDir(resolved) ? scratchDir() : resolved
}

function isHomeDir(dir: string): boolean {
  const home = resolvePath(homedir())
  const target = resolvePath(dir)
  return (
    target === home || (process.platform === 'win32' && target.toLowerCase() === home.toLowerCase())
  )
}

/** Muse chat sessions over `muse acp`, one process per conversation. */
export class MuseAcpSession extends AcpChatSession<AcpProcess> {
  constructor(deps: MuseSessionDeps) {
    super(deps, MUSE_CHAT_PROFILE)
  }
}
