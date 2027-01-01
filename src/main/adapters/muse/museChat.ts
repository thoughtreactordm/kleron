/**
 * One `muse acp` process per conversation. Muse runs its own tools, so the client's fs capabilities
 * are off. Plan is emulated, not a Muse mode, and only bypassPermissions reaches allowAll. A probe
 * of 1.5.0 saw no permission request in any mode, so `onRequest` prompting is unproven.
 */
import { homedir } from 'os'
import { resolve as resolvePath } from 'path'
import type { ToolCallUpdate } from '@agentclientprotocol/sdk'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { AcpChatSession } from '../acp/AcpChatSession'
import type { AcpExit, AcpProcess } from '../acp/acpProcess'
import type { AcpChatProfile, AcpConfig, AcpSessionDeps, AcpWanted } from '../acp/chatProfile'
import { asRecord, nonEmptyString, type AcpEventDialect, type AcpToolCall } from '../acp/events'
import type { AcpPermissionDialect, AcpPermissionMeta } from '../acp/permissions'
import type { MuseMcpCause } from './museTrust'

export type MuseSessionDeps = AcpSessionDeps<AcpProcess>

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

/** The row Muse opens for a running subagent: `main/<name>/<n>`. It never gets a result. */
const MUSE_SUBAGENT_ROW = /^main\/(.+)\/\d+$/

function museSubagentName(call: AcpToolCall): string | undefined {
  return MUSE_SUBAGENT_ROW.exec(call.rawName ?? call.title ?? '')?.[1]
}

function plainText({ title, rawInput, rawOutput, content }: AcpToolCall): string {
  return JSON.stringify([title, rawInput, rawOutput, content]).replaceAll('\\', '')
}

/** Whether a `subagentResult`'s text holds the subagent's path, or its name as a value. */
function namesSubagent(result: string, name: string): boolean {
  return result.includes(`main/${name}/`) || result.includes(`"${name}"`)
}

/**
 * The subagent rows a `subagentResult` ends. No raw Muse event of one has been recorded, so a
 * result that names no subagent only counts: the rows end once each could have had its own.
 */
function finishedSubagentRows(call: AcpToolCall, calls: readonly AcpToolCall[]): AcpToolCall[] {
  if ((call.rawName ?? call.title) !== 'subagentResult') return []
  const rows = calls.flatMap((row) => {
    const name = museSubagentName(row)
    return name && row.announced ? [{ row, name }] : []
  })
  const results = calls
    .filter((c) => c.settled && (c.rawName ?? c.title) === 'subagentResult')
    .map(plainText)
  const named = rows.filter(({ name }) => results.some((r) => namesSubagent(r, name)))
  const unnamed = results.filter((r) => !rows.some(({ name }) => namesSubagent(r, name)))
  const done = unnamed.length >= rows.length - named.length ? rows : named
  return done.map(({ row }) => row).filter((row) => !row.settled)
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
  // Muse's only session_info_update payload is the branch in _meta.dev.muse (recorded Muse 1.5.0
  // wire). Name it so the ignored-kinds log records session_info_update:branch instead of an
  // opaque :none.
  infoKind: (update) => (nonEmptyString(museMeta(update)?.branch) ? 'branch' : undefined),
  resultText: (text, call) => stripEchoedCommand(text, call),
  alsoFinished: finishedSubagentRows,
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
    // Muse reports powershell as kind other (or none), but the shared renderer draws its shell
    // card only for execute. Linux bash already arrives as execute (live capture, 2026-12-16).
    // Other tools keep the kind Muse sent.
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
      // No terminal_status promotion: every capture flips the ACP status together with it, so the
      // ACP status stays authoritative and the envelope only supplies exit code and output.
      call.rawOutput = envelope
    }
    const rawInput = asRecord(update.rawInput) ?? asRecord(call.rawInput)
    const description = nonEmptyString(rawInput?.description)
    if (description) call.summary = description
    // Background work outlives the launching turn: mark it so turn-end settling reports it as
    // still running, not as an error. The merged raw input is authoritative; a follow-up patch
    // that omits the flag must not unmark it.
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
    // Stamps the run's live-task identity from the workflow meta so the shared layer emits
    // started, updated and terminal task events. The label carries child progress; unknown child
    // shapes degrade to a plain count base.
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
 * Muse only dials declared ACP `mcpServers` from 1.5.4+ in trusted folders; warn
 * loudly with the cause and remedy instead of leaving Kleron tools silently absent.
 */
export const MUSE_MCP_UNAVAILABLE_NOTICE =
  'Kleron tools are unavailable in this Muse session: Muse did not connect to the MCP servers declared for the session, so kanban, wiki and delegate tools cannot be called here. Board and wiki files under .kleron/ still work directly.'

export const MUSE_MCP_UPDATE_NOTICE =
  'Kleron tools are unavailable in this Muse session: Muse 1.5.4 or newer is needed for declared MCP servers, and this install looks older (or its version could not be read). Update Muse, then start a new chat. Board and wiki files under .kleron/ still work directly.'

export const MUSE_MCP_TRUST_NOTICE =
  'Kleron tools are unavailable in this Muse session: Muse only connects declared MCP servers in folders it trusts, and this folder is not trusted yet. Use the button below to trust it for Kleron chats, or run `muse` in this folder and trust it there. Board and wiki files under .kleron/ still work directly.'

export const MUSE_MCP_REFUSED_NOTICE =
  'Kleron tools are unavailable in this Muse session: you told Muse not to trust this folder or its project, and Kleron keeps to that. To change it, run `muse` there and trust it, then start a new chat. Board and wiki files under .kleron/ still work directly.'

export const MUSE_MCP_NEW_CHAT_NOTICE =
  'Kleron tools did not connect in this Muse session even though Muse is up to date and this folder is trusted. Start a new chat; if it keeps happening, update Muse and re-trust this folder. Board and wiki files under .kleron/ still work directly.'

export function museMcpNoticeForCause(cause: MuseMcpCause): string {
  if (cause === 'update-muse') return MUSE_MCP_UPDATE_NOTICE
  if (cause === 'trust-folder') return MUSE_MCP_TRUST_NOTICE
  if (cause === 'folder-refused') return MUSE_MCP_REFUSED_NOTICE
  return MUSE_MCP_NEW_CHAT_NOTICE
}

/** The same fact, phrased for the model (rides the session steer). */
export const MUSE_MCP_UNAVAILABLE_STEER =
  'Kleron MCP tools (kanban, wiki, delegate) are not connected in this Muse session: Muse only dials declared MCP servers from 1.5.4 in trusted folders. Do not attempt kleron_* calls; use files directly (.kleron/board/*.md, .kleron/wiki/).'

export const MUSE_CHAT_PROFILE: AcpChatProfile<AcpProcess> = {
  dialect: MUSE_PERMISSION_DIALECT,
  logTag: '[MuseAcpSession]',
  turnTimeoutSetting: 'Settings → Providers → Muse → Turn Timeout',
  // Muse reads, edits and runs commands itself; it never called fs/* in the probe.
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  // acceptEdits must not reach allowAll for Muse: allowAll is a blanket approval mode with no
  // proven edits-only alternative.
  modeFor: (mode, allowAuto) => {
    if (mode === 'plan') return 'plan'
    return mode === 'bypassPermissions' && allowAuto ? 'auto' : 'default'
  },
  configFor: museConfigFor,
  offeredModels: (config) => config.choices.get('model'),
  describeExit: describeMuseExit,
  // Muse may connect up to a second after `session/new` returns, so the notice waits for the
  // first turn's end.
  mcpDeclaredNotice: MUSE_MCP_UNAVAILABLE_NOTICE,
  mcpNoticeDeferred: true
}

/**
 * Home directory is replaced with scratchDir: Muse never settles a shell tool_call announced there
 * (live-probed 2026-12-16), while empty subdirs of home settle normally. Folder-less chats land in
 * home via resolveAgentCwd.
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
